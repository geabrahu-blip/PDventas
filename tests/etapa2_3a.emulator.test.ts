// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, beforeAll, afterAll, beforeEach, expect, vi } from 'vitest';
import {
  initializeTestEnvironment,
  assertFails,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import type { InventoryItem } from '../types';

const hasEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const PROJECT_ID = 'demo-pieldivina-23a';
const ADMIN_UID = 'admin-23a-1';
const SELLER_UID = 'seller-23a-1';
const SELLER_2_UID = 'seller-23a-2';

let activeDb: any = null;

vi.mock('../services/firebase', () => ({
  get db() {
    return activeDb;
  },
  auth: {},
  storage: {},
  secondaryAuth: {},
}));

describe.runIf(hasEmulator)('Etapa 2.3a — Flujos Admin, Usuarios y getSales(userId) en Emulator', () => {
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
      const db = ctx.firestore();
      await setDoc(doc(db, 'users', ADMIN_UID), {
        id: ADMIN_UID,
        name: 'Admin 23a',
        email: 'admin@pieldivina.com',
        role: 'admin',
      });
      await setDoc(doc(db, 'users', SELLER_UID), {
        id: SELLER_UID,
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
    });
  });

  it('Vendedor: getSales(today, today, userId) PASA bajo firestore.rules y devuelve solo sus ventas', async () => {
    const today = '2026-12-09';
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'sales', 's-1'), {
        storeId: 'bodega',
        userId: SELLER_UID,
        userName: 'Vendedor 1',
        clientName: 'Cliente 1',
        items: [],
        subtotal: 100,
        total: 100,
        paymentMethod: 'Cash',
        date: '2026-12-09T15:00:00.000Z',
        status: 'PAID',
      });
      await setDoc(doc(db, 'sales', 's-2'), {
        storeId: 'bodega',
        userId: SELLER_2_UID,
        userName: 'Vendedor 2',
        clientName: 'Cliente 2',
        items: [],
        subtotal: 200,
        total: 200,
        paymentMethod: 'QR',
        date: '2026-12-09T16:00:00.000Z',
        status: 'PAID',
      });
    });

    activeDb = testEnv.authenticatedContext(SELLER_UID).firestore();
    const { getSales } = await import('../services/db');
    const result = await getSales(today, today, SELLER_UID);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('s-1');
    expect(result[0].userId).toBe(SELLER_UID);
  });

  it('Users.tsx flujo real: Admin crea usuario (addUser con sesión admin primaria tras secondaryAuth) y borra usuario (deleteUser); vendedor rechazado', async () => {
    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { addUser, deleteUser } = await import('../services/db');

    const created = await addUser(
      {
        name: 'Ana Nueva',
        username: 'ana',
        email: 'ana@pieldivina.com',
        role: 'user',
      },
      'new-seller-uid-99'
    );
    expect(created.id).toBe('new-seller-uid-99');

    const createdSnap = await getDoc(doc(activeDb, 'users', 'new-seller-uid-99'));
    expect(createdSnap.exists()).toBe(true);
    expect(createdSnap.data()?.role).toBe('user');

    await deleteUser('new-seller-uid-99');
    const deletedSnap = await getDoc(doc(activeDb, 'users', 'new-seller-uid-99'));
    expect(deletedSnap.exists()).toBe(false);

    // Verify seller cannot create or delete users
    activeDb = testEnv.authenticatedContext(SELLER_UID).firestore();
    await assertFails(
      addUser(
        { name: 'Hack', username: 'hack', email: 'hack@pieldivina.com', role: 'admin' },
        'hack-uid'
      )
    );
    await assertFails(deleteUser(SELLER_2_UID));
  });

  it('Admin: addProduct y updateProduct funcionan bajo firestore.rules', async () => {
    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { addProduct, updateProduct, getInventoryItems } = await import('../services/db');

    const created = await addProduct({
      name: 'Protector Solar SPF50',
      brand: 'ISDIN',
      category: 'Protector Solar',
      gender: 'Todo tipo de piel',
      capacity: '50ml',
      categoryType: 'Skincare',
      barcode: '77001122',
      image: 'https://example.com/isdin.webp',
      priceBs: 120,
      wholesalePrice: 150,
      sellingPrice: 210,
      units: 4,
      totalPrice: 480,
    });

    const invItems = await getInventoryItems();
    expect(invItems).toHaveLength(1);
    const invId = invItems[0].id;
    const pubSnap1 = await getDoc(doc(activeDb, 'public_catalog', invId));
    expect(pubSnap1.exists()).toBe(true);
    expect(pubSnap1.data()?.units).toBe(4);

    await updateProduct({
      ...created,
      sellingPrice: 225,
      units: 6,
      totalPrice: 720,
    });

    const invSnap2 = await getDoc(doc(activeDb, 'inventory', invId));
    const pubSnap2 = await getDoc(doc(activeDb, 'public_catalog', invId));
    expect(invSnap2.data()?.sellingPrice).toBe(225);
    expect(invSnap2.data()?.units).toBe(6);
    expect(pubSnap2.data()?.sellingPrice).toBe(225);
    expect(pubSnap2.data()?.units).toBe(6);
  });

  // Función descartada por decisión de negocio (existe otro sistema); bug preexistente inMemoryInventory documentado en Etapa 2.3a.
  it.skip('Admin: prepareDecants bajo firestore.rules (observando comportamiento real de db.ts)', async () => {
    const perfInv: InventoryItem = {
      id: 'inv-decant-1',
      productId: 'prod-decant-1',
      storeId: 'bodega',
      units: 3,
      name: 'Yara',
      brand: 'Lattafa',
      category: 'EDP',
      gender: 'Mujer',
      capacity: '100ml',
      categoryType: 'Perfumes',
      image: 'https://example.com/yara.webp',
      priceBs: 0,
      wholesalePrice: 0,
      sellingPrice: 280,
      hasDecants: true,
      decants5ml: 0,
      decant5mlPrice: 40,
      decants10ml: 0,
      decant10mlPrice: 75,
      decants30ml: 0,
      decant30mlPrice: 220,
      openedBottleMl: 0,
    };

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'inventory', perfInv.id), perfInv);
      await setDoc(doc(db, 'products', perfInv.productId), { ...perfInv, id: perfInv.productId, totalPrice: 0 });
    });

    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { prepareDecants } = await import('../services/db');

    await prepareDecants(perfInv.id, 2, 1, 0);

    const invSnap = await getDoc(doc(activeDb, 'inventory', perfInv.id));
    expect(invSnap.data()?.units).toBe(2);
    expect(invSnap.data()?.openedBottleMl).toBe(80);
    expect(invSnap.data()?.decants5ml).toBe(2);
    expect(invSnap.data()?.decants10ml).toBe(1);
  });

  it('Admin: deleteInventoryItem, syncAllToPublicCatalog y updateCatalogConfig funcionan bajo firestore.rules', async () => {
    const itemA: InventoryItem = {
      id: 'inv-a',
      productId: 'prod-a',
      storeId: 'bodega',
      units: 3,
      name: 'Limpiador Facial',
      brand: 'CeraVe',
      image: 'https://example.com/a.webp',
      priceBs: 70,
      wholesalePrice: 90,
      sellingPrice: 130,
    };
    const itemB: InventoryItem = {
      id: 'inv-b',
      productId: 'prod-b',
      storeId: 'bodega',
      units: 2,
      name: 'Tónico',
      brand: 'The Ordinary',
      image: 'https://example.com/b.webp',
      priceBs: 60,
      wholesalePrice: 80,
      sellingPrice: 115,
    };

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'inventory', itemA.id), itemA);
      await setDoc(doc(db, 'inventory', itemB.id), itemB);
    });

    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { syncAllToPublicCatalog, deleteInventoryItem, updateCatalogConfig } = await import('../services/db');

    const syncRes = await syncAllToPublicCatalog();
    expect(syncRes.success).toBe(2);
    expect(syncRes.failed).toBe(0);
    expect((await getDoc(doc(activeDb, 'public_catalog', itemA.id))).exists()).toBe(true);
    expect((await getDoc(doc(activeDb, 'public_catalog', itemB.id))).exists()).toBe(true);

    await deleteInventoryItem(itemA.id);
    expect((await getDoc(doc(activeDb, 'inventory', itemA.id))).exists()).toBe(false);
    expect((await getDoc(doc(activeDb, 'public_catalog', itemA.id))).exists()).toBe(false);

    await updateCatalogConfig(['Lattafa', 'CeraVe']);
    const cfgSnap = await getDoc(doc(activeDb, 'settings', 'catalog_config'));
    expect(cfgSnap.data()?.featuredBrands).toEqual(['Lattafa', 'CeraVe']);
  });

  it('Admin: tras PR #148, updateInventoryItem limpia el campo legado openedBottleMl al guardar edición', async () => {
    const { SHOW_OPENED_BOTTLE_UI } = await import('../utils/featureFlags');
    expect(SHOW_OPENED_BOTTLE_UI).toBe(false);

    const perfumeWithOpened: InventoryItem = {
      id: 'inv-keep-opened',
      productId: 'prod-keep-opened',
      storeId: 'bodega',
      units: 4,
      name: 'Asad',
      brand: 'Lattafa',
      category: 'EDP',
      gender: 'Varón',
      capacity: '100ml',
      categoryType: 'Perfumes',
      image: 'https://example.com/asad.webp',
      priceBs: 0,
      wholesalePrice: 0,
      sellingPrice: 260,
      hasDecants: true,
      decants5ml: 5,
      decant5mlPrice: 40,
      decants10ml: 3,
      decant10mlPrice: 75,
      decants30ml: 1,
      decant30mlPrice: 220,
      openedBottleMl: 30,
    };

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'inventory', perfumeWithOpened.id), perfumeWithOpened);
    });

    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { updateInventoryItem } = await import('../services/db');
    await updateInventoryItem({
      ...perfumeWithOpened,
      sellingPrice: 275,
    });

    const invSnap = await getDoc(doc(activeDb, 'inventory', perfumeWithOpened.id));
    expect(invSnap.data()?.sellingPrice).toBe(275);
    expect(invSnap.data()?.openedBottleMl).toBeUndefined();
  });

  it('PRs 146-148: Admin ejecuta migrateAllPerfumesDecants, bulkToggleActiveDecantsSize y vendedor vende perfume sellado con decants activos bajo firestore.rules', async () => {
    const legacyPerfume: InventoryItem = {
      id: 'inv-legacy-perf',
      productId: 'prod-legacy-perf',
      storeId: 'bodega',
      units: 5,
      name: 'Badee Al Oud',
      brand: 'Lattafa',
      category: 'EDP',
      gender: 'Unisex',
      capacity: '100ml',
      categoryType: 'Perfumes',
      image: 'https://example.com/oud.webp',
      priceBs: 0,
      wholesalePrice: 0,
      sellingPrice: 300,
      hasDecants: true,
      decants5ml: 4,
      decant5mlPrice: 40,
      decants10ml: 0,
      decant10mlPrice: 75,
      decants30ml: 0,
      decant30mlPrice: 220,
    };

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'inventory', legacyPerfume.id), legacyPerfume);
    });

    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { migrateAllPerfumesDecants, bulkToggleActiveDecantsSize, processPOSSale } = await import('../services/db');

    // 1. Migrate legacy perfumes as admin
    const migRes = await migrateAllPerfumesDecants();
    expect(migRes.updatedCount).toBe(1);
    expect(migRes.activeDecantsCount).toBe(1);

    let invSnap = await getDoc(doc(activeDb, 'inventory', legacyPerfume.id));
    expect(invSnap.data()?.decant5mlEnabled).toBe(true);
    expect(invSnap.data()?.decant10mlEnabled).toBe(false);

    // 2. Bulk toggle 10ml enabled as admin
    const bulkRes = await bulkToggleActiveDecantsSize('10ml', true);
    expect(bulkRes.updatedCount).toBe(1);
    invSnap = await getDoc(doc(activeDb, 'inventory', legacyPerfume.id));
    expect(invSnap.data()?.decant10mlEnabled).toBe(true);

    // 3. Seller sells 1 sealed unit of this perfume (updates inventory + public_catalog with decant fields!)
    activeDb = testEnv.authenticatedContext(SELLER_UID).firestore();
    await processPOSSale(
      'Cliente Perfume',
      [{ productId: legacyPerfume.id, name: 'Badee Al Oud (Sellado)', quantity: 1, price: 300, subtotal: 300, variationType: 'sealed' }],
      300,
      300,
      0,
      'Cash',
      SELLER_UID,
      'Vendedor 1'
    );

    invSnap = await getDoc(doc(activeDb, 'inventory', legacyPerfume.id));
    const pubSnap = await getDoc(doc(activeDb, 'public_catalog', legacyPerfume.id));
    expect(invSnap.data()?.units).toBe(4);
    expect(pubSnap.exists()).toBe(true);
    expect(pubSnap.data()?.units).toBe(4);
    expect(pubSnap.data()?.decant5mlEnabled).toBe(true);
    expect(pubSnap.data()?.decant10mlEnabled).toBe(true);
    expect(pubSnap.data()?.decant30mlEnabled).toBeUndefined();
    expect(pubSnap.data()?.priceBs).toBeUndefined();

    // 4. Seller CANNOT run bulkToggleActiveDecantsSize
    await assertFails(bulkToggleActiveDecantsSize('30ml', true));
  });
});
