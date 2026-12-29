import {
  collection,
  doc,
  setDoc,
  updateDoc,
  getDoc,
  getDocs,
  deleteDoc,
  query,
  where,
  writeBatch,
  limit,
  startAfter,
  QueryDocumentSnapshot,
  DocumentData,
  orderBy,
  runTransaction,
  onSnapshot,
  Unsubscribe
} from 'firebase/firestore';
import { db } from './firebase';
import { Product, Store, Transfer, Sale, SaleItem, InventoryItem, User, PublicCatalogItem, KardexLog } from '../types';
import {
  DecantSize,
  getDecantConfig,
  isVisibleInPublicCatalog,
  buildDecantSizeToggleUpdate,
  buildDecantMigrationPayload
} from '../utils/decants';
import { SYNC_PUBLIC_CATALOG_ON_SALE } from '../utils/featureFlags';
import { validateAndNormalizeSaleTotals } from '../utils/discounts';

// Helper to get a random ID when not provided
const generateId = () => doc(collection(db, 'dummy')).id;

export const createPendingQRSale = async (
  clientName: string,
  items: SaleItem[],
  subtotal: number,
  total: number,
  globalDiscount: number,
  userId?: string,
  userName?: string,
  discountReason?: string,
): Promise<string> => {
  const normalizedTotals = validateAndNormalizeSaleTotals(subtotal, globalDiscount, total, items);
  const saleId = generateId();
  const saleRef = doc(db, 'sales', saleId);
  const now = new Date();
  const normalizedItems: SaleItem[] = items.map(({ categoryType, ...rest }) =>
    categoryType ? { ...rest, categoryType } : rest
  );

  const pendingSaleData: Record<string, any> = {
    storeId: 'bodega',
    clientName: clientName || 'Cliente Ocasional',
    userId: userId || null,
    userName: userName || null,
    items: normalizedItems,
    subtotal: normalizedTotals.subtotal,
    total: normalizedTotals.total,
    discount: normalizedTotals.discount,
    globalDiscount: normalizedTotals.discount,
    discountPercent: normalizedTotals.discountPercent,
    paymentMethod: 'QR',
    amountCash: null,
    amountQR: normalizedTotals.total,
    date: now.toISOString(),
    timestamp: now.getTime(),
    status: 'PENDING_QR' // Special status for Beta QR
  };

  if (normalizedTotals.discount > 0 && discountReason && discountReason.trim()) {
    pendingSaleData.discountReason = discountReason.trim();
  }

  await setDoc(saleRef, pendingSaleData);

  return saleId;
};

export const cancelPendingQRSale = async (saleId: string): Promise<void> => {
  await deleteDoc(doc(db, 'sales', saleId));
};

export const processPOSSale = async (
  clientName: string,
  items: SaleItem[],
  subtotal: number,
  total: number,
  globalDiscount: number,
  paymentMethod: 'Cash' | 'QR' | 'Mixto' | 'QR_AUTO',
  userId?: string,
  userName?: string,
  amountCash?: number,
  amountQR?: number,
  existingSaleId?: string,
  manualConfirmation?: boolean,
  discountReason?: string
): Promise<void> => {
  const normalizedTotals = validateAndNormalizeSaleTotals(subtotal, globalDiscount, total, items);
  const saleId = existingSaleId || generateId();
  const saleRef = doc(db, 'sales', saleId);
  const now = new Date();

  await runTransaction(db, async (transaction) => {
    // 1. Verify stock for all items (All READS must come before any WRITES in a Firestore Transaction)
    const inventoryDocs = [];
    const saleItemsToSave: SaleItem[] = [];
    const publicCatalogUpdates = new Map<string, { invData: InventoryItem; fields: Record<string, number> }>();

    for (const item of items) {
      const inventoryRef = doc(db, 'inventory', item.productId);
      const inventoryDoc = await transaction.get(inventoryRef);

      if (!inventoryDoc.exists()) {
        throw new Error(`Producto ${item.name} no encontrado en el inventario.`);
      }

      const invData = inventoryDoc.data() as InventoryItem;
      if (invData.inventoryStatus === 'pending_count') {
        throw new Error(`El producto ${item.name} está pendiente de conteo físico y aún no puede venderse.`);
      }
      let fieldToUpdate: 'units' | 'decants5ml' | 'decants10ml' | 'decants30ml' = 'units';

      if (item.variationType === '5ml') {
        fieldToUpdate = 'decants5ml';
      } else if (item.variationType === '10ml') {
        fieldToUpdate = 'decants10ml';
      } else if (item.variationType === '30ml') {
        fieldToUpdate = 'decants30ml';
      }

      const tracked = publicCatalogUpdates.get(item.productId);
      const available =
        tracked && tracked.fields[fieldToUpdate] !== undefined
          ? tracked.fields[fieldToUpdate]
          : Number(invData[fieldToUpdate] || 0);

      if (available < item.quantity) {
        throw new Error(`Stock insuficiente para ${item.name}. Disponible: ${available}`);
      }

      const newValue = available - item.quantity;

      const nextTracked = tracked || { invData: { ...invData, id: item.productId }, fields: {} };
      nextTracked.fields[fieldToUpdate] = newValue;
      publicCatalogUpdates.set(item.productId, nextTracked);

      const { categoryType, ...itemRest } = item;
      const resolvedCategoryType = categoryType || invData.categoryType;
      saleItemsToSave.push(
        resolvedCategoryType ? { ...itemRest, categoryType: resolvedCategoryType } : itemRest
      );

      inventoryDocs.push({
        ref: inventoryRef,
        item: item,
        fieldToUpdate,
        newValue
      });
    }

    // 2. Perform all writes (Updates and Sets)
    for (const docData of inventoryDocs) {
      // Deduct stock dynamically
      transaction.update(docData.ref, { [docData.fieldToUpdate]: docData.newValue });

      // Log to Kardex
      let logReason = 'Venta POS';
      if (docData.item.variationType && docData.item.variationType !== 'sealed') {
        logReason = `Venta POS (Decant ${docData.item.variationType})`;
      }

      const kardexRef = doc(db, 'kardex_logs', generateId());
      transaction.set(kardexRef, {
        id: kardexRef.id,
        productId: docData.item.productId,
        quantity: docData.item.variationType === 'sealed' || !docData.item.variationType ? -docData.item.quantity : 0, // Only standard units count in numeric kardex
        date: now.toISOString().split('T')[0],
        reason: logReason,
        timestamp: now.getTime(),
        type: 'SALIDA'
      });
    }

    if (SYNC_PUBLIC_CATALOG_ON_SALE) {
      for (const [prodId, state] of publicCatalogUpdates.entries()) {
        const publicRef = doc(db, 'public_catalog', prodId);
        const updatedInv: InventoryItem = { ...state.invData, id: prodId, ...state.fields };
        if (!isVisibleInPublicCatalog(updatedInv)) {
          transaction.delete(publicRef);
        } else {
          transaction.set(publicRef, buildPublicCatalogItem(updatedInv));
        }
      }
    }

    // 3. Create or Update the Sale record
    const saleData: any = {
      storeId: 'bodega', // Hardcoded single store
      clientName: clientName || 'Cliente Ocasional',
      userId: userId || null,
      userName: userName || null,
      items: saleItemsToSave,
      subtotal: normalizedTotals.subtotal,
      total: normalizedTotals.total,
      discount: normalizedTotals.discount, // Using alias as requested
      globalDiscount: normalizedTotals.discount,
      discountPercent: normalizedTotals.discountPercent,
      paymentMethod: paymentMethod === 'QR_AUTO' ? 'QR' : paymentMethod,
      amountCash: amountCash ?? null,
      amountQR: amountQR ?? null,
      status: 'PAID'
    };

    if (manualConfirmation) {
      saleData.manualConfirmation = true;
    }

    if (normalizedTotals.discount > 0 && discountReason && discountReason.trim()) {
      saleData.discountReason = discountReason.trim();
    }

    if (existingSaleId) {
       // Since it might have been marked PAID by the webhook slightly earlier, we just ensure it's finalized
       // We only update the necessary fields that are meant to be updated on finalize, though `set` with merge is safer
       transaction.set(saleRef, saleData, { merge: true });
    } else {
       saleData.date = now.toISOString();
       saleData.timestamp = now.getTime(); // Useful for queries
       transaction.set(saleRef, saleData);
    }
  });
};

