// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, beforeAll, afterAll, beforeEach, expect } from 'vitest';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  runTransaction,
} from 'firebase/firestore';

const hasEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const PROJECT_ID = 'demo-pieldivina-rules';

const ADMIN_UID = 'admin-uid-1';
const SELLER_1_UID = 'seller-uid-1';
const SELLER_2_UID = 'seller-uid-2';
const NO_ROLE_UID = 'no-role-uid';
const INVALID_ROLE_ADMIN_CASE_UID = 'invalid-role-admin-case';
const INVALID_ROLE_VENDEDOR_UID = 'invalid-role-vendedor';

const baseInventoryItem = {
  id: 'inv-1',
  productId: 'prod-1',
  storeId: 'bodega',
  units: 5,
  name: 'Crema Hidratante',
  brand: 'CeraVe',
  category: 'Crema',
  gender: 'Todo tipo de piel',
  capacity: '50ml',
  categoryType: 'Skincare',
  barcode: '111222',
  image: 'https://example.com/img.webp',
  priceBs: 80,
  wholesalePrice: 100,
  sellingPrice: 150,
};

const basePerfumeItem = {
  id: 'inv-perfume',
  productId: 'prod-perfume',
  storeId: 'bodega',
  units: 2,
  name: 'Perfume Floral',
  brand: 'Lattafa',
  category: 'EDP',
  gender: 'Mujer',
  capacity: '100ml',
  categoryType: 'Perfumes',
  barcode: '999888',
  image: 'https://example.com/perfume.webp',
  priceBs: 0,
  wholesalePrice: 0,
  sellingPrice: 300,
  hasDecants: true,
  decants5ml: 4,
  decant5mlPrice: 40,
  decants10ml: 2,
  decant10mlPrice: 75,
  decants30ml: 1,
  decant30mlPrice: 220,
  openedBottleMl: 35,
};

const basePublicCatalogItem = {
  id: 'inv-1',
  productId: 'prod-1',
  storeId: 'bodega',
  units: 5,
  name: 'Crema Hidratante',
  brand: 'CeraVe',
  category: 'Crema',
  gender: 'Todo tipo de piel',
  capacity: '50ml',
  categoryType: 'Skincare',
  image: 'https://example.com/img.webp',
  sellingPrice: 150,
};

