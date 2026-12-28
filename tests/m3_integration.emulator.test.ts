// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, beforeAll, afterAll, beforeEach, expect, vi } from 'vitest';
import {
  initializeTestEnvironment,
  assertFails,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
} from 'firebase/firestore';
import type { InventoryItem, KardexLog, Sale } from '../types';
import { buildInventoryLookup, filterMovements } from '../utils/movements';
import { getAvailableDecants, isVisibleInPublicCatalog } from '../utils/decants';
import { resolveSaleDiscountInfo } from '../utils/discounts';

const hasEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const PROJECT_ID = 'demo-pieldivina-m1m2m3';
const ADMIN_UID = 'admin-int-1';
const SELLER_UID = 'seller-int-1';
const ADMIN_USER = { id: ADMIN_UID, name: 'Admin Int' };

let activeDb: any = null;

vi.mock('../services/firebase', () => ({
  get db() {
    return activeDb;
  },
  auth: {},
  storage: {},
  secondaryAuth: {},
}));

const seedPerfume: InventoryItem = {
  id: 'inv-perf-int',
  productId: 'prod-perf-int',
  storeId: 'bodega',
  units: 1,
  name: 'Khamrah',
  brand: 'Lattafa',
  category: 'EDP',
  capacity: '100ml',
  categoryType: 'Perfumes',
  image: 'https://example.com/khamrah.webp',
  priceBs: 200,
  wholesalePrice: 250,
  sellingPrice: 500,
  hasDecants: true,
  decant5mlEnabled: true,
  decant10mlEnabled: true,
  decant30mlEnabled: false,
  decants5ml: 5,
  decant5mlPrice: 50,
  decants10ml: 3,
  decant10mlPrice: 100,
  decants30ml: 0,
};

const seedSkincare: InventoryItem = {
  id: 'inv-skin-int',
  productId: 'prod-skin-int',
  storeId: 'bodega',
  units: 4,
  name: 'Serum C',
  brand: 'CeraVe',
  categoryType: 'Skincare',
  image: 'https://example.com/serum.webp',
  priceBs: 100,
  wholesalePrice: 120,
  sellingPrice: 250,
};