export const togglePerfumeDecantSize = async (
  item: InventoryItem,
  size: DecantSize,
  enabled: boolean
): Promise<InventoryItem> => {
  const patch = buildDecantSizeToggleUpdate(item, size, enabled);
  const { openedBottleMl: _legacyOpened, ...cleanItem } = item;
  const updatedItem: InventoryItem = {
    ...cleanItem,
    ...patch,
  };
  const sanitizedUpdatedItem = JSON.parse(JSON.stringify(updatedItem));
  const sanitizedPatch = JSON.parse(JSON.stringify(patch));

  const batch = writeBatch(db);
  batch.set(doc(db, 'inventory', item.id), sanitizedUpdatedItem);

  if (item.productId) {
    const prodRef = doc(db, 'products', item.productId);
    const prodSnap = await getDoc(prodRef);
    if (prodSnap.exists()) {
      batch.update(prodRef, sanitizedPatch);
    }
  }

  await batch.commit();
  await syncToPublicCatalog(sanitizedUpdatedItem);

  return sanitizedUpdatedItem;
};

export const migrateAllPerfumesDecants = async (): Promise<{
  updatedCount: number;
  activeDecantsCount: number;
  updatedItems: InventoryItem[];
}> => {
  const qPerfumes = query(collection(db, 'inventory'), where('categoryType', '==', 'Perfumes'));
  const snap = await getDocs(qPerfumes);

  const perfumes = snap.docs.map(d => ({ ...d.data(), id: d.id } as InventoryItem));
  const updatedItems: InventoryItem[] = [];
  let activeDecantsCount = 0;

  // Keep batches well below Firestore's 500-op limit (up to 3 ops per item: inventory + products + public_catalog)
  const chunkSize = 100;
  for (let i = 0; i < perfumes.length; i += chunkSize) {
    const chunk = perfumes.slice(i, i + chunkSize);
    const batch = writeBatch(db);

    for (const item of chunk) {
      const patch = buildDecantMigrationPayload(item);
      const { openedBottleMl: _legacyOpened, ...cleanItem } = item;
      const updatedItem: InventoryItem = {
        ...cleanItem,
        ...patch,
      };
      const sanitizedItem = JSON.parse(JSON.stringify(updatedItem));
      const sanitizedPatch = JSON.parse(JSON.stringify(patch));

      if (updatedItem.hasDecants) {
        activeDecantsCount++;
      }

      batch.set(doc(db, 'inventory', item.id), sanitizedItem);

      if (item.productId) {
        const prodRef = doc(db, 'products', item.productId);
        const prodSnap = await getDoc(prodRef);
        if (prodSnap.exists()) {
          batch.update(prodRef, sanitizedPatch);
        }
      }

      const publicRef = doc(db, 'public_catalog', item.id);
      if (!isVisibleInPublicCatalog(sanitizedItem)) {
        batch.delete(publicRef);
      } else {
        batch.set(publicRef, buildPublicCatalogItem(sanitizedItem));
      }

      updatedItems.push(sanitizedItem);
    }

    await batch.commit();
  }

  return {
    updatedCount: updatedItems.length,
    activeDecantsCount,
    updatedItems,
  };
};

export const bulkToggleActiveDecantsSize = async (
  size: DecantSize,
  enabled: boolean
): Promise<{
  updatedCount: number;
  updatedItems: InventoryItem[];
}> => {
  const qPerfumes = query(collection(db, 'inventory'), where('categoryType', '==', 'Perfumes'));
  const snap = await getDocs(qPerfumes);

  const activePerfumes = snap.docs
    .map(d => ({ ...d.data(), id: d.id } as InventoryItem))
    .filter(item => getDecantConfig(item).hasAny);

  const updatedItems: InventoryItem[] = [];
  const chunkSize = 100;

  for (let i = 0; i < activePerfumes.length; i += chunkSize) {
    const chunk = activePerfumes.slice(i, i + chunkSize);
    const batch = writeBatch(db);

    for (const item of chunk) {
      const patch = buildDecantSizeToggleUpdate(item, size, enabled);
      const { openedBottleMl: _legacyOpened, ...cleanItem } = item;
      const updatedItem: InventoryItem = {
        ...cleanItem,
        ...patch,
      };
      const sanitizedItem = JSON.parse(JSON.stringify(updatedItem));
      const sanitizedPatch = JSON.parse(JSON.stringify(patch));

      batch.set(doc(db, 'inventory', item.id), sanitizedItem);

      if (item.productId) {
        const prodRef = doc(db, 'products', item.productId);
        const prodSnap = await getDoc(prodRef);
        if (prodSnap.exists()) {
          batch.update(prodRef, sanitizedPatch);
        }
      }

      const publicRef = doc(db, 'public_catalog', item.id);
      if (!isVisibleInPublicCatalog(sanitizedItem)) {
        batch.delete(publicRef);
      } else {
        batch.set(publicRef, buildPublicCatalogItem(sanitizedItem));
      }

      updatedItems.push(sanitizedItem);
    }

    await batch.commit();
  }

  return {
    updatedCount: updatedItems.length,
    updatedItems,
  };
};
export const adjustProductStock = async (
  productId: string,
  quantityChange: number,
  date: string,
  reason: string,
  variationType: 'sealed' | '5ml' | '10ml' | '30ml' = 'sealed',
  user?: { id?: string; name?: string }
): Promise<void> => {
  const inventoryRef = doc(db, 'inventory', productId);
  const kardexRef = doc(db, 'kardex_logs', generateId());

  await runTransaction(db, async (transaction) => {
    const inventoryDoc = await transaction.get(inventoryRef);
    if (!inventoryDoc.exists()) {
      throw new Error("El producto no existe en el inventario.");
    }

    const invData = inventoryDoc.data() as InventoryItem;
    let fieldToUpdate: 'units' | 'decants5ml' | 'decants10ml' | 'decants30ml' = 'units';
    if (variationType === '5ml') fieldToUpdate = 'decants5ml';
    else if (variationType === '10ml') fieldToUpdate = 'decants10ml';
    else if (variationType === '30ml') fieldToUpdate = 'decants30ml';

    const currentValue = (invData[fieldToUpdate] as number) || 0;
    const newValue = currentValue + quantityChange;

    if (newValue < 0) {
      throw new Error("El stock resultante no puede ser negativo.");
    }

    // Update stock (and confirm pending_count once physical count is applied)
    const invPatch: Record<string, unknown> = { [fieldToUpdate]: newValue };
    if (invData.inventoryStatus === 'pending_count') {
      invPatch.inventoryStatus = 'counted';
    }
    transaction.update(inventoryRef, invPatch);

    if (SYNC_PUBLIC_CATALOG_ON_SALE) {
      const publicRef = doc(db, 'public_catalog', productId);
      const updatedInv: InventoryItem = {
        ...invData,
        id: productId,
        [fieldToUpdate]: newValue,
        ...(invData.inventoryStatus === 'pending_count' ? { inventoryStatus: 'counted' as const } : {}),
      };
      if (!isVisibleInPublicCatalog(updatedInv)) {
        transaction.delete(publicRef);
      } else {
        transaction.set(publicRef, buildPublicCatalogItem(updatedInv));
      }
    }

    // Create Kardex log
    const baseReason = reason || 'Ajuste manual';
    const finalReason = variationType === 'sealed' ? baseReason : `${baseReason} (Decant ${variationType})`;
    const kardexPayload: Record<string, unknown> = {
      productId: productId,
      quantity: quantityChange,
      date: date,
      reason: finalReason,
      timestamp: new Date().getTime(),
      type: quantityChange >= 0 ? 'ENTRADA' : 'SALIDA',
      source: 'ADMIN_ADJUST',
      variationType,
      previousValue: currentValue,
      newValue,
    };
    if (invData.name) kardexPayload.productName = invData.name;
    if (user?.id) kardexPayload.userId = user.id;
    if (user?.name) kardexPayload.userName = user.name;
    transaction.set(kardexRef, kardexPayload);
  });
};