describe.runIf(hasEmulator)('Firestore Security Rules (demo-pieldivina Emulator)', () => {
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
      const db = ctx.firestore();
      await setDoc(doc(db, 'users', ADMIN_UID), {
        id: ADMIN_UID,
        name: 'Admin Principal',
        email: 'admin@pieldivina.com',
        role: 'admin',
      });
      await setDoc(doc(db, 'users', SELLER_1_UID), {
        id: SELLER_1_UID,
        name: 'Vendedor 1',
        email: 'vendedor1@pieldivina.com',
        role: 'user',
      });
      await setDoc(doc(db, 'users', SELLER_2_UID), {
        id: SELLER_2_UID,
        name: 'Vendedor 2',
        email: 'vendedor2@pieldivina.com',
        role: 'user',
      });
      await setDoc(doc(db, 'users', INVALID_ROLE_ADMIN_CASE_UID), {
        id: INVALID_ROLE_ADMIN_CASE_UID,
        name: 'Bad Role Case',
        email: 'badcase@pieldivina.com',
        role: 'Admin',
      });
      await setDoc(doc(db, 'users', INVALID_ROLE_VENDEDOR_UID), {
        id: INVALID_ROLE_VENDEDOR_UID,
        name: 'Bad Role Name',
        email: 'badname@pieldivina.com',
        role: 'vendedor',
      });
      await setDoc(doc(db, 'inventory', 'inv-1'), baseInventoryItem);
      await setDoc(doc(db, 'inventory', 'inv-perfume'), basePerfumeItem);
      await setDoc(doc(db, 'public_catalog', 'inv-1'), basePublicCatalogItem);
      await setDoc(doc(db, 'settings', 'catalog_config'), { featuredBrands: ['Lattafa'] });
      await setDoc(doc(db, 'settings', 'internal_config'), { secret: true });
      await setDoc(doc(db, 'sales', 'sale-seller1-paid'), {
        storeId: 'bodega',
        userId: SELLER_1_UID,
        userName: 'Vendedor 1',
        clientName: 'Cliente A',
        items: [{ productId: 'inv-1', name: 'Crema Hidratante', quantity: 1, price: 150, subtotal: 150 }],
        subtotal: 150,
        total: 150,
        discount: 0,
        globalDiscount: 0,
        paymentMethod: 'Cash',
        date: '2026-12-09T12:00:00.000Z',
        status: 'PAID',
      });
      await setDoc(doc(db, 'sales', 'sale-seller2-paid'), {
        storeId: 'bodega',
        userId: SELLER_2_UID,
        userName: 'Vendedor 2',
        clientName: 'Cliente B',
        items: [{ productId: 'inv-1', name: 'Crema Hidratante', quantity: 1, price: 150, subtotal: 150 }],
        subtotal: 150,
        total: 150,
        discount: 0,
        globalDiscount: 0,
        paymentMethod: 'QR',
        date: '2026-12-09T13:00:00.000Z',
        status: 'PAID',
      });
      await setDoc(doc(db, 'kardex_logs', 'k-1'), {
        id: 'k-1',
        productId: 'inv-1',
        quantity: -1,
        date: '2026-12-09',
        reason: 'Venta POS',
        timestamp: 1700000000000,
        type: 'SALIDA',
      });
      await setDoc(doc(db, 'products', 'prod-1'), { id: 'prod-1', name: 'Crema Hidratante' });
    });
  });

  describe('Usuario SIN login (unauthenticated)', () => {
    it('puede leer public_catalog y settings/catalog_config', async () => {
      const db = testEnv.unauthenticatedContext().firestore();
      await assertSucceeds(getDoc(doc(db, 'public_catalog', 'inv-1')));
      await assertSucceeds(getDoc(doc(db, 'settings', 'catalog_config')));
    });

    it('NO puede leer inventory, sales, users, kardex_logs ni otros settings', async () => {
      const db = testEnv.unauthenticatedContext().firestore();
      await assertFails(getDoc(doc(db, 'inventory', 'inv-1')));
      await assertFails(getDoc(doc(db, 'sales', 'sale-seller1-paid')));
      await assertFails(getDoc(doc(db, 'users', SELLER_1_UID)));
      await assertFails(getDoc(doc(db, 'kardex_logs', 'k-1')));
      await assertFails(getDoc(doc(db, 'settings', 'internal_config')));
    });

    it('NO puede escribir en ninguna colección', async () => {
      const db = testEnv.unauthenticatedContext().firestore();
      await assertFails(setDoc(doc(db, 'public_catalog', 'inv-x'), basePublicCatalogItem));
      await assertFails(updateDoc(doc(db, 'inventory', 'inv-1'), { barcode: '000' }));
      await assertFails(setDoc(doc(db, 'sales', 'sale-x'), { status: 'PAID' }));
      await assertFails(setDoc(doc(db, 'users', 'u-x'), { role: 'admin' }));
      await assertFails(setDoc(doc(db, 'settings', 'catalog_config'), { featuredBrands: [] }));
      await assertFails(setDoc(doc(db, 'kardex_logs', 'k-x'), { type: 'SALIDA' }));
    });
  });

  describe('Usuario autenticado SIN documento en users/{uid}', () => {
    it('NO puede leer inventory, sales, kardex_logs ni users ajenos; SÍ puede leer public_catalog', async () => {
      const db = testEnv.authenticatedContext(NO_ROLE_UID).firestore();
      await assertFails(getDoc(doc(db, 'inventory', 'inv-1')));
      await assertFails(getDoc(doc(db, 'sales', 'sale-seller1-paid')));
      await assertFails(getDoc(doc(db, 'kardex_logs', 'k-1')));
      await assertFails(getDoc(doc(db, 'users', SELLER_1_UID)));
      await assertSucceeds(getDoc(doc(db, 'public_catalog', 'inv-1')));
    });

    it('no tiene rol y no puede escribir en inventory, sales, kardex_logs ni public_catalog', async () => {
      const db = testEnv.authenticatedContext(NO_ROLE_UID).firestore();
      await assertFails(updateDoc(doc(db, 'inventory', 'inv-1'), { barcode: '555' }));
      await assertFails(
        setDoc(doc(db, 'sales', 'sale-norole'), {
          userId: NO_ROLE_UID,
          status: 'PAID',
          globalDiscount: 0,
        })
      );
      await assertFails(setDoc(doc(db, 'kardex_logs', 'k-norole'), { type: 'SALIDA' }));
      await assertFails(deleteDoc(doc(db, 'public_catalog', 'inv-1')));
    });
  });

  describe('Usuario autenticado con role inválido (distinto de admin / user)', () => {
    it('role "Admin" o "vendedor" no tiene permisos en inventory, sales, kardex_logs ni escrituras', async () => {
      for (const uid of [INVALID_ROLE_ADMIN_CASE_UID, INVALID_ROLE_VENDEDOR_UID]) {
        const db = testEnv.authenticatedContext(uid).firestore();
        await assertFails(getDoc(doc(db, 'inventory', 'inv-1')));
        await assertFails(getDoc(doc(db, 'sales', 'sale-seller1-paid')));
        await assertFails(getDoc(doc(db, 'kardex_logs', 'k-1')));
        await assertFails(getDoc(doc(db, 'users', SELLER_1_UID)));
        await assertFails(updateDoc(doc(db, 'inventory', 'inv-1'), { barcode: '999' }));
        await assertFails(
          setDoc(doc(db, 'sales', `sale-${uid}`), {
            userId: uid,
            status: 'PAID',
            globalDiscount: 0,
          })
        );
        await assertSucceeds(getDoc(doc(db, 'public_catalog', 'inv-1')));
      }
    });
  });

  describe('Vendedor (role: user)', () => {
    it('puede leer su propio documento en users pero NO cambiar su role ni crear/leer otros usuarios', async () => {
      const db = testEnv.authenticatedContext(SELLER_1_UID).firestore();
      await assertSucceeds(getDoc(doc(db, 'users', SELLER_1_UID)));
      await assertFails(getDoc(doc(db, 'users', SELLER_2_UID)));
      await assertFails(updateDoc(doc(db, 'users', SELLER_1_UID), { role: 'admin' }));
      await assertFails(setDoc(doc(db, 'users', 'new-u'), { id: 'new-u', role: 'user' }));
    });

    it('NO puede leer ventas de otro vendedor ni borrar una venta PAID', async () => {
      const db = testEnv.authenticatedContext(SELLER_1_UID).firestore();
      await assertSucceeds(getDoc(doc(db, 'sales', 'sale-seller1-paid')));
      await assertFails(getDoc(doc(db, 'sales', 'sale-seller2-paid')));
      await assertFails(deleteDoc(doc(db, 'sales', 'sale-seller1-paid')));
    });

    it('HALLAZGO CLIENTE: consulta getSales(today, today) sin filtro where(userId) falla para vendedor; con where(userId) pasa', async () => {
      const db = testEnv.authenticatedContext(SELLER_1_UID).firestore();
      const qWithoutUserFilter = query(
        collection(db, 'sales'),
        where('date', '>=', '2026-12-09T00:00:00.000Z'),
        where('date', '<=', '2026-12-09T23:59:59.999Z')
      );
      await assertFails(getDocs(qWithoutUserFilter));

      const qWithUserFilter = query(
        collection(db, 'sales'),
        where('userId', '==', SELLER_1_UID),
        where('date', '>=', '2026-12-09T00:00:00.000Z'),
        where('date', '<=', '2026-12-09T23:59:59.999Z')
      );
      const snap = await assertSucceeds(getDocs(qWithUserFilter));
      expect(snap.size).toBe(1);
    });

    it('NO puede crear venta con descuento incoherente/negativo/mayor al subtotal ni con userId ajeno', async () => {
      const db = testEnv.authenticatedContext(SELLER_1_UID).firestore();
      await assertFails(
        setDoc(doc(db, 'sales', 'sale-bad-disc-neg'), {
          userId: SELLER_1_UID,
          status: 'PAID',
          subtotal: 150,
          globalDiscount: -5,
          discount: -5,
          total: 155,
        })
      );
      await assertFails(
        setDoc(doc(db, 'sales', 'sale-bad-disc-over'), {
          userId: SELLER_1_UID,
          status: 'PAID',
          subtotal: 150,
          globalDiscount: 200,
          discount: 200,
          total: 0,
        })
      );
      await assertFails(
        setDoc(doc(db, 'sales', 'sale-bad-total'), {
          userId: SELLER_1_UID,
          status: 'PAID',
          subtotal: 150,
          globalDiscount: 0,
          discount: 0,
          total: 50,
        })
      );
      await assertFails(
        setDoc(doc(db, 'sales', 'sale-foreign'), {
          userId: SELLER_2_UID,
          status: 'PAID',
          subtotal: 150,
          globalDiscount: 0,
          discount: 0,
          total: 150,
        })
      );
    });

    it('NO puede cambiar precios, costos, name, aumentar stock ni modificar openedBottleMl en inventory', async () => {
      const db = testEnv.authenticatedContext(SELLER_1_UID).firestore();
      await assertFails(updateDoc(doc(db, 'inventory', 'inv-1'), { sellingPrice: 10 }));
      await assertFails(updateDoc(doc(db, 'inventory', 'inv-1'), { priceBs: 1 }));
      await assertFails(updateDoc(doc(db, 'inventory', 'inv-1'), { name: 'Hack' }));
      await assertFails(updateDoc(doc(db, 'inventory', 'inv-1'), { units: 6 }));
      await assertFails(updateDoc(doc(db, 'inventory', 'inv-perfume'), { decants5ml: 5 }));
      await assertFails(updateDoc(doc(db, 'inventory', 'inv-perfume'), { openedBottleMl: 10 }));
      await assertFails(updateDoc(doc(db, 'inventory', 'inv-perfume'), { openedBottleMl: 0 }));
    });

    it('SÍ puede actualizar solo barcode y descontar units/decants', async () => {
      const db = testEnv.authenticatedContext(SELLER_1_UID).firestore();
      await assertSucceeds(updateDoc(doc(db, 'inventory', 'inv-1'), { barcode: '777888999' }));
      await assertSucceeds(updateDoc(doc(db, 'inventory', 'inv-1'), { units: 4 }));
      await assertSucceeds(updateDoc(doc(db, 'inventory', 'inv-perfume'), { decants5ml: 3 }));
    });

    it('SÍ puede crear venta PAID propia, crear/transicionar/cancelar PENDING_QR propia, y crear kardex_logs SALIDA', async () => {
      const db = testEnv.authenticatedContext(SELLER_1_UID).firestore();
      await assertSucceeds(
        setDoc(doc(db, 'sales', 'sale-own-paid'), {
          userId: SELLER_1_UID,
          status: 'PAID',
          subtotal: 150,
          globalDiscount: 50,
          discount: 50,
          discountPercent: 33.33,
          total: 100,
        })
      );
      await assertSucceeds(
        setDoc(doc(db, 'sales', 'sale-own-pending'), {
          userId: SELLER_1_UID,
          status: 'PENDING_QR',
          subtotal: 150,
          globalDiscount: 0,
          discount: 0,
          total: 150,
        })
      );
      await assertSucceeds(
        updateDoc(doc(db, 'sales', 'sale-own-pending'), {
          status: 'PAID',
          userId: SELLER_1_UID,
        })
      );
      await assertSucceeds(
        setDoc(doc(db, 'sales', 'sale-own-cancel'), {
          userId: SELLER_1_UID,
          status: 'PENDING_QR',
          subtotal: 150,
          globalDiscount: 0,
          discount: 0,
          total: 150,
        })
      );
      await assertSucceeds(deleteDoc(doc(db, 'sales', 'sale-own-cancel')));
      await assertSucceeds(
        setDoc(doc(db, 'kardex_logs', 'k-new'), {
          id: 'k-new',
          productId: 'inv-1',
          quantity: -1,
          type: 'SALIDA',
        })
      );
      await assertFails(
        setDoc(doc(db, 'kardex_logs', 'k-entrada'), {
          id: 'k-entrada',
          productId: 'inv-1',
          quantity: 1,
          type: 'ENTRADA',
        })
      );
      await assertFails(getDoc(doc(db, 'kardex_logs', 'k-1')));
    });

    it('HALLAZGO QR_AUTO: si webhook ya marcó status PAID, un update posterior del vendedor con set(merge) sobre la misma venta es rechazado', async () => {
      const db = testEnv.authenticatedContext(SELLER_1_UID).firestore();
      await assertFails(
        setDoc(
          doc(db, 'sales', 'sale-seller1-paid'),
          { userId: SELLER_1_UID, status: 'PAID', globalDiscount: 0, discount: 0 },
          { merge: true }
        )
      );
    });

    it('NO puede alterar sellingPrice, image, brand, category ni filtrar priceBs en public_catalog', async () => {
      const db = testEnv.authenticatedContext(SELLER_1_UID).firestore();
      await assertFails(
        setDoc(doc(db, 'public_catalog', 'inv-1'), { ...basePublicCatalogItem, sellingPrice: 1 })
      );
      await assertFails(
        setDoc(doc(db, 'public_catalog', 'inv-1'), { ...basePublicCatalogItem, priceBs: 80 })
      );
      await assertFails(
        setDoc(doc(db, 'public_catalog', 'inv-1'), { ...basePublicCatalogItem, image: 'https://evil.com/x.png' })
      );
      await assertFails(
        setDoc(doc(db, 'public_catalog', 'inv-1'), { ...basePublicCatalogItem, brand: 'MarcaFalsa' })
      );
      await assertFails(
        setDoc(doc(db, 'public_catalog', 'inv-1'), { ...basePublicCatalogItem, category: 'CategoriaFalsa' })
      );
    });

    it('Límite de accesos en transacción de vendedor: prueba empírica con 12, 19 y 20 productos sellados distintos', async () => {
      const runMultiItemSale = async (count: number) => {
        await testEnv.withSecurityRulesDisabled(async (ctx) => {
          const seedDb = ctx.firestore();
          for (let i = 1; i <= count; i++) {
            const id = `bulk-${count}-${i}`;
            await setDoc(doc(seedDb, 'inventory', id), {
              ...baseInventoryItem,
              id,
              productId: `p-${id}`,
              units: 5,
            });
            await setDoc(doc(seedDb, 'public_catalog', id), {
              ...basePublicCatalogItem,
              id,
              productId: `p-${id}`,
              units: 5,
            });
          }
        });

        const sellerDb = testEnv.authenticatedContext(SELLER_1_UID).firestore();
        await runTransaction(sellerDb, async (tx) => {
          const docs = [];
          for (let i = 1; i <= count; i++) {
            const id = `bulk-${count}-${i}`;
            const ref = doc(sellerDb, 'inventory', id);
            const snap = await tx.get(ref);
            docs.push({ id, ref, data: snap.data()! });
          }

          for (const d of docs) {
            const newUnits = d.data.units - 1;
            tx.update(d.ref, { units: newUnits });
            tx.set(doc(sellerDb, 'kardex_logs', `k-${d.id}`), {
              id: `k-${d.id}`,
              productId: d.id,
              quantity: -1,
              date: '2026-12-09',
              reason: 'Venta POS',
              timestamp: Date.now(),
              type: 'SALIDA',
            });
            tx.set(doc(sellerDb, 'public_catalog', d.id), {
              ...basePublicCatalogItem,
              id: d.id,
              productId: d.data.productId,
              units: newUnits,
            });
          }

          tx.set(doc(sellerDb, 'sales', `sale-bulk-${count}`), {
            storeId: 'bodega',
            userId: SELLER_1_UID,
            userName: 'Vendedor 1',
            clientName: 'Cliente Bulk',
            items: docs.map((d) => ({
              productId: d.id,
              name: d.data.name,
              quantity: 1,
              price: d.data.sellingPrice,
              subtotal: d.data.sellingPrice,
            })),
            subtotal: count * 150,
            total: count * 150,
            discount: 0,
            globalDiscount: 0,
            paymentMethod: 'Cash',
            date: new Date().toISOString(),
            status: 'PAID',
          });
        });
      };

      // 12 items: PASSES
      await assertSucceeds(runMultiItemSale(12));
      // 19 items: PASSES
      await assertSucceeds(runMultiItemSale(19));
      // 20 items: PASSES in Emulator (getAfter on docs modified in the same transaction does not trigger 20-call rejection in Emulator; production limit remains documented at 20 lookups/tx)
      await assertSucceeds(runMultiItemSale(20));
    });

    it('Flujo completo processPOSSale (transacción vendedor con inventory + kardex_logs + public_catalog + sales) PASA (stock > 0 y stock == 0)', async () => {
      const db = testEnv.authenticatedContext(SELLER_1_UID).firestore();

      // 1) Sale leaving units > 0 (5 -> 3)
      await assertSucceeds(
        runTransaction(db, async (tx) => {
          const invRef = doc(db, 'inventory', 'inv-1');
          const invSnap = await tx.get(invRef);
          const inv = invSnap.data()!;
          const newUnits = inv.units - 2;

          tx.update(invRef, { units: newUnits });
          tx.set(doc(db, 'kardex_logs', 'k-tx-1'), {
            id: 'k-tx-1',
            productId: 'inv-1',
            quantity: -2,
            date: '2026-12-09',
            reason: 'Venta POS',
            timestamp: Date.now(),
            type: 'SALIDA',
          });
          tx.set(doc(db, 'public_catalog', 'inv-1'), {
            ...basePublicCatalogItem,
            units: newUnits,
          });
          tx.set(doc(db, 'sales', 'sale-tx-1'), {
            storeId: 'bodega',
            userId: SELLER_1_UID,
            userName: 'Vendedor 1',
            clientName: 'Cliente Ocasional',
            items: [{ productId: 'inv-1', name: 'Crema Hidratante', quantity: 2, price: 150, subtotal: 300 }],
            subtotal: 300,
            total: 290,
            discount: 10,
            globalDiscount: 10,
            paymentMethod: 'Cash',
            date: new Date().toISOString(),
            status: 'PAID',
          });
        })
      );

      // 2) Sale depleting stock (3 -> 0) deleting public_catalog
      await assertSucceeds(
        runTransaction(db, async (tx) => {
          const invRef = doc(db, 'inventory', 'inv-1');
          const invSnap = await tx.get(invRef);
          const inv = invSnap.data()!;
          const newUnits = inv.units - 3;

          tx.update(invRef, { units: newUnits });
          tx.set(doc(db, 'kardex_logs', 'k-tx-2'), {
            id: 'k-tx-2',
            productId: 'inv-1',
            quantity: -3,
            date: '2026-12-09',
            reason: 'Venta POS',
            timestamp: Date.now(),
            type: 'SALIDA',
          });
          tx.delete(doc(db, 'public_catalog', 'inv-1'));
          tx.set(doc(db, 'sales', 'sale-tx-2'), {
            storeId: 'bodega',
            userId: SELLER_1_UID,
            userName: 'Vendedor 1',
            clientName: 'Cliente Ocasional',
            items: [{ productId: 'inv-1', name: 'Crema Hidratante', quantity: 3, price: 150, subtotal: 450 }],
            subtotal: 450,
            total: 450,
            discount: 0,
            globalDiscount: 0,
            paymentMethod: 'QR',
            date: new Date().toISOString(),
            status: 'PAID',
          });
        })
      );
    });
  });

  describe('Admin (role: admin)', () => {
    it('puede editar productos, leer ventas de todos, y NO puede cambiar su propio role', async () => {
      const db = testEnv.authenticatedContext(ADMIN_UID).firestore();
      await assertSucceeds(updateDoc(doc(db, 'inventory', 'inv-1'), { sellingPrice: 180, units: 10 }));
      await assertSucceeds(getDoc(doc(db, 'sales', 'sale-seller1-paid')));
      await assertSucceeds(getDoc(doc(db, 'sales', 'sale-seller2-paid')));
      await assertSucceeds(getDoc(doc(db, 'products', 'prod-1')));
      await assertSucceeds(updateDoc(doc(db, 'users', SELLER_1_UID), { role: 'admin' }));
      await assertFails(updateDoc(doc(db, 'users', ADMIN_UID), { role: 'user' }));
    });

    it('Flujo completo cancelSale (transacción admin con inventory + kardex_logs + public_catalog + delete sale) PASA', async () => {
      const db = testEnv.authenticatedContext(ADMIN_UID).firestore();
      await assertSucceeds(
        runTransaction(db, async (tx) => {
          const invRef = doc(db, 'inventory', 'inv-1');
          const invSnap = await tx.get(invRef);
          const inv = invSnap.data()!;
          const newUnits = inv.units + 1;

          tx.update(invRef, { units: newUnits });
          tx.set(doc(db, 'kardex_logs', 'k-cancel-1'), {
            productId: 'inv-1',
            quantity: 1,
            date: '2026-12-09',
            reason: 'Anulación de Venta',
            timestamp: Date.now(),
            type: 'ENTRADA',
          });
          tx.set(doc(db, 'public_catalog', 'inv-1'), {
            ...basePublicCatalogItem,
            units: newUnits,
          });
          tx.delete(doc(db, 'sales', 'sale-seller1-paid'));
        })
      );
    });
  });
});
