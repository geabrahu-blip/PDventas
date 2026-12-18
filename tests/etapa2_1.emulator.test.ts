// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, beforeAll, afterAll, beforeEach, expect, vi } from 'vitest';
import {
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, collection } from 'firebase/firestore';
import { ENABLE_OPENED_SALE } from '../utils/featureFlags';
import type { InventoryItem } from '../types';

const hasEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const PROJECT_ID = 'demo-pieldivina-func';
const ADMIN_UID = 'admin-func-1';
const SELLER_UID = 'seller-func-1';

// Mutable holder injected into mocked ../services/firebase so services/db.ts runs unmodified against Emulator
let activeDb: any = null;

vi.mock('../services/firebase', () => ({
  get db() {
    return activeDb;
  },
  auth: {},
  storage: {},
  secondaryAuth: {},
}));

const seedSkincare: InventoryItem = {
  id: 'inv-skin-1',
  productId: 'prod-skin-1',
  storeId: 'bodega',
  units: 5,
  name: 'Serum Vitamina C',
  brand: 'La Roche-Posay',
  category: 'Suero',
  gender: 'Todo tipo de piel',
  capacity: '30ml',
  categoryType: 'Skincare',
  barcode: '12345',
  image: 'https://example.com/serum.webp',
  priceBs: 100,
  wholesalePrice: 120,
  sellingPrice: 180,
};

const seedPerfume: InventoryItem = {
  id: 'inv-perf-1',
  productId: 'prod-perf-1',
  storeId: 'bodega',
  units: 1,
  name: 'Khamrah',
  brand: 'Lattafa',
  category: 'EDP',
  gender: 'Unisex',
  capacity: '100ml',
  categoryType: 'Perfumes',
  barcode: '54321',
  image: 'https://example.com/khamrah.webp',
  priceBs: 0,
  wholesalePrice: 0,
  sellingPrice: 320,
  hasDecants: true,
  decants5ml: 3,
  decant5mlPrice: 40,
  decants10ml: 2,
  decant10mlPrice: 75,
  decants30ml: 0,
  decant30mlPrice: 220,
  openedBottleMl: 40,
};