export const addProduct = async (product: Omit<Product, 'id'>): Promise<Product> => {
  const newProduct = { ...product };

  // Look for existing product in Bodega
  let existingInv;

  if (newProduct.barcode) {
    // Fast path: search by barcode using a query
    const qBarcode = query(collection(db, 'inventory'), where('barcode', '==', newProduct.barcode), where('storeId', '==', 'bodega'));
    const snap = await getDocs(qBarcode);
    if (!snap.empty) {
      const items = snap.docs.map(d => ({ ...d.data(), id: d.id } as InventoryItem));
      // Find the one that matches capacity exactly if multiple exist with same barcode
      existingInv = items.find(item => (item.capacity || '') === (newProduct.capacity || ''));
    }
  }

  // Fallback: search by name/brand/category/capacity if no barcode or no match by barcode
  if (!existingInv) {
    const qName = query(collection(db, 'inventory'), where('name', '==', newProduct.name), where('storeId', '==', 'bodega'));
    const nameSnap = await getDocs(qName);

    const potentialMatches = nameSnap.docs.map(d => ({...d.data(), id: d.id} as InventoryItem));

    existingInv = potentialMatches.find(item =>
      item.name.toLowerCase().trim() === newProduct.name.toLowerCase().trim() &&
      (item.brand || '') === (newProduct.brand || '') &&
      (item.category || '') === (newProduct.category || '') &&
      (item.capacity || '') === (newProduct.capacity || '')
    );
  }

  if (existingInv) {
    throw new Error('Este producto ya existe, si quieres agregar más stock ve a editarlo.');
  }

  const id = generateId();
  const { openedBottleMl: _legacyNewOpened, ...cleanNewProduct } = newProduct as Product;
  const newProductWithId: Product = { ...cleanNewProduct, id };
  const sanitizedNewProduct = JSON.parse(JSON.stringify(newProductWithId));
  await setDoc(doc(db, 'products', id), sanitizedNewProduct);

  // Create an initial inventory record in Bodega
  const invId = generateId();
  const invItem: InventoryItem = {
    id: invId,
    productId: id, // acts as reference to the original product that created it
    storeId: 'bodega',
    units: newProductWithId.units,
    name: newProductWithId.name,
    brand: newProductWithId.brand,
    category: newProductWithId.category,
    gender: newProductWithId.gender,
    capacity: newProductWithId.capacity,
    categoryType: newProductWithId.categoryType,
    barcode: newProductWithId.barcode,
    image: newProductWithId.image,
    priceBs: newProductWithId.priceBs,
    wholesalePrice: newProductWithId.wholesalePrice,
    sellingPrice: newProductWithId.sellingPrice,
    hasDecants: newProductWithId.hasDecants,
    decant5mlEnabled: newProductWithId.decant5mlEnabled,
    decants5ml: newProductWithId.decants5ml,
    decant5mlPrice: newProductWithId.decant5mlPrice,
    decant10mlEnabled: newProductWithId.decant10mlEnabled,
    decants10ml: newProductWithId.decants10ml,
    decant10mlPrice: newProductWithId.decant10mlPrice,
    decant30mlEnabled: newProductWithId.decant30mlEnabled,
    decants30ml: newProductWithId.decants30ml,
    decant30mlPrice: newProductWithId.decant30mlPrice,
  };
  const sanitizedInvItem = JSON.parse(JSON.stringify(invItem));
  await setDoc(doc(db, 'inventory', invId), sanitizedInvItem);
  await syncToPublicCatalog(sanitizedInvItem);

  // Create Kardex log for initial stock if > 0
  if (newProductWithId.units > 0) {
    const kardexRef = doc(db, 'kardex_logs', generateId());
    await setDoc(kardexRef, {
      productId: id,
      quantity: newProductWithId.units,
      date: new Date().toISOString().split('T')[0],
      reason: 'Inventario inicial',
      timestamp: new Date().getTime(),
      type: 'ENTRADA'
    });
  }

  return newProductWithId;
};

export const updateProduct = async (updatedProduct: Product, updatePricesAllStores: boolean = false): Promise<Product> => {
  // First, get the old product to calculate unit differences
  const docRef = doc(db, 'products', updatedProduct.id);
  const docSnap = await getDoc(docRef);
  if (!docSnap.exists()) throw new Error("Producto original no encontrado");
  const oldProduct = docSnap.data() as Product;

  // Save updated product record (stripping obsolete openedBottleMl)
  const { openedBottleMl: _legacyProdOpened, ...cleanUpdatedProduct } = updatedProduct;
  const sanitizedUpdatedProduct = JSON.parse(JSON.stringify(cleanUpdatedProduct));
  await setDoc(doc(db, 'products', updatedProduct.id), sanitizedUpdatedProduct);

  // We must update the inventory items across all stores
  let existingInvItems: InventoryItem[] = [];

  if (oldProduct.barcode) {
    const qBarcode = query(collection(db, 'inventory'), where('barcode', '==', oldProduct.barcode));
    const snap = await getDocs(qBarcode);
    if (!snap.empty) {
      existingInvItems = snap.docs.map(d => ({ ...d.data(), id: d.id } as InventoryItem));
      // Filter out items that have a different capacity
      existingInvItems = existingInvItems.filter(item => (item.capacity || '') === (oldProduct.capacity || ''));
    }
  }

  if (existingInvItems.length === 0) {
    const qName = query(collection(db, 'inventory'), where('name', '==', oldProduct.name));
    const nameSnap = await getDocs(qName);
    const potentialMatches = nameSnap.docs.map(d => ({...d.data(), id: d.id} as InventoryItem));

    existingInvItems = potentialMatches.filter(item =>
      item.name.toLowerCase().trim() === oldProduct.name.toLowerCase().trim() &&
      (item.brand || '') === (oldProduct.brand || '') &&
      (item.category || '') === (oldProduct.category || '') &&
      (item.capacity || '') === (oldProduct.capacity || '')
    );
  }

  const unitDifference = updatedProduct.units - oldProduct.units;

  // Update all found inventory items
  for (const inv of existingInvItems) {
    const { openedBottleMl: _legacyInvOpened, ...cleanInv } = inv;
    const updatedInv: InventoryItem = {
      ...cleanInv,
      name: updatedProduct.name,
      brand: updatedProduct.brand,
      category: updatedProduct.category,
      gender: updatedProduct.gender,
      capacity: updatedProduct.capacity,
      categoryType: updatedProduct.categoryType,
      image: updatedProduct.image || inv.image,
      barcode: updatedProduct.barcode || inv.barcode,
      hasDecants: updatedProduct.hasDecants ?? inv.hasDecants,
      decant5mlEnabled: updatedProduct.decant5mlEnabled ?? inv.decant5mlEnabled,
      decants5ml: updatedProduct.decants5ml ?? inv.decants5ml,
      decant5mlPrice: updatedProduct.decant5mlPrice ?? inv.decant5mlPrice,
      decant10mlEnabled: updatedProduct.decant10mlEnabled ?? inv.decant10mlEnabled,
      decants10ml: updatedProduct.decants10ml ?? inv.decants10ml,
      decant10mlPrice: updatedProduct.decant10mlPrice ?? inv.decant10mlPrice,
      decant30mlEnabled: updatedProduct.decant30mlEnabled ?? inv.decant30mlEnabled,
      decants30ml: updatedProduct.decants30ml ?? inv.decants30ml,
      decant30mlPrice: updatedProduct.decant30mlPrice ?? inv.decant30mlPrice,
    };

    if (inv.storeId === 'bodega') {
      updatedInv.units = Math.max(0, inv.units + unitDifference); // Adjust units only in bodega
      updatedInv.priceBs = updatedProduct.priceBs;
      updatedInv.wholesalePrice = updatedProduct.wholesalePrice;
      updatedInv.sellingPrice = updatedProduct.sellingPrice;
    } else if (updatePricesAllStores) {
      updatedInv.priceBs = updatedProduct.priceBs;
      updatedInv.wholesalePrice = updatedProduct.wholesalePrice;
      updatedInv.sellingPrice = updatedProduct.sellingPrice;
    }

    const sanitizedUpdatedInv = JSON.parse(JSON.stringify(updatedInv));
    await setDoc(doc(db, 'inventory', inv.id), sanitizedUpdatedInv);
    await syncToPublicCatalog(sanitizedUpdatedInv);
  }

  if (unitDifference !== 0) {
    const kardexRef = doc(db, 'kardex_logs', generateId());
    await setDoc(kardexRef, {
      productId: updatedProduct.id,
      quantity: Math.abs(unitDifference),
      date: new Date().toISOString().split('T')[0],
      reason: 'Ajuste por edición',
      timestamp: new Date().getTime(),
      type: unitDifference > 0 ? 'ENTRADA' : 'SALIDA'
    });
  }

  return updatedProduct;
};

