// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, beforeAll, afterAll, beforeEach, expect, vi } from 'vitest';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import type { InventoryItem } from '../types';
import { classifyMovement, formatMovementQuantity } from '../utils/movements';

const hasEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const PROJECT_ID = 'demo-pieldivina-movements';
const ADMIN_UID = 'admin-mov-1';
const SELLER_UID = 'seller-mov-1';
const ADMIN_USER = { id: ADMIN_UID, name: 'Admin Mov' };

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
  id: 'inv-perf-mov',
  productId: 'prod-perf-mov',
  storeId: 'bodega',
  units: 5,
  name: 'Khamrah',
  brand: 'Lattafa',
  category: 'EDP',
  capacity: '100ml',
  categoryType: 'Perfumes',
  image: 'https://example.com/khamrah.webp',
  priceBs: 150,
  wholesalePrice: 180,
  sellingPrice: 320,
  hasDecants: true,
  decant5mlEnabled: true,
  decants5ml: 4,
  decant5mlPrice: 40,
};

describe.runIf(hasEmulator)('M1 Movimientos — Pruebas en Firestore Emulator', () => {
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
        name: 'Admin Mov',
        email: 'admin@pieldivina.com',
        role: 'admin',
      });
      await setDoc(doc(seedDb, 'users', SELLER_UID), {
        id: SELLER_UID,
        name: 'Vendedor Mov',
        email: 'vendedor@pieldivina.com',
        role: 'user',
      });
      await setDoc(doc(seedDb, 'inventory', seedPerfume.id), seedPerfume);
    });
  });

  it('1. Ajuste nuevo guarda source ADMIN_ADJUST, variationType, usuario, productName y previousValue/newValue', async () => {
    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { adjustProductStock, createDelivery, voidDelivery } = await import('../services/db');

    await adjustProductStock(seedPerfume.id, -2, '2026-12-18', 'Frasco dañado', '5ml', ADMIN_USER);

    const invSnap = await getDoc(doc(activeDb, 'inventory', seedPerfume.id));
    expect(invSnap.data()?.decants5ml).toBe(2);

    const logsSnap = await getDocs(
      query(collection(activeDb, 'kardex_logs'), where('source', '==', 'ADMIN_ADJUST'))
    );
    expect(logsSnap.size).toBe(1);
    const log = logsSnap.docs[0].data();
    expect(log).toMatchObject({
      productId: seedPerfume.id,
      productName: 'Khamrah',
      source: 'ADMIN_ADJUST',
      variationType: '5ml',
      userId: ADMIN_UID,
      userName: 'Admin Mov',
      previousValue: 4,
      newValue: 2,
      quantity: -2,
      type: 'SALIDA',
      reason: 'Frasco dañado (Decant 5ml)',
    });

    // También verifica createDelivery y voidDelivery con source DELIVERY y productName
    const deliv = await createDelivery(
      [{ productId: seedPerfume.id, name: 'Khamrah', categoryType: 'Perfumes', variationType: 'sealed', quantity: 2 }],
      'Reposición',
      undefined,
      ADMIN_USER
    );
    await voidDelivery(deliv.id, 'Anulación de prueba', ADMIN_USER);

    const delivLogs = await getDocs(
      query(collection(activeDb, 'kardex_logs'), where('deliveryId', '==', deliv.id))
    );
    expect(delivLogs.size).toBe(2);
    delivLogs.docs.forEach((d) => {
      expect(d.data().source).toBe('DELIVERY');
      expect(d.data().productName).toBe('Khamrah');
    });
  });

  it('2. Registro histórico sin campos nuevos se lee y clasifica correctamente', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'kardex_logs', 'legacy-1'), {
        productId: seedPerfume.id,
        quantity: 0,
        date: '2026-12-10',
        reason: 'Anulación de Venta (Decant 5ml)',
        timestamp: 1700000001000,
        type: 'ENTRADA',
      });
    });

    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { getKardexLogs } = await import('../services/db');
    const res = await getKardexLogs(null, 50);
    expect(res.items).toHaveLength(1);
    expect(classifyMovement(res.items[0])).toBe('SALE_CANCEL');
    expect(formatMovementQuantity(res.items[0])).toBe('No disponible');
  });

  it('3. Vendedor NO tiene permiso de lectura sobre kardex_logs', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'kardex_logs', 'k-seed'), {
        productId: seedPerfume.id,
        quantity: 1,
        date: '2026-12-18',
        reason: 'Ajuste manual',
        timestamp: Date.now(),
        type: 'ENTRADA',
      });
    });

    const sellerDb = testEnv.authenticatedContext(SELLER_UID).firestore();
    await assertFails(getDoc(doc(sellerDb, 'kardex_logs', 'k-seed')));
    await assertFails(getDocs(collection(sellerDb, 'kardex_logs')));
  });

  it('4. Vendedor NO puede falsificar source ADMIN_ADJUST/DELIVERY ni deliveryId, pero sí crear SALIDA POS', async () => {
    const sellerDb = testEnv.authenticatedContext(SELLER_UID).firestore();

    await assertFails(
      setDoc(doc(sellerDb, 'kardex_logs', 'k-forge-adj'), {
        productId: seedPerfume.id,
        quantity: -1,
        date: '2026-12-18',
        reason: 'Fake',
        timestamp: Date.now(),
        type: 'SALIDA',
        source: 'ADMIN_ADJUST',
      })
    );

    await assertFails(
      setDoc(doc(sellerDb, 'kardex_logs', 'k-forge-deliv'), {
        productId: seedPerfume.id,
        quantity: -1,
        date: '2026-12-18',
        reason: 'Fake',
        timestamp: Date.now(),
        type: 'SALIDA',
        source: 'DELIVERY',
      })
    );

    await assertFails(
      setDoc(doc(sellerDb, 'kardex_logs', 'k-forge-deliv-id'), {
        productId: seedPerfume.id,
        quantity: -1,
        date: '2026-12-18',
        reason: 'Fake',
        timestamp: Date.now(),
        type: 'SALIDA',
        deliveryId: 'd-fake',
      })
    );

    await assertSucceeds(
      setDoc(doc(sellerDb, 'kardex_logs', 'k-pos-ok'), {
        id: 'k-pos-ok',
        productId: seedPerfume.id,
        quantity: -1,
        date: '2026-12-18',
        reason: 'Venta POS',
        timestamp: Date.now(),
        type: 'SALIDA',
      })
    );
  });
});