describe.runIf(hasEmulator)('Integración M1 + M2 + M3 — Firestore Emulator', () => {
  let testEnv: RulesTestEnvironment;

  beforeAll(async () => {
    const [host, portStr] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8088').split(':');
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
      const seedDb = ctx.firestore();
      await setDoc(doc(seedDb, 'users', ADMIN_UID), {
        id: ADMIN_UID,
        name: 'Admin Int',
        email: 'admin@pieldivina.com',
        role: 'admin',
      });
      await setDoc(doc(seedDb, 'users', SELLER_UID), {
        id: SELLER_UID,
        name: 'Vendedor Int',
        email: 'vendedor@pieldivina.com',
        role: 'user',
      });
      await setDoc(doc(seedDb, 'inventory', seedPerfume.id), seedPerfume);
      await setDoc(doc(seedDb, 'inventory', seedSkincare.id), seedSkincare);
    });
  });

  it('1. Flujo integrado: venta POS con descuento libre > Bs 20 (M3) + catálogo disponible por decants (M2) + exclusión en Movimientos (M1)', async () => {
    activeDb = testEnv.authenticatedContext(SELLER_UID).firestore();
    const { processPOSSale } = await import('../services/db');

    // Venta mixta: 1 perfume sellado (500) + 2 decants 5ml (100) + 2 skincare (500)? -> 500 + 200 + 300 = 1000
    // Usemos: 1 perfume sellado (500) + 2 decants 10ml (200) + 6 decants 5ml? No, decants5ml=5:
    // 1 perfume sellado (500) + 2 decants 5ml (100) + 1 decant 10ml (100) + 1 skincare (250) -> 950; o 2 skincare (500) + 1 perfume sellado (500) = 1000!
    // Añadamos también 1 decant 5ml: subtotal = 500 + 50 + 500? No: 1 perfume sellado (500) + 5 decants 5ml (250) + 1 skincare (250) = 1000!
    // Queda units=0, decants5ml=0, decants10ml=3 (sigue visible en catálogo con solo 10ml disponible!).
    await processPOSSale(
      'Cliente Promo',
      [
        { productId: seedPerfume.id, name: `${seedPerfume.name} (Sellado)`, quantity: 1, price: 500, subtotal: 500, variationType: 'sealed' },
        { productId: seedPerfume.id, name: `${seedPerfume.name} (Decant 5ml)`, quantity: 5, price: 50, subtotal: 250, variationType: '5ml' },
        { productId: seedSkincare.id, name: seedSkincare.name, quantity: 1, price: 250, subtotal: 250, variationType: 'sealed' },
      ],
      1000,
      850,
      150,
      'Cash',
      SELLER_UID,
      'Vendedor Int',
      undefined,
      undefined,
      undefined,
      undefined,
      'Promoción de decants'
    );

    // Verificar M3: venta guardada con subtotal, descuento, porcentaje, total, motivo y vendedor
    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const salesSnap = await getDocs(collection(activeDb, 'sales'));
    expect(salesSnap.size).toBe(1);
    const sale = salesSnap.docs[0].data() as Sale;
    expect(sale.subtotal).toBe(1000);
    expect(sale.globalDiscount).toBe(150);
    expect(sale.discount).toBe(150);
    expect(sale.discountPercent).toBe(15);
    expect(sale.total).toBe(850);
    expect(sale.discountReason).toBe('Promoción de decants');
    expect(sale.userId).toBe(SELLER_UID);
    expect(sale.userName).toBe('Vendedor Int');

    const reportInfo = resolveSaleDiscountInfo(sale);
    expect(reportInfo).toEqual({
      subtotal: 1000,
      discount: 150,
      discountPercent: 15,
      total: 850,
      reason: 'Promoción de decants',
    });

    // Verificar M2: perfume agotado en sellado (units=0) se oculta de public_catalog aunque conserve decants internos en inventory
    const pubPerfSnap = await getDoc(doc(activeDb, 'public_catalog', seedPerfume.id));
    expect(pubPerfSnap.exists()).toBe(false);
    const invPerf = (await getDoc(doc(activeDb, 'inventory', seedPerfume.id))).data() as InventoryItem;
    expect(invPerf.units).toBe(0);
    expect(invPerf.decants5ml).toBe(0);
    expect(invPerf.decants10ml).toBe(3);
    expect(isVisibleInPublicCatalog(invPerf)).toBe(false);
    expect(getAvailableDecants(invPerf).map((d) => d.size)).toEqual(['10ml']);

    // Verificar M1: ajuste admin y entrega aparecen en Movimientos, ventas POS quedan excluidas
    const { adjustProductStock, createDelivery, getKardexLogs } = await import('../services/db');
    await adjustProductStock(seedSkincare.id, -1, '2026-12-18', 'Frasco dañado', 'sealed', ADMIN_USER);
    await createDelivery(
      [{ productId: seedSkincare.id, name: seedSkincare.name, categoryType: 'Skincare', variationType: 'sealed', quantity: 2 }],
      'Reposición',
      undefined,
      ADMIN_USER
    );

    const kardexRes = await getKardexLogs(null, 50);
    const lookup = buildInventoryLookup([seedPerfume, seedSkincare]);
    const nonPos = filterMovements(
      kardexRes.items as KardexLog[],
      { includeSaleCancels: false, direction: 'ALL', searchTerm: '' },
      lookup
    );
    expect(nonPos.length).toBe(2);
    expect(nonPos.every((l) => l.source === 'ADMIN_ADJUST' || l.source === 'DELIVERY')).toBe(true);

    // Verificar M2: al agotarse stock por ajuste desaparece automáticamente y al reingresar reaparece
    await adjustProductStock(seedSkincare.id, -4, '2026-12-18', 'Ajuste total a cero', 'sealed', ADMIN_USER);
    expect((await getDoc(doc(activeDb, 'public_catalog', seedSkincare.id))).exists()).toBe(false);
    await adjustProductStock(seedSkincare.id, 2, '2026-12-18', 'Reingreso automático', 'sealed', ADMIN_USER);
    expect((await getDoc(doc(activeDb, 'public_catalog', seedSkincare.id))).exists()).toBe(true);
  });

  it('2. Flujo PENDING_QR -> PAID con descuento > Bs 20 guarda totales coherentes', async () => {
    activeDb = testEnv.authenticatedContext(SELLER_UID).firestore();
    const { createPendingQRSale, processPOSSale } = await import('../services/db');

    const items = [
      { productId: seedSkincare.id, name: seedSkincare.name, quantity: 2, price: 250, subtotal: 500, variationType: 'sealed' as const },
    ];
    const saleId = await createPendingQRSale('Cliente QR', items, 500, 400, 100, SELLER_UID, 'Vendedor Int', 'Promo QR');
    await processPOSSale('Cliente QR', items, 500, 400, 100, 'QR_AUTO', SELLER_UID, 'Vendedor Int', undefined, undefined, saleId, true, 'Promo QR');

    const saleSnap = await getDoc(doc(activeDb, 'sales', saleId));
    expect(saleSnap.data()?.status).toBe('PAID');
    expect(saleSnap.data()?.discount).toBe(100);
    expect(saleSnap.data()?.discountPercent).toBe(20);
    expect(saleSnap.data()?.total).toBe(400);
  });

  it('3. Reglas bloquean manipulación directa del total o descuentos inconsistentes vía SDK', async () => {
    const sellerDb = testEnv.authenticatedContext(SELLER_UID).firestore();

    // Total manipulado (subtotal 1000, discount 0, total 100)
    await assertFails(
      setDoc(doc(sellerDb, 'sales', 'hack-total'), {
        userId: SELLER_UID,
        status: 'PAID',
        subtotal: 1000,
        discount: 0,
        globalDiscount: 0,
        total: 100,
      })
    );

    // discount != globalDiscount
    await assertFails(
      setDoc(doc(sellerDb, 'sales', 'hack-mismatch'), {
        userId: SELLER_UID,
        status: 'PAID',
        subtotal: 1000,
        discount: 0,
        globalDiscount: 150,
        total: 850,
      })
    );

    // Descuento > subtotal
    await assertFails(
      setDoc(doc(sellerDb, 'sales', 'hack-over'), {
        userId: SELLER_UID,
        status: 'PAID',
        subtotal: 500,
        discount: 600,
        globalDiscount: 600,
        total: 0,
      })
    );

    // discountPercent falsificado (100/1000 = 10%, no 90%)
    await assertFails(
      setDoc(doc(sellerDb, 'sales', 'hack-percent'), {
        userId: SELLER_UID,
        status: 'PAID',
        subtotal: 1000,
        discount: 100,
        globalDiscount: 100,
        discountPercent: 90,
        total: 900,
      })
    );

    // Alterar monto en transición PENDING_QR -> PAID
    await setDoc(doc(sellerDb, 'sales', 'qr-pending-lock'), {
      userId: SELLER_UID,
      status: 'PENDING_QR',
      subtotal: 500,
      discount: 0,
      globalDiscount: 0,
      discountPercent: 0,
      total: 500,
    });
    await assertFails(
      setDoc(
        doc(sellerDb, 'sales', 'qr-pending-lock'),
        {
          userId: SELLER_UID,
          status: 'PAID',
          subtotal: 500,
          discount: 400,
          globalDiscount: 400,
          discountPercent: 80,
          total: 100,
        },
        { merge: true }
      )
    );
  });
});