export const deleteProduct = async (id: string): Promise<void> => {
  await deleteDoc(doc(db, 'products', id));
};

// Inventory Items

export interface PaginatedInventoryResult {
  items: InventoryItem[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
}

export const getPaginatedInventoryItems = async (
  lastDoc: QueryDocumentSnapshot<DocumentData> | null = null,
  limitCount: number = 20
): Promise<PaginatedInventoryResult> => {

  const constraints: any[] = [];

  // Ordering by name requires an index in Firestore if combined with other things, but simple order is fine.
  constraints.push(orderBy('name'));
  constraints.push(limit(limitCount));

  if (lastDoc) {
    constraints.push(startAfter(lastDoc));
  }

  const finalQ = query(collection(db, 'inventory'), ...constraints);

  const querySnapshot = await getDocs(finalQ);
  const items = querySnapshot.docs.map(doc => doc.data() as InventoryItem);

  return {
    items,
    lastDoc: querySnapshot.docs.length > 0 ? querySnapshot.docs[querySnapshot.docs.length - 1] : null
  };
};

export const searchInventoryItems = async (searchTerm: string): Promise<InventoryItem[]> => {
  const searchLower = searchTerm.toLowerCase();

  // NOTE: This will still fetch all items but ONLY when searching.
  // A better approach for search in firestore is a specific field query, but since it's "contains" search
  // we must filter client-side. We limit the number of results to 50 to avoid crashing the UI.
  const q = query(collection(db, 'inventory'));
  const querySnapshot = await getDocs(q);
  const allItems = querySnapshot.docs.map(doc => doc.data() as InventoryItem);

  return allItems.filter(p =>
    p.name.toLowerCase().includes(searchLower) ||
    (p.barcode && p.barcode.toLowerCase().includes(searchLower)) ||
    (p.brand && p.brand.toLowerCase().includes(searchLower))
  ).slice(0, 50); // limit search results
};

export const getInventoryItems = async (): Promise<InventoryItem[]> => {
  const q = query(collection(db, 'inventory'));
  const querySnapshot = await getDocs(q);
  return querySnapshot.docs.map(doc => doc.data() as InventoryItem);
};

export interface PaginatedKardexResult {
  items: KardexLog[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
}

export const getKardexLogs = async (
  lastDoc: QueryDocumentSnapshot<DocumentData> | null = null,
  limitCount: number = 50,
  startDate?: number,
  endDate?: number
): Promise<PaginatedKardexResult> => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const constraints: any[] = [];

  if (startDate !== undefined) {
    constraints.push(where('timestamp', '>=', startDate));
  }
  if (endDate !== undefined) {
    constraints.push(where('timestamp', '<=', endDate));
  }

  constraints.push(orderBy('timestamp', 'desc'));
  constraints.push(limit(limitCount));

  if (lastDoc) {
    constraints.push(startAfter(lastDoc));
  }

  const q = query(collection(db, 'kardex_logs'), ...constraints);
  const querySnapshot = await getDocs(q);
  const items = querySnapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as KardexLog));

  return {
    items,
    lastDoc: querySnapshot.docs.length > 0 ? querySnapshot.docs[querySnapshot.docs.length - 1] : null
  };
};

