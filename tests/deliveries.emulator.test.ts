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
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { InventoryItem } from '../types';

const hasEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const PROJECT_ID = 'demo-pieldivina-deliveries';
const ADMIN_UID = 'admin-deliv-1';
const SELLER_UID = 'seller-deliv-1';
const ADMIN_USER = { id: ADMIN_UID, name: 'Admin Test' };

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
  units: 0,
  name: 'Serum Vitamina C',
  brand: 'La Roche-Posay',
  category: 'Suero',
  categoryType: 'Skincare',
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
  capacity: '100ml',
  categoryType: 'Perfumes',
  image: 'https://example.com/khamrah.webp',
  priceBs: 150,
  wholesalePrice: 180,
  sellingPrice: 320,
  hasDecants: true,
  decant5mlEnabled: true,
  decant10mlEnabled: false,
  decant30mlEnabled: false,
  decants5ml: 2,
  decant5mlPrice: 40,
  decants10ml: 0,
  decants30ml: 0,
};

describe.runIf(hasEmulator)('Módulo Entregas — Pruebas reales en Firestore Emulator', () => {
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
        name: 'Admin Test',
        email: 'admin@pieldivina.com',
        role: 'admin',
      });
      await setDoc(doc(seedDb, 'users', SELLER_UID), {
        id: SELLER_UID,
        name: 'Vendedor Test',
        email: 'vendedor@pieldivina.com',
        role: 'user',
      });
      await setDoc(doc(seedDb, 'inventory', seedSkincare.id), seedSkincare);
      await setDoc(doc(seedDb, 'inventory', seedPerfume.id), seedPerfume);
    });
  });

  it('1. Entrega mixta (sellado + decant + skincare) actualiza stock, public_catalog, kardex_logs y deliveries', async () => {
    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { createDelivery, getDeliveries } = await import('../services/db');

    const delivery = await createDelivery(
      [
        { productId: seedPerfume.id, name: seedPerfume.name, categoryType: 'Perfumes', variationType: 'sealed', quantity: 2 },
        { productId: seedPerfume.id, name: seedPerfume.name, categoryType: 'Perfumes', variationType: '5ml', quantity: 4 },
        { productId: seedSkincare.id, name: seedSkincare.name, categoryType: 'Skincare', variationType: 'sealed', quantity: 3 },
      ],
      'Reposición semanal',
      '2026-12-18T10:00:00.000Z',
      ADMIN_USER
    );

    expect(delivery.status).toBe('ACTIVE');
    expect(delivery.note).toBe('Reposición semanal');
    expect(delivery.items).toHaveLength(3);

    const perfSnap = await getDoc(doc(activeDb, 'inventory', seedPerfume.id));
    expect(perfSnap.data()?.units).toBe(3);
    expect(perfSnap.data()?.decants5ml).toBe(6);

    const skinSnap = await getDoc(doc(activeDb, 'inventory', seedSkincare.id));
    expect(skinSnap.data()?.units).toBe(3);

    // public_catalog synced without private cost fields or internal decant fields
    const pubPerf = await getDoc(doc(activeDb, 'public_catalog', seedPerfume.id));
    expect(pubPerf.exists()).toBe(true);
    expect(pubPerf.data()?.units).toBe(3);
    expect(pubPerf.data()?.hasDecants).toBeUndefined();
    expect(pubPerf.data()?.decants5ml).toBeUndefined();
    expect(pubPerf.data()?.priceBs).toBeUndefined();
    expect(pubPerf.data()?.wholesalePrice).toBeUndefined();

    const pubSkin = await getDoc(doc(activeDb, 'public_catalog', seedSkincare.id));
    expect(pubSkin.exists()).toBe(true);
    expect(pubSkin.data()?.units).toBe(3);

    // kardex_logs
    const kardexSnap = await getDocs(
      query(collection(activeDb, 'kardex_logs'), where('deliveryId', '==', delivery.id))
    );
    expect(kardexSnap.size).toBe(3);
    kardexSnap.docs.forEach((d) => {
      const data = d.data();
      expect(data.type).toBe('ENTRADA');
      expect(data.reason).toContain(`Entrega ${delivery.id}`);
      expect(data.quantity).toBeGreaterThan(0);
    });

    // getDeliveries returns newest first
    const list = await getDeliveries(10);
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(delivery.id);
  });

  it('2. Ítem repetido (mismo productId + variationType) se acumula correctamente', async () => {
    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { createDelivery } = await import('../services/db');

    const delivery = await createDelivery(
      [
        { productId: seedSkincare.id, name: seedSkincare.name, categoryType: 'Skincare', variationType: 'sealed', quantity: 2 },
        { productId: seedSkincare.id, name: seedSkincare.name, categoryType: 'Skincare', variationType: 'sealed', quantity: 5 },
      ],
      undefined,
      undefined,
      ADMIN_USER
    );

    expect(delivery.items).toHaveLength(1);
    expect(delivery.items[0].quantity).toBe(7);

    const skinSnap = await getDoc(doc(activeDb, 'inventory', seedSkincare.id));
    expect(skinSnap.data()?.units).toBe(7);
  });

  it('3. Rechaza decant en perfume sin ese tamaño habilitado y decant en no-perfume', async () => {
    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { createDelivery } = await import('../services/db');

    await expect(
      createDelivery(
        [{ productId: seedPerfume.id, name: seedPerfume.name, categoryType: 'Perfumes', variationType: '10ml', quantity: 1 }],
        '',
        undefined,
        ADMIN_USER
      )
    ).rejects.toThrow(/no tiene habilitado el decant de 10ml/i);

    await expect(
      createDelivery(
        [{ productId: seedSkincare.id, name: seedSkincare.name, categoryType: 'Skincare', variationType: '5ml', quantity: 1 }],
        '',
        undefined,
        ADMIN_USER
      )
    ).rejects.toThrow(/Solo se aceptan decants en perfumes/i);

    const perfSnap = await getDoc(doc(activeDb, 'inventory', seedPerfume.id));
    expect(perfSnap.data()?.decants10ml).toBe(0);
    const deliveriesSnap = await getDocs(collection(activeDb, 'deliveries'));
    expect(deliveriesSnap.size).toBe(0);
  });

  it('4. Anulación correcta revierte stock, sincroniza public_catalog, escribe SALIDA y marca VOIDED sin borrar', async () => {
    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { createDelivery, voidDelivery } = await import('../services/db');

    const created = await createDelivery(
      [
        { productId: seedSkincare.id, name: seedSkincare.name, categoryType: 'Skincare', variationType: 'sealed', quantity: 4 },
        { productId: seedPerfume.id, name: seedPerfume.name, categoryType: 'Perfumes', variationType: '5ml', quantity: 3 },
      ],
      'Prueba',
      undefined,
      ADMIN_USER
    );

    await expect(voidDelivery(created.id, 'abc', ADMIN_USER)).rejects.toThrow(/mínimo 5/i);

    const voided = await voidDelivery(created.id, 'Error de registro duplicado', ADMIN_USER);
    expect(voided.status).toBe('VOIDED');
    expect(voided.voidReason).toBe('Error de registro duplicado');
    expect(voided.voidedBy).toBe('Admin Test');
    expect(voided.voidedAt).toBeTruthy();

    const skinSnap = await getDoc(doc(activeDb, 'inventory', seedSkincare.id));
    expect(skinSnap.data()?.units).toBe(0);

    const pubSkin = await getDoc(doc(activeDb, 'public_catalog', seedSkincare.id));
    expect(pubSkin.exists()).toBe(false);

    const perfSnap = await getDoc(doc(activeDb, 'inventory', seedPerfume.id));
    expect(perfSnap.data()?.decants5ml).toBe(2);

    const deliverySnap = await getDoc(doc(activeDb, 'deliveries', created.id));
    expect(deliverySnap.exists()).toBe(true);
    expect(deliverySnap.data()?.status).toBe('VOIDED');

    const salidaSnap = await getDocs(
      query(
        collection(activeDb, 'kardex_logs'),
        where('deliveryId', '==', created.id),
        where('type', '==', 'SALIDA')
      )
    );
    expect(salidaSnap.size).toBe(2);
    salidaSnap.docs.forEach((d) => {
      expect(d.data().reason).toContain(`Anulación entrega ${created.id}: Error de registro duplicado`);
      expect(d.data().quantity).toBeLessThan(0);
    });
  });

  it('5. Anulación bloqueada por stock ya vendido aborta atómicamente e indica el producto', async () => {
    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { createDelivery, voidDelivery } = await import('../services/db');

    const created = await createDelivery(
      [
        { productId: seedPerfume.id, name: seedPerfume.name, categoryType: 'Perfumes', variationType: 'sealed', quantity: 2 },
        { productId: seedSkincare.id, name: seedSkincare.name, categoryType: 'Skincare', variationType: 'sealed', quantity: 5 },
      ],
      '',
      undefined,
      ADMIN_USER
    );

    // Simulate 2 units of skincare sold (5 -> 3)
    await updateDoc(doc(activeDb, 'inventory', seedSkincare.id), { units: 3 });

    await expect(
      voidDelivery(created.id, 'Intento de anular tras venta', ADMIN_USER)
    ).rejects.toThrow(/Serum Vitamina C/);

    // Perfume stock must remain untouched (1 + 2 = 3)
    const perfSnap = await getDoc(doc(activeDb, 'inventory', seedPerfume.id));
    expect(perfSnap.data()?.units).toBe(3);

    // Delivery stays ACTIVE
    const deliverySnap = await getDoc(doc(activeDb, 'deliveries', created.id));
    expect(deliverySnap.data()?.status).toBe('ACTIVE');
  });

  it('6. Doble anulación es rechazada', async () => {
    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { createDelivery, voidDelivery } = await import('../services/db');

    const created = await createDelivery(
      [{ productId: seedSkincare.id, name: seedSkincare.name, categoryType: 'Skincare', variationType: 'sealed', quantity: 2 }],
      '',
      undefined,
      ADMIN_USER
    );

    await voidDelivery(created.id, 'Primera anulación válida', ADMIN_USER);
    await expect(
      voidDelivery(created.id, 'Segunda anulación inválida', ADMIN_USER)
    ).rejects.toThrow(/ya fue anulada/i);
  });

  it('7. Vendedor no puede leer ni escribir deliveries', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'deliveries', 'deliv-seed'), {
        id: 'deliv-seed',
        date: '2026-12-18T00:00:00.000Z',
        timestamp: Date.now(),
        userId: ADMIN_UID,
        userName: 'Admin Test',
        status: 'ACTIVE',
        items: [],
      });
    });

    const sellerDb = testEnv.authenticatedContext(SELLER_UID).firestore();
    await assertFails(getDoc(doc(sellerDb, 'deliveries', 'deliv-seed')));
    await assertFails(getDocs(collection(sellerDb, 'deliveries')));
    await assertFails(
      setDoc(doc(sellerDb, 'deliveries', 'deliv-new'), {
        id: 'deliv-new',
        date: new Date().toISOString(),
        timestamp: Date.now(),
        userId: SELLER_UID,
        userName: 'Vendedor Test',
        status: 'ACTIVE',
        items: [],
      })
    );
    await assertFails(updateDoc(doc(sellerDb, 'deliveries', 'deliv-seed'), { status: 'VOIDED' }));
    await assertFails(deleteDoc(doc(sellerDb, 'deliveries', 'deliv-seed')));
  });
});