describe.runIf(hasEmulator)('Etapa 2.1 — Casos funcionales reales de services/db.ts en Emulator', () => {
  let testEnv: RulesTestEnvironment;

  beforeAll(async () => {
    const [host, portStr] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        host,
        port: Number(portStr),
        rules: readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8'),
      },
    });
  });

  afterAll(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminSeedDb = ctx.firestore();
      await setDoc(doc(adminSeedDb, 'users', ADMIN_UID), {
        id: ADMIN_UID,
        name: 'Admin',
        email: 'admin@pieldivina.com',
        role: 'admin',
      });
      await setDoc(doc(adminSeedDb, 'users', SELLER_UID), {
        id: SELLER_UID,
        name: 'Vendedor',
        email: 'vendedor@pieldivina.com',
        role: 'user',
      });
      await setDoc(doc(adminSeedDb, 'inventory', seedSkincare.id), seedSkincare);
      await setDoc(doc(adminSeedDb, 'inventory', seedPerfume.id), seedPerfume);
      await setDoc(doc(adminSeedDb, 'public_catalog', seedSkincare.id), {
        id: seedSkincare.id,
        productId: seedSkincare.productId,
        storeId: seedSkincare.storeId,
        units: seedSkincare.units,
        name: seedSkincare.name,
        brand: seedSkincare.brand,
        category: seedSkincare.category,
        gender: seedSkincare.gender,
        capacity: seedSkincare.capacity,
        categoryType: seedSkincare.categoryType,
        image: seedSkincare.image,
        sellingPrice: seedSkincare.sellingPrice,
      });
      await setDoc(doc(adminSeedDb, 'public_catalog', seedPerfume.id), {
        id: seedPerfume.id,
        productId: seedPerfume.productId,
        storeId: seedPerfume.storeId,
        units: seedPerfume.units,
        name: seedPerfume.name,
        brand: seedPerfume.brand,
        category: seedPerfume.category,
        gender: seedPerfume.gender,
        capacity: seedPerfume.capacity,
        categoryType: seedPerfume.categoryType,
        image: seedPerfume.image,
        sellingPrice: seedPerfume.sellingPrice,
      });
    });
  });

  it('Caso 1: Venta sellada con stock restante (5 -> 3) actualiza inventory y public_catalog sin filtrar costos', async () => {
    activeDb = testEnv.authenticatedContext(SELLER_UID).firestore();
    const { processPOSSale } = await import('../services/db');

    await processPOSSale(
      'Cliente 1',
      [{ productId: seedSkincare.id, name: seedSkincare.name, quantity: 2, price: 180, subtotal: 360 }],
      360,
      350,
      10,
      'Cash',
      SELLER_UID,
      'Vendedor'
    );

    const invSnap = await getDoc(doc(activeDb, 'inventory', seedSkincare.id));
    const pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedSkincare.id));
    expect(invSnap.data()?.units).toBe(3);
    expect(pubSnap.exists()).toBe(true);
    expect(pubSnap.data()?.units).toBe(3);
    expect(pubSnap.data()?.priceBs).toBeUndefined();
    expect(pubSnap.data()?.wholesalePrice).toBeUndefined();
  });

  it('Caso 2: Venta sellada que agota stock sin decants (5 -> 0) elimina documento de public_catalog', async () => {
    activeDb = testEnv.authenticatedContext(SELLER_UID).firestore();
    const { processPOSSale } = await import('../services/db');

    await processPOSSale(
      'Cliente 2',
      [{ productId: seedSkincare.id, name: seedSkincare.name, quantity: 5, price: 180, subtotal: 900, variationType: 'sealed' }],
      900,
      900,
      0,
      'QR',
      SELLER_UID,
      'Vendedor'
    );

    const invSnap = await getDoc(doc(activeDb, 'inventory', seedSkincare.id));
    const pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedSkincare.id));
    expect(invSnap.data()?.units).toBe(0);
    expect(pubSnap.exists()).toBe(false);
  });

  it('Caso 3: Anulación (cancelSale como admin) de venta agotada (0 -> 1) restaura inventory y public_catalog sin costos', async () => {
    activeDb = testEnv.authenticatedContext(SELLER_UID).firestore();
    const { processPOSSale, cancelSale } = await import('../services/db');

    await processPOSSale(
      'Cliente 3',
      [{ productId: seedPerfume.id, name: `${seedPerfume.name} (Sellado)`, quantity: 1, price: 320, subtotal: 320, variationType: 'sealed' }],
      320,
      320,
      0,
      'Cash',
      SELLER_UID,
      'Vendedor'
    );

    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const salesSnap = await getDocs(collection(activeDb, 'sales'));
    expect(salesSnap.size).toBe(1);
    const saleDoc = salesSnap.docs[0];

    await cancelSale(saleDoc.id, saleDoc.data().items);

    const invSnap = await getDoc(doc(activeDb, 'inventory', seedPerfume.id));
    const pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedPerfume.id));
    expect(invSnap.data()?.units).toBe(1);
    expect(pubSnap.exists()).toBe(true);
    expect(pubSnap.data()?.units).toBe(1);
    expect(pubSnap.data()?.priceBs).toBeUndefined();
    expect(pubSnap.data()?.wholesalePrice).toBeUndefined();
  });

  it('Caso 4: Venta de decant (5ml) descuenta decants5ml sin alterar public_catalog', async () => {
    activeDb = testEnv.authenticatedContext(SELLER_UID).firestore();
    const { processPOSSale } = await import('../services/db');

    await processPOSSale(
      'Cliente Decant',
      [{ productId: seedPerfume.id, name: `${seedPerfume.name} (Decant 5ml)`, quantity: 1, price: 40, subtotal: 40, variationType: '5ml' }],
      40,
      40,
      0,
      'Cash',
      SELLER_UID,
      'Vendedor'
    );

    const invSnap = await getDoc(doc(activeDb, 'inventory', seedPerfume.id));
    const pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedPerfume.id));
    expect(invSnap.data()?.decants5ml).toBe(2);
    expect(invSnap.data()?.units).toBe(1);
    expect(pubSnap.data()?.units).toBe(1);
  });

  it('Caso 5: adjustProductStock (admin) +2 actualiza public_catalog y ajuste a 0 lo elimina', async () => {
    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { adjustProductStock } = await import('../services/db');

    await adjustProductStock(seedSkincare.id, 2, '2026-12-09', 'Reposición');
    let pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedSkincare.id));
    expect(pubSnap.exists()).toBe(true);
    expect(pubSnap.data()?.units).toBe(7);

    await adjustProductStock(seedSkincare.id, -7, '2026-12-09', 'Baja por merma');
    pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedSkincare.id));
    expect(pubSnap.exists()).toBe(false);
  });

  it('Caso 6: Edición parcial de barcode como vendedor (updateInventoryBarcode) solo modifica barcode sin tocar public_catalog', async () => {
    activeDb = testEnv.authenticatedContext(SELLER_UID).firestore();
    const { updateInventoryBarcode } = await import('../services/db');

    await updateInventoryBarcode(seedSkincare.id, '987654321');

    const invSnap = await getDoc(doc(activeDb, 'inventory', seedSkincare.id));
    const pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedSkincare.id));
    expect(invSnap.data()?.barcode).toBe('987654321');
    expect(invSnap.data()?.sellingPrice).toBe(180);
    expect(pubSnap.data()?.barcode).toBeUndefined();
    expect(pubSnap.data()?.units).toBe(5);
  });

  it('Caso 7: Edición completa como admin (updateInventoryItem) guarda todo y sincroniza public_catalog', async () => {
    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { updateInventoryItem } = await import('../services/db');

    await updateInventoryItem({
      ...seedSkincare,
      sellingPrice: 199,
      units: 8,
    });

    const invSnap = await getDoc(doc(activeDb, 'inventory', seedSkincare.id));
    const pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedSkincare.id));
    expect(invSnap.data()?.sellingPrice).toBe(199);
    expect(pubSnap.data()?.sellingPrice).toBe(199);
    expect(pubSnap.data()?.units).toBe(8);
  });

  it('Caso 8: Visibilidad con ENABLE_OPENED_SALE = false (solo botella abierta NO vendible; solo decants SÍ vendible)', () => {
    expect(ENABLE_OPENED_SALE).toBe(false);
    const hasAvailableStock = (p: InventoryItem) => {
      if (p.units > 0) return true;
      if (p.categoryType === 'Perfumes') {
        return (
          (p.decants5ml || 0) > 0 ||
          (p.decants10ml || 0) > 0 ||
          (p.decants30ml || 0) > 0 ||
          (ENABLE_OPENED_SALE && (p.openedBottleMl || 0) > 0)
        );
      }
      return false;
    };

    const onlyOpened: InventoryItem = { ...seedPerfume, units: 0, decants5ml: 0, decants10ml: 0, decants30ml: 0, openedBottleMl: 30 };
    const onlyDecants: InventoryItem = { ...seedPerfume, units: 0, decants5ml: 2, decants10ml: 0, decants30ml: 0, openedBottleMl: 30 };

    expect(hasAvailableStock(onlyOpened)).toBe(false);
    expect(hasAvailableStock(onlyDecants)).toBe(true);
  });

  it('Caso 9: Venta histórica opened se anula correctamente con cancelSale (admin) en modo legado sin revivir openedBottleMl', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'inventory', seedPerfume.id), { ...seedPerfume, openedBottleMl: 0 });
      await setDoc(doc(db, 'sales', 'hist-opened-1'), {
        storeId: 'bodega',
        userId: SELLER_UID,
        clientName: 'Cliente Histórico',
        items: [{ productId: seedPerfume.id, name: 'Khamrah (Remate Abierto 40ml)', quantity: 1, price: 90, subtotal: 90, variationType: 'opened' }],
        subtotal: 90,
        total: 90,
        discount: 0,
        globalDiscount: 0,
        paymentMethod: 'Cash',
        date: '2026-12-01T12:00:00.000Z',
        status: 'PAID',
      });
    });

    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { cancelSale } = await import('../services/db');

    await cancelSale('hist-opened-1', [
      { productId: seedPerfume.id, name: 'Khamrah (Remate Abierto 40ml)', quantity: 1, variationType: 'opened' },
    ]);

    const saleSnap = await getDoc(doc(activeDb, 'sales', 'hist-opened-1'));
    const kardexSnap = await getDocs(collection(activeDb, 'kardex_logs'));
    expect(saleSnap.exists()).toBe(false);
    expect(kardexSnap.docs.some((d) => d.data().type === 'ENTRADA' && d.data().productId === seedPerfume.id)).toBe(true);
  });

  it('Caso 10: Rollback con SYNC_PUBLIC_CATALOG_ON_SALE = false no modifica public_catalog en processPOSSale', async () => {
    vi.resetModules();
    vi.doMock('../utils/featureFlags', () => ({
      ENABLE_OPENED_SALE: true,
      SYNC_PUBLIC_CATALOG_ON_SALE: false,
    }));
    vi.doMock('../services/firebase', () => ({
      get db() {
        return activeDb;
      },
      auth: {},
      storage: {},
      secondaryAuth: {},
    }));

    activeDb = testEnv.authenticatedContext(SELLER_UID).firestore();
    const { processPOSSale } = await import('../services/db');

    await processPOSSale(
      'Cliente Rollback',
      [{ productId: seedSkincare.id, name: seedSkincare.name, quantity: 2, price: 180, subtotal: 360 }],
      360,
      360,
      0,
      'Cash',
      SELLER_UID,
      'Vendedor'
    );

    const invSnap = await getDoc(doc(activeDb, 'inventory', seedSkincare.id));
    const pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedSkincare.id));
    expect(invSnap.data()?.units).toBe(3);
    // public_catalog stays at seeded value 5 because flag is false
    expect(pubSnap.data()?.units).toBe(5);

    vi.doUnmock('../utils/featureFlags');
    vi.resetModules();
  });
});