export interface PaginatedResult {
  items: PublicCatalogItem[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
}

// Pure builder for public_catalog document, strictly omitting private cost prices
// and all internal decant fields (decants are internal inventory/POS only)
export const buildPublicCatalogItem = (item: InventoryItem): PublicCatalogItem => {
  const publicItem: PublicCatalogItem = {
    id: item.id,
    productId: item.productId,
    storeId: item.storeId,
    units: item.units,
    name: item.name,
    brand: item.brand,
    category: item.category,
    gender: item.gender,
    capacity: item.capacity,
    categoryType: item.categoryType,
    image: item.image,
    sellingPrice: item.sellingPrice,
    originalPrice: item.originalPrice,
  };

  // Safely strip any undefined properties to prevent Firebase "invalid-argument" crashes on older records
  return JSON.parse(JSON.stringify(publicItem));
};

// Fetches inventory strictly from the server, 12 at a time, hiding sensitive data
export const syncToPublicCatalog = async (item: InventoryItem, isDelete: boolean = false): Promise<void> => {
  const docRef = doc(db, 'public_catalog', item.id);

  if (isDelete || !isVisibleInPublicCatalog(item)) {
    // If it's deleted or has no real availability, remove from public catalog
    await deleteDoc(docRef);
  } else {
    // Otherwise, create or update the public catalog record, strictly omitting private cost prices
    const sanitizedItem = buildPublicCatalogItem(item);
    await setDoc(docRef, sanitizedItem);
  }
};

export const syncAllToPublicCatalog = async (): Promise<{ success: number; failed: number }> => {
  const inventoryItems = await getInventoryItems();
  let successCount = 0;
  let failedCount = 0;

  const chunkSize = 20;
  for (let i = 0; i < inventoryItems.length; i += chunkSize) {
    const chunk = inventoryItems.slice(i, i + chunkSize);

    // We handle errors on a per-item basis so one bad item doesn't crash the whole sync
    const promises = chunk.map(async (item) => {
      try {
        await syncToPublicCatalog(item);
        successCount++;
      } catch (error) {
        console.error(`Failed to sync item ${item.id}:`, error);
        failedCount++;
      }
    });

    await Promise.all(promises);
  }

  return { success: successCount, failed: failedCount };
};

export const getPublicInventoryItems = async (
  lastDoc: QueryDocumentSnapshot<DocumentData> | null = null,
  genderFilter: string = 'Todos'
): Promise<PaginatedResult> => {

  let q;

  // Base query constraints
  const constraints: any[] = [where('units', '>', 0)];

  // Add gender filter if specified
  if (genderFilter !== 'Todos') {
    // Handling potential capitalization differences based on typical app usage
    if (genderFilter === 'Varón') {
      constraints.push(where('gender', 'in', ['Varón', 'varón', 'Hombre', 'hombre', 'VARÓN', 'HOMBRE']));
    } else if (genderFilter === 'Mujer') {
      constraints.push(where('gender', 'in', ['Mujer', 'mujer', 'MUJER']));
    } else if (genderFilter === 'Unisex') {
      constraints.push(where('gender', 'in', ['Unisex', 'unisex', 'UNISEX']));
    } else {
      constraints.push(where('gender', '==', genderFilter));
    }
  }

  // Order by name for consistent pagination
  // Firestore requirement: If using inequality filter (units > 0), you must order by that field first.
  constraints.push(orderBy('units', 'desc'));
  constraints.push(orderBy('name'));
  constraints.push(limit(12));

  if (lastDoc) {
    constraints.push(startAfter(lastDoc));
  }

  const finalQPublic = query(collection(db, 'public_catalog'), ...constraints);

  const querySnapshot = await getDocs(finalQPublic);

  const items = querySnapshot.docs.map(doc => doc.data() as PublicCatalogItem);

  return {
    items,
    lastDoc: querySnapshot.docs.length > 0 ? querySnapshot.docs[querySnapshot.docs.length - 1] : null
  };
};

export const updateInventoryItem = async (item: InventoryItem): Promise<InventoryItem> => {
  const { openedBottleMl: _legacyOpened, ...cleanItem } = item;
  const sanitizedItem = JSON.parse(JSON.stringify(cleanItem));
  await setDoc(doc(db, 'inventory', item.id), sanitizedItem);
  await syncToPublicCatalog(sanitizedItem);
  return sanitizedItem;
};

export const updateInventoryBarcode = async (id: string, barcode: string): Promise<void> => {
  await updateDoc(doc(db, 'inventory', id), { barcode });
};

export const deleteInventoryItem = async (id: string): Promise<void> => {
  await deleteDoc(doc(db, 'inventory', id));
  // We need the item to sync deletion, but if we don't have it, we just attempt to delete the public_catalog record by id
  await deleteDoc(doc(db, 'public_catalog', id));
};

export const syncOldProductsToInventory = async (): Promise<void> => {
  // Obsolete function since everything is new in Firebase, but keeping signature for safety.
  console.log("Sync not needed for Firebase initialized projects.");
};

// Users
export const getUsers = async (): Promise<User[]> => {
  const q = query(collection(db, 'users'));
  const querySnapshot = await getDocs(q);
  return querySnapshot.docs.map(doc => doc.data() as User);
};

// We don't expose addUser directly for Firebase Auth flow here,
// usually you create the user in Auth first, then save to DB.
// But we keep this for backwards compatibility where the UI uses it (needs to be refactored eventually if creating users from UI)
export const addUser = async (user: Omit<User, 'id'>, uid?: string): Promise<User> => {
  const id = uid || generateId();
  const newUser: User = { ...user, id };
  await setDoc(doc(db, 'users', id), newUser);
  return newUser;
};

export const updateUser = async (user: User): Promise<User> => {
  await setDoc(doc(db, 'users', user.id), user);
  return user;
};

export const deleteUser = async (id: string): Promise<void> => {
  await deleteDoc(doc(db, 'users', id));
};

export const getUserByUsername = async (username: string): Promise<User | null> => {
  const q = query(collection(db, 'users'), where('username', '==', username));
  const querySnapshot = await getDocs(q);
  if (querySnapshot.empty) return null;
  return querySnapshot.docs[0].data() as User;
};

// Database Reset
export const clearAllData = async (): Promise<void> => {
  // Warning: This clears almost all collections, but should ONLY be used in development or testing.
  const collectionsToClear = ['products', 'inventory', 'sales', 'transfers'];

  for (const collectionName of collectionsToClear) {
    const q = query(collection(db, collectionName));
    const querySnapshot = await getDocs(q);
    const deletePromises = querySnapshot.docs.map(docSnapshot => deleteDoc(doc(db, collectionName, docSnapshot.id)));
    await Promise.all(deletePromises);
  }
};

// Stores
export const getStores = async (): Promise<Store[]> => {
  const q = query(collection(db, 'stores'));
  const querySnapshot = await getDocs(q);
  return querySnapshot.docs.map(doc => doc.data() as Store);
};

export const addStore = async (store: Omit<Store, 'id'>): Promise<Store> => {
  const id = generateId();
  const newStore: Store = { ...store, id };
  await setDoc(doc(db, 'stores', id), newStore);
  return newStore;
};

export const deleteStore = async (id: string): Promise<void> => {
  await deleteDoc(doc(db, 'stores', id));
};

// Transfers
export const addTransfer = async (transfer: Omit<Transfer, 'id'>): Promise<Transfer> => {
  const id = generateId();
  const newTransfer: Transfer = { ...transfer, id };
  await setDoc(doc(db, 'transfers', id), newTransfer);
  return newTransfer;
};

export const processBulkTransfer = async (
  transferCart: {item: InventoryItem, quantity: number}[],
  targetStoreId: string,
  currentProducts: InventoryItem[]
): Promise<void> => {
  const batch = writeBatch(db);
  const now = new Date().toISOString();

  // Track dynamically updated inventory units during the batch processing
  const inMemoryInventory: Record<string, InventoryItem> = {};
  currentProducts.forEach(p => {
    inMemoryInventory[p.id] = { ...p };
  });

  for (const cartItem of transferCart) {
    const selectedProduct = inMemoryInventory[cartItem.item.id] || cartItem.item;
    const qty = cartItem.quantity;

    // 1. Record transfer
    const transferId = generateId();
    const newTransfer: Transfer = {
      id: transferId,
      productId: selectedProduct.id,
      fromStoreId: selectedProduct.storeId || 'bodega',
      toStoreId: targetStoreId,
      quantity: qty,
      date: now
    };
    batch.set(doc(db, 'transfers', transferId), newTransfer);

    // 2. Deduct from origin
    const originUpdated = {
      ...selectedProduct,
      units: selectedProduct.units - qty
    };
    batch.set(doc(db, 'inventory', selectedProduct.id), originUpdated);

    if (!isVisibleInPublicCatalog(originUpdated)) {
      batch.delete(doc(db, 'public_catalog', selectedProduct.id));
    } else {
      batch.set(doc(db, 'public_catalog', selectedProduct.id), buildPublicCatalogItem(originUpdated));
    }

    inMemoryInventory[selectedProduct.id] = originUpdated;

    // 3. Add to destination
    // Find if the target store already has this product
    const existingInTargetId = Object.keys(inMemoryInventory).find(id => {
      const p = inMemoryInventory[id];
      return p.productId === selectedProduct.productId && p.storeId === targetStoreId;
    });

    if (existingInTargetId) {
      const existingInTarget = inMemoryInventory[existingInTargetId];
      const targetUpdated = {
        ...existingInTarget,
        units: existingInTarget.units + qty
      };
      batch.set(doc(db, 'inventory', existingInTarget.id), targetUpdated);

      if (!isVisibleInPublicCatalog(targetUpdated)) {
        batch.delete(doc(db, 'public_catalog', existingInTarget.id));
      } else {
        batch.set(doc(db, 'public_catalog', existingInTarget.id), buildPublicCatalogItem(targetUpdated));
      }

      inMemoryInventory[existingInTarget.id] = targetUpdated;
    } else {
      const newInventoryId = crypto.randomUUID();
      const newInventoryForStore: InventoryItem = {
        ...selectedProduct,
        id: newInventoryId,
        storeId: targetStoreId,
        units: qty,
      };
      batch.set(doc(db, 'inventory', newInventoryId), newInventoryForStore);

      if (!isVisibleInPublicCatalog(newInventoryForStore)) {
        batch.delete(doc(db, 'public_catalog', newInventoryId));
      } else {
        batch.set(doc(db, 'public_catalog', newInventoryId), buildPublicCatalogItem(newInventoryForStore));
      }

      inMemoryInventory[newInventoryId] = newInventoryForStore;
    }
  }

  await batch.commit();
};

// Sales
export interface DailySalesSummary {
  productId: string;
  name: string;
  brand?: string;
  capacity?: string;
  image?: string;
  quantitySold: number;
  currentStock?: number | string;
  variationType?: 'sealed' | '5ml' | '10ml' | '30ml' | 'opened';
}

export const getSalesSummaryByDate = async (dateStr: string): Promise<DailySalesSummary[]> => {
  const sales = await getSales(dateStr, dateStr); // Use dateStr for both start and end to strictly query a single day
  const summaryMap = new Map<string, DailySalesSummary>();

  for (const sale of sales) {
    if ((sale as any).status === 'PENDING_QR') continue; // Don't count incomplete sales

    for (const item of sale.items) {
      const key = `${item.productId}-${item.variationType || 'sealed'}`;

      if (summaryMap.has(key)) {
        summaryMap.get(key)!.quantitySold += item.quantity;
      } else {
        summaryMap.set(key, {
          productId: item.productId,
          name: item.name,
          quantitySold: item.quantity,
          variationType: item.variationType
        });
      }
    }
  }

  const summaryList = Array.from(summaryMap.values());
  return summaryList.sort((a, b) => b.quantitySold - a.quantitySold);
};

export const getSales = async (startDateStr?: string, endDateStr?: string, userId?: string): Promise<Sale[]> => {
  const constraints: any[] = [];

  if (userId) {
    constraints.push(where('userId', '==', userId));
  }

  if (startDateStr && endDateStr) {
    // Treat dates as local time (YYYY-MM-DD)
    const [startYear, startMonth, startDay] = startDateStr.split('-').map(Number);
    const [endYear, endMonth, endDay] = endDateStr.split('-').map(Number);

    const startObj = new Date(startYear, startMonth - 1, startDay, 0, 0, 0, 0);
    const endObj = new Date(endYear, endMonth - 1, endDay, 23, 59, 59, 999);

    constraints.push(where('date', '>=', startObj.toISOString()));
    constraints.push(where('date', '<=', endObj.toISOString()));
  } else if (startDateStr) {
    // Fallback for single date (used by vendor view)
    const [year, month, day] = startDateStr.split('-').map(Number);
    const startDate = new Date(year, month - 1, day, 0, 0, 0, 0);
    const endDate = new Date(year, month - 1, day, 23, 59, 59, 999);

    constraints.push(where('date', '>=', startDate.toISOString()));
    constraints.push(where('date', '<=', endDate.toISOString()));
  }

  const q = query(collection(db, 'sales'), ...constraints);

  const querySnapshot = await getDocs(q);
  // Fix: explicitly inject the document ID into the returned object
  const sales = querySnapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as Sale));
  return sales.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
};

