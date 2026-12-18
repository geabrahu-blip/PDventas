// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, beforeAll, afterAll, beforeEach, expect, vi } from 'vitest';
import {
  initializeTestEnvironment,
  assertFails,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, setDoc } from 'firebase/firestore';
import type { InventoryItem } from '../types';

const hasEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const PROJECT_ID = 'demo-pieldivina-catalog';
const ADMIN_UID = 'admin-cat-1';
const SELLER_UID = 'seller-cat-1';
const ADMIN_USER = { id: ADMIN_UID, name: 'Admin Cat' };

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
  id: 'inv-skin-cat',
  productId: 'prod-skin-cat',
  storeId: 'bodega',
  units: 1,
  name: 'Serum C',
  brand: 'CeraVe',
  categoryType: 'Skincare',
  image: 'https://example.com/serum.webp',
  priceBs: 80,
  wholesalePrice: 100,
  sellingPrice: 150,
};

const seedPerfume: InventoryItem = {
  id: 'inv-perf-cat',
  productId: 'prod-perf-cat',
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
  decant10mlEnabled: true,
  decant30mlEnabled: false,
  decants5ml: 2,
  decant5mlPrice: 40,
  decants10ml: 1,
  decant10mlPrice: 75,
  decants30ml: 0,
};

describe.runIf(hasEmulator)('M2 Disponibilidad real del catálogo — Firestore Emulator', () => {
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
        name: 'Admin Cat',
        email: 'admin@pieldivina.com',
        role: 'admin',
      });
      await setDoc(doc(seedDb, 'users', SELLER_UID), {
        id: SELLER_UID,
        name: 'Vendedor Cat',
        email: 'vendedor@pieldivina.com',
        role: 'user',
      });
      await setDoc(doc(seedDb, 'inventory', seedSkincare.id), seedSkincare);
      await setDoc(doc(seedDb, 'inventory', seedPerfume.id), seedPerfume);
      await setDoc(doc(seedDb, 'public_catalog', seedSkincare.id), {
        id: seedSkincare.id,
        productId: seedSkincare.productId,
        storeId: seedSkincare.storeId,
        units: seedSkincare.units,
        name: seedSkincare.name,
        brand: seedSkincare.brand,
        categoryType: seedSkincare.categoryType,
        image: seedSkincare.image,
        sellingPrice: seedSkincare.sellingPrice,
      });
      await setDoc(doc(seedDb, 'public_catalog', seedPerfume.id), {
        id: seedPerfume.id,
        productId: seedPerfume.productId,
        storeId: seedPerfume.storeId,
        units: seedPerfume.units,
        name: seedPerfume.name,
        brand: seedPerfume.brand,
        category: seedPerfume.category,
        capacity: seedPerfume.capacity,
        categoryType: seedPerfume.categoryType,
        image: seedPerfume.image,
        sellingPrice: seedPerfume.sellingPrice,
        hasDecants: true,
        decant5mlEnabled: true,
        decants5ml: 2,
        decant5mlPrice: 40,
        decant10mlEnabled: true,
        decants10ml: 1,
        decant10mlPrice: 75,
      });
    });
  });

  it('1. Venta sellada agota frasco cerrado (1->0) pero con decants > 0 mantiene public_catalog', async () => {
    activeDb = testEnv.authenticatedContext(SELLER_UID).firestore();
    const { processPOSSale } = await import('../services/db');

    await processPOSSale(
      'Cliente',
      [{ productId: seedPerfume.id, name: seedPerfume.name, quantity: 1, price: 320, subtotal: 320, variationType: 'sealed' }],
      320,
      320,
      0,
      'Cash',
      SELLER_UID,
      'Vendedor Cat'
    );

    const pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedPerfume.id));
    expect(pubSnap.exists()).toBe(true);
    expect(pubSnap.data()?.units).toBe(0);
    expect(pubSnap.data()?.decants5ml).toBe(2);
    expect(pubSnap.data()?.decants10ml).toBe(1);
    expect(pubSnap.data()?.priceBs).toBeUndefined();
  });

  it('2. Venta de decants sincroniza public_catalog y retira el doc al agotarse todas las presentaciones', async () => {
    activeDb = testEnv.authenticatedContext(SELLER_UID).firestore();
    const { processPOSSale } = await import('../services/db');

    // Agota sellado y 5ml, queda 10ml = 1
    await processPOSSale(
      'Cliente 1',
      [
        { productId: seedPerfume.id, name: seedPerfume.name, quantity: 1, price: 320, subtotal: 320, variationType: 'sealed' },
        { productId: seedPerfume.id, name: seedPerfume.name, quantity: 2, price: 40, subtotal: 80, variationType: '5ml' },
      ],
      400,
      400,
      0,
      'Cash',
      SELLER_UID,
      'Vendedor Cat'
    );

    let pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedPerfume.id));
    expect(pubSnap.exists()).toBe(true);
    expect(pubSnap.data()?.units).toBe(0);
    expect(pubSnap.data()?.decants5ml).toBe(0);
    expect(pubSnap.data()?.decants10ml).toBe(1);

    // Vendedor NO puede borrar public_catalog mientras quede 10ml > 0
    await assertFails(deleteDoc(doc(activeDb, 'public_catalog', seedPerfume.id)));

    // Agota el último decant 10ml -> se retira de public_catalog sin borrar inventory
    await processPOSSale(
      'Cliente 2',
      [{ productId: seedPerfume.id, name: seedPerfume.name, quantity: 1, price: 75, subtotal: 75, variationType: '10ml' }],
      75,
      75,
      0,
      'QR',
      SELLER_UID,
      'Vendedor Cat'
    );

    pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedPerfume.id));
    expect(pubSnap.exists()).toBe(false);

    const invSnap = await getDoc(doc(activeDb, 'inventory', seedPerfume.id));
    expect(invSnap.exists()).toBe(true);
    expect(invSnap.data()?.image).toBe(seedPerfume.image);
  });

  it('3. Producto sin decants que llega a units 0 se retira de public_catalog', async () => {
    activeDb = testEnv.authenticatedContext(SELLER_UID).firestore();
    const { processPOSSale } = await import('../services/db');

    await processPOSSale(
      'Cliente',
      [{ productId: seedSkincare.id, name: seedSkincare.name, quantity: 1, price: 150, subtotal: 150, variationType: 'sealed' }],
      150,
      150,
      0,
      'Cash',
      SELLER_UID,
      'Vendedor Cat'
    );

    const pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedSkincare.id));
    expect(pubSnap.exists()).toBe(false);
  });

  it('4. Ocultar manualmente (hidden) retira de public_catalog y reactivar vuelve a publicar solo si hay stock', async () => {
    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { toggleInventoryVisibility, adjustProductStock } = await import('../services/db');

    const hiddenItem = await toggleInventoryVisibility(seedSkincare, true);
    expect(hiddenItem.hidden).toBe(true);
    let pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedSkincare.id));
    expect(pubSnap.exists()).toBe(false);

    // Inventario e imagen intactos
    const invSnap = await getDoc(doc(activeDb, 'inventory', seedSkincare.id));
    expect(invSnap.data()?.units).toBe(1);
    expect(invSnap.data()?.image).toBe(seedSkincare.image);

    // Ajuste de stock mientras está oculto NO lo publica
    await adjustProductStock(seedSkincare.id, 2, '2026-12-18', 'Reposición', 'sealed');
    pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedSkincare.id));
    expect(pubSnap.exists()).toBe(false);

    // Al desactivar hidden con stock > 0 vuelve a publicarse
    const refreshed = (await getDoc(doc(activeDb, 'inventory', seedSkincare.id))).data() as InventoryItem;
    await toggleInventoryVisibility(refreshed, false);
    pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedSkincare.id));
    expect(pubSnap.exists()).toBe(true);
    expect(pubSnap.data()?.units).toBe(3);
  });

  it('5. Entrega y ajuste de decants con units=0 sincronizan public_catalog', async () => {
    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { adjustProductStock, createDelivery, voidDelivery } = await import('../services/db');

    // Vaciamos todo el stock del perfume
    await adjustProductStock(seedPerfume.id, -1, '2026-12-18', 'Ajuste', 'sealed');
    await adjustProductStock(seedPerfume.id, -2, '2026-12-18', 'Ajuste', '5ml');
    await adjustProductStock(seedPerfume.id, -1, '2026-12-18', 'Ajuste', '10ml');
    expect((await getDoc(doc(activeDb, 'public_catalog', seedPerfume.id))).exists()).toBe(false);

    // Entrega solo de decants 5ml republica el perfume con units=0
    const deliv = await createDelivery(
      [{ productId: seedPerfume.id, name: seedPerfume.name, categoryType: 'Perfumes', variationType: '5ml', quantity: 3 }],
      'Reposición decants',
      undefined,
      ADMIN_USER
    );
    let pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedPerfume.id));
    expect(pubSnap.exists()).toBe(true);
    expect(pubSnap.data()?.units).toBe(0);
    expect(pubSnap.data()?.decants5ml).toBe(3);

    // Anular esa entrega vuelve a retirar de public_catalog
    await voidDelivery(deliv.id, 'Anulación de prueba', ADMIN_USER);
    pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedPerfume.id));
    expect(pubSnap.exists()).toBe(false);
  });
});