export const addSale = async (sale: Omit<Sale, 'id'>): Promise<Sale> => {
  const id = generateId();
  const newSale: Sale = { ...sale, id };
  await setDoc(doc(db, 'sales', id), newSale);
  return newSale;
};

export const cancelSale = async (saleId: string, items: { productId: string, name: string, quantity: number, variationType?: 'sealed' | '5ml' | '10ml' | '30ml' | 'opened' }[]): Promise<void> => {
  const saleRef = doc(db, 'sales', saleId);
  const now = new Date();

  await runTransaction(db, async (transaction) => {
    // 1. Read each unique inventory document once (all reads before writes)
    const uniqueProductIds = Array.from(new Set(items.map(i => i.productId)));
    const invMap = new Map<string, { ref: ReturnType<typeof doc>; data: InventoryItem }>();

    for (const productId of uniqueProductIds) {
      const inventoryRef = doc(db, 'inventory', productId);
      const inventoryDoc = await transaction.get(inventoryRef);
      if (inventoryDoc.exists()) {
        invMap.set(productId, { ref: inventoryRef, data: inventoryDoc.data() as InventoryItem });
      }
    }

    // Accumulate exact stock increments per (productId, field) in case a sale contains multiple items of the same product
    const pendingUpdates = new Map<string, { ref: ReturnType<typeof doc>; fields: Record<string, number> }>();
    const kardexEntries: { productId: string; quantity: number; reason: string }[] = [];

    for (const item of items) {
      const invEntry = invMap.get(item.productId);
      if (!invEntry) continue;

      const invData = invEntry.data;
      const qtyToRestore = Number(item.quantity) || 0;

      if (item.variationType === 'opened') {
        // Passive compatibility for legacy historical sales: log cancellation without reviving openedBottleMl
        kardexEntries.push({
          productId: item.productId,
          quantity: 0,
          reason: 'Anulación de Venta (Remate botella abierta legado)'
        });
        continue;
      }

      let fieldToUpdate: 'units' | 'decants5ml' | 'decants10ml' | 'decants30ml' = 'units';
      let logReason = 'Anulación de Venta';
      let kardexQuantity = qtyToRestore;

      if (item.variationType === '5ml') {
        fieldToUpdate = 'decants5ml';
        logReason = 'Anulación de Venta (Decant 5ml)';
        kardexQuantity = 0;
      } else if (item.variationType === '10ml') {
        fieldToUpdate = 'decants10ml';
        logReason = 'Anulación de Venta (Decant 10ml)';
        kardexQuantity = 0;
      } else if (item.variationType === '30ml') {
        fieldToUpdate = 'decants30ml';
        logReason = 'Anulación de Venta (Decant 30ml)';
        kardexQuantity = 0;
      }

      const existingUpdate = pendingUpdates.get(item.productId) || { ref: invEntry.ref, fields: {} };
      const baseValue = existingUpdate.fields[fieldToUpdate] !== undefined
        ? existingUpdate.fields[fieldToUpdate]
        : ((invData[fieldToUpdate] as number) || 0);

      existingUpdate.fields[fieldToUpdate] = baseValue + qtyToRestore;
      pendingUpdates.set(item.productId, existingUpdate);

      kardexEntries.push({
        productId: item.productId,
        quantity: kardexQuantity,
        reason: logReason
      });
    }

    // 2. Perform all inventory updates
    for (const { ref: invRef, fields } of pendingUpdates.values()) {
      transaction.update(invRef, fields);
    }

    // 3. Log ENTRADA to Kardex
    for (const entry of kardexEntries) {
      const kardexRef = doc(db, 'kardex_logs', generateId());
      transaction.set(kardexRef, {
        productId: entry.productId,
        quantity: entry.quantity,
        date: now.toISOString().split('T')[0],
        reason: entry.reason,
        timestamp: now.getTime(),
        type: 'ENTRADA'
      });
    }

    if (SYNC_PUBLIC_CATALOG_ON_SALE) {
      for (const [prodId, { fields }] of pendingUpdates.entries()) {
        const invEntry = invMap.get(prodId);
        if (!invEntry) continue;
        const publicRef = doc(db, 'public_catalog', prodId);
        const updatedInv: InventoryItem = { ...invEntry.data, id: prodId, ...fields };
        if (!isVisibleInPublicCatalog(updatedInv)) {
          transaction.delete(publicRef);
        } else {
          transaction.set(publicRef, buildPublicCatalogItem(updatedInv));
        }
      }
    }

    // 4. Delete the Sale record
    transaction.delete(saleRef);
  });
};

export const deleteSale = async (id: string): Promise<void> => {
  const docRef = doc(db, 'sales', id);
  const docSnap = await getDoc(docRef);
  if (!docSnap.exists()) return;
  const sale = docSnap.data() as Sale;

  // Restore inventory items by querying individual products
  for (const item of sale.items) {
    // Attempt to find by ID directly first
    const invItemSnap = await getDoc(doc(db, 'inventory', item.productId));
    let invItem = invItemSnap.exists() ? (invItemSnap.data() as InventoryItem) : null;

    // If not found by ID, query by productId and storeId
    if (!invItem) {
      const q = query(
        collection(db, 'inventory'),
        where('productId', '==', item.productId),
        where('storeId', '==', sale.storeId)
      );
      const qSnap = await getDocs(q);
      if (!qSnap.empty) {
        invItem = qSnap.docs[0].data() as InventoryItem;
      }
    }

    if (invItem) {
      await updateInventoryItem({
        ...invItem,
        units: invItem.units + item.quantity
      });
    }
  }

  // Delete the sale record
  await deleteDoc(docRef);
};


import { RestockItem } from '../types';

export const getRestockItems = async (): Promise<RestockItem[]> => {
  const q = query(collection(db, 'restock_list'), orderBy('createdAt', 'desc'));
  const querySnapshot = await getDocs(q);
  return querySnapshot.docs.map(doc => doc.data() as RestockItem);
};

export const addRestockItem = async (item: Omit<RestockItem, 'id' | 'createdAt'>): Promise<RestockItem> => {
  const id = generateId();
  const newItem: RestockItem = {
    ...item,
    id,
    createdAt: Date.now()
  };
  await setDoc(doc(db, 'restock_list', id), newItem);
  return newItem;
};

export const updateRestockItem = async (item: RestockItem): Promise<RestockItem> => {
  await updateDoc(doc(db, 'restock_list', item.id), { ...item });
  return item;
};

export const deleteRestockItem = async (id: string): Promise<void> => {
  await deleteDoc(doc(db, 'restock_list', id));
};

export const getCatalogConfig = async (): Promise<{ featuredBrands: string[] }> => {
  const docRef = doc(db, 'settings', 'catalog_config');
  const docSnap = await getDoc(docRef);
  if (docSnap.exists()) {
    return docSnap.data() as { featuredBrands: string[] };
  }
  return { featuredBrands: [] };
};

export const updateCatalogConfig = async (featuredBrands: string[]): Promise<void> => {
  const docRef = doc(db, 'settings', 'catalog_config');
  await setDoc(docRef, { featuredBrands }, { merge: true });
};

export interface PublicCatalogSnapshotMeta {
  fromCache: boolean;
  hasPendingWrites: boolean;
}

export const subscribePublicCatalogItems = (
  onData: (items: PublicCatalogItem[], meta: PublicCatalogSnapshotMeta) => void,
  onError?: (error: Error) => void
): Unsubscribe => {
  const publicCatalogRef = collection(db, 'public_catalog');
  const q = query(publicCatalogRef);

  return onSnapshot(
    q,
    (querySnapshot) => {
      const items = querySnapshot.docs.map((docSnap) => ({
        ...(docSnap.data() as PublicCatalogItem),
        id: docSnap.id,
      }));
      onData(items, {
        fromCache: querySnapshot.metadata.fromCache,
        hasPendingWrites: querySnapshot.metadata.hasPendingWrites,
      });
    },
    (error) => {
      console.error('Error subscribing to public_catalog:', error);
      if (onError) {
        onError(error);
      }
    }
  );
};

export const getPublicCatalogItemsByIds = async (
  ids: string[]
): Promise<Map<string, PublicCatalogItem | null>> => {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  const entries = await Promise.all(
    uniqueIds.map(async (id) => {
      const snap = await getDoc(doc(db, 'public_catalog', id));
      if (!snap.exists()) {
        return [id, null] as const;
      }
      return [id, { ...(snap.data() as PublicCatalogItem), id: snap.id }] as const;
    })
  );
  return new Map(entries);
};

export const getAllPublicInventoryItems = async () => {
  try {
    const publicCatalogRef = collection(db, 'public_catalog');
    const q = query(publicCatalogRef);
    const querySnapshot = await getDocs(q);

    return querySnapshot.docs.map(docSnap => ({
      ...(docSnap.data() as PublicCatalogItem),
      id: docSnap.id
    }));
  } catch (error) {
    console.error("Error fetching all public items:", error);
    throw error;
  }
};

import { Delivery, DeliveryItem } from '../types';
import {
  aggregateDeliveryItems,
  getStockFieldForVariation,
  getVariationLabel,
  validateDeliveryItemAgainstProduct,
  validateVoidReason,
} from '../utils/deliveries';

export interface DeliveryUser {
  id: string;
  name: string;
}

export const createDelivery = async (
  items: DeliveryItem[],
  note: string | undefined,
  date: string | undefined,
  user: DeliveryUser
): Promise<Delivery> => {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('La entrega debe contener al menos un producto.');
  }
  if (!user?.id) {
    throw new Error('Usuario inválido para registrar la entrega.');
  }

  const parsedDate = date ? new Date(date) : new Date();
  if (Number.isNaN(parsedDate.getTime())) {
    throw new Error('La fecha de la entrega no es válida.');
  }
  const isoDate = parsedDate.toISOString();
  const timestamp = parsedDate.getTime();
  const kardexDate = isoDate.split('T')[0];
  const trimmedNote = (note || '').trim();

  const aggregatedItems = aggregateDeliveryItems(items);
  const deliveryId = generateId();
  const deliveryRef = doc(db, 'deliveries', deliveryId);

  return await runTransaction(db, async (transaction) => {
    // 1. All reads before any writes
    const uniqueProductIds = Array.from(new Set(aggregatedItems.map(i => i.productId)));
    const invMap = new Map<string, { ref: ReturnType<typeof doc>; data: InventoryItem }>();

    for (const productId of uniqueProductIds) {
      const invRef = doc(db, 'inventory', productId);
      const invSnap = await transaction.get(invRef);
      if (!invSnap.exists()) {
        throw new Error(`El producto "${productId}" no existe en el inventario.`);
      }
      invMap.set(productId, { ref: invRef, data: invSnap.data() as InventoryItem });
    }

    // 2. Validate against live inventory and accumulate updates
    const pendingUpdates = new Map<string, { ref: ReturnType<typeof doc>; fields: Record<string, number> }>();
    const normalizedItems: DeliveryItem[] = [];
    const kardexEntries: {
      productId: string;
      productName: string;
      variationType: DeliveryItem['variationType'];
      quantity: number;
      reason: string;
      previousValue: number;
      newValue: number;
    }[] = [];

    for (const item of aggregatedItems) {
      const invEntry = invMap.get(item.productId)!;
      const invData = invEntry.data;

      const validation = validateDeliveryItemAgainstProduct(item, invData);
      if (!validation.valid) {
        throw new Error(validation.error);
      }

      const field = getStockFieldForVariation(item.variationType);
      const existingUpdate = pendingUpdates.get(item.productId) || { ref: invEntry.ref, fields: {} };
      const baseValue = existingUpdate.fields[field] !== undefined
        ? existingUpdate.fields[field]
        : Number(invData[field] || 0);

      existingUpdate.fields[field] = baseValue + item.quantity;
      pendingUpdates.set(item.productId, existingUpdate);

      normalizedItems.push({
        productId: item.productId,
        name: invData.name || item.name,
        categoryType: invData.categoryType || item.categoryType || '',
        variationType: item.variationType,
        quantity: item.quantity,
      });

      const baseReason = `Entrega ${deliveryId}`;
      const reason = item.variationType === 'sealed'
        ? baseReason
        : `${baseReason} (${getVariationLabel(item.variationType)})`;

      kardexEntries.push({
        productId: item.productId,
        productName: invData.name || item.name,
        variationType: item.variationType,
        quantity: item.quantity,
        reason,
        previousValue: baseValue,
        newValue: baseValue + item.quantity,
      });
    }

    // 3. Writes: inventory, public_catalog, kardex_logs, deliveries
    for (const { ref: invRef, fields } of pendingUpdates.values()) {
      transaction.update(invRef, fields);
    }

    if (SYNC_PUBLIC_CATALOG_ON_SALE) {
      for (const [prodId, { fields }] of pendingUpdates.entries()) {
        const invEntry = invMap.get(prodId)!;
        const updatedInv: InventoryItem = { ...invEntry.data, id: prodId, ...fields };
        const publicRef = doc(db, 'public_catalog', prodId);
        if (isVisibleInPublicCatalog(updatedInv)) {
          transaction.set(
            publicRef,
            buildPublicCatalogItem(updatedInv)
          );
        } else {
          transaction.delete(publicRef);
        }
      }
    }

    for (const entry of kardexEntries) {
      const kardexRef = doc(db, 'kardex_logs', generateId());
      const kardexPayload: Record<string, unknown> = {
        productId: entry.productId,
        quantity: entry.quantity,
        date: kardexDate,
        reason: entry.reason,
        timestamp,
        type: 'ENTRADA',
        deliveryId,
        source: 'DELIVERY',
        variationType: entry.variationType,
        userId: user.id,
        userName: user.name || user.id,
        previousValue: entry.previousValue,
        newValue: entry.newValue,
      };
      if (entry.productName) kardexPayload.productName = entry.productName;
      transaction.set(kardexRef, kardexPayload);
    }

    const deliveryDoc: Delivery = {
      id: deliveryId,
      date: isoDate,
      timestamp,
      userId: user.id,
      userName: user.name || user.id,
      status: 'ACTIVE',
      items: normalizedItems,
      ...(trimmedNote ? { note: trimmedNote } : {}),
    };

    transaction.set(deliveryRef, deliveryDoc);
    return deliveryDoc;
  });
};

export const voidDelivery = async (
  id: string,
  reason: string,
  user: DeliveryUser
): Promise<Delivery> => {
  const reasonCheck = validateVoidReason(reason);
  if (!reasonCheck.valid) {
    throw new Error(reasonCheck.error);
  }
  if (!user?.id) {
    throw new Error('Usuario inválido para anular la entrega.');
  }

  const deliveryRef = doc(db, 'deliveries', id);
  const now = new Date();
  const voidedAt = now.toISOString();
  const nowTimestamp = now.getTime();
  const kardexDate = voidedAt.split('T')[0];
  const voidedBy = user.name || user.id;

  return await runTransaction(db, async (transaction) => {
    // 1. All reads before any writes
    const deliverySnap = await transaction.get(deliveryRef);
    if (!deliverySnap.exists()) {
      throw new Error('La entrega no existe.');
    }

    const delivery = deliverySnap.data() as Delivery;
    if (delivery.status !== 'ACTIVE') {
      throw new Error('La entrega ya fue anulada.');
    }

    const aggregatedItems = aggregateDeliveryItems(delivery.items || []);
    const uniqueProductIds = Array.from(new Set(aggregatedItems.map(i => i.productId)));
    const invMap = new Map<string, { ref: ReturnType<typeof doc>; data: InventoryItem }>();

    for (const productId of uniqueProductIds) {
      const invRef = doc(db, 'inventory', productId);
      const invSnap = await transaction.get(invRef);
      if (!invSnap.exists()) {
        const missingItem = aggregatedItems.find(i => i.productId === productId);
        throw new Error(
          `No se puede anular: el producto "${missingItem?.name || productId}" ya no existe en el inventario.`
        );
      }
      invMap.set(productId, { ref: invRef, data: invSnap.data() as InventoryItem });
    }

    // 2. Validate sufficient stock and compute decrements
    const pendingUpdates = new Map<string, { ref: ReturnType<typeof doc>; fields: Record<string, number> }>();
    const kardexEntries: {
      productId: string;
      productName: string;
      variationType: DeliveryItem['variationType'];
      quantity: number;
      reason: string;
      previousValue: number;
      newValue: number;
    }[] = [];

    for (const item of aggregatedItems) {
      const invEntry = invMap.get(item.productId)!;
      const invData = invEntry.data;
      const field = getStockFieldForVariation(item.variationType);

      const existingUpdate = pendingUpdates.get(item.productId) || { ref: invEntry.ref, fields: {} };
      const currentValue = existingUpdate.fields[field] !== undefined
        ? existingUpdate.fields[field]
        : Number(invData[field] || 0);
      const newValue = currentValue - item.quantity;

      if (newValue < 0) {
        throw new Error(
          `Stock insuficiente para anular "${invData.name || item.name}" (${getVariationLabel(item.variationType)}): disponible ${currentValue}, a descontar ${item.quantity}.`
        );
      }

      existingUpdate.fields[field] = newValue;
      pendingUpdates.set(item.productId, existingUpdate);

      const baseReason = `Anulación entrega ${id}: ${reasonCheck.trimmed}`;
      const logReason = item.variationType === 'sealed'
        ? baseReason
        : `${baseReason} (${getVariationLabel(item.variationType)})`;

      kardexEntries.push({
        productId: item.productId,
        productName: invData.name || item.name,
        variationType: item.variationType,
        quantity: -item.quantity,
        reason: logReason,
        previousValue: currentValue,
        newValue,
      });
    }

    // 3. Writes: inventory, public_catalog, kardex_logs, deliveries (update VOIDED, never delete)
    for (const { ref: invRef, fields } of pendingUpdates.values()) {
      transaction.update(invRef, fields);
    }

    if (SYNC_PUBLIC_CATALOG_ON_SALE) {
      for (const [prodId, { fields }] of pendingUpdates.entries()) {
        const invEntry = invMap.get(prodId)!;
        const publicRef = doc(db, 'public_catalog', prodId);
        const updatedInv: InventoryItem = { ...invEntry.data, id: prodId, ...fields };
        if (!isVisibleInPublicCatalog(updatedInv)) {
          transaction.delete(publicRef);
        } else {
          transaction.set(
            publicRef,
            buildPublicCatalogItem(updatedInv)
          );
        }
      }
    }

    for (const entry of kardexEntries) {
      const kardexRef = doc(db, 'kardex_logs', generateId());
      const kardexPayload: Record<string, unknown> = {
        productId: entry.productId,
        quantity: entry.quantity,
        date: kardexDate,
        reason: entry.reason,
        timestamp: nowTimestamp,
        type: 'SALIDA',
        deliveryId: id,
        source: 'DELIVERY',
        variationType: entry.variationType,
        userId: user.id,
        userName: voidedBy,
        previousValue: entry.previousValue,
        newValue: entry.newValue,
      };
      if (entry.productName) kardexPayload.productName = entry.productName;
      transaction.set(kardexRef, kardexPayload);
    }

    transaction.update(deliveryRef, {
      status: 'VOIDED',
      voidReason: reasonCheck.trimmed,
      voidedAt,
      voidedBy,
    });

    return {
      ...delivery,
      id,
      status: 'VOIDED',
      voidReason: reasonCheck.trimmed,
      voidedAt,
      voidedBy,
    };
  });
};

export const getDeliveries = async (limitCount: number = 50): Promise<Delivery[]> => {
  const q = query(
    collection(db, 'deliveries'),
    orderBy('timestamp', 'desc'),
    limit(limitCount)
  );
  const snapshot = await getDocs(q);
  return snapshot.docs.map(d => ({ ...(d.data() as Delivery), id: d.id }));
};
