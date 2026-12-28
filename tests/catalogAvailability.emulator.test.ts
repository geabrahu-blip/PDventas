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
      });
    });
  });

  it('1. Venta sellada agota frasco cerrado (1->0) y retira public_catalog aunque queden decants en inventory', async () => {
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
    expect(pubSnap.exists()).toBe(false);

    // En inventory los decants y datos internos permanecen intactos
    const invSnap = await getDoc(doc(activeDb, 'inventory', seedPerfume.id));
    expect(invSnap.exists()).toBe(true);
    expect(invSnap.data()?.units).toBe(0);
    expect(invSnap.data()?.decants5ml).toBe(2);
    expect(invSnap.data()?.decants10ml).toBe(1);
    expect(invSnap.data()?.image).toBe(seedPerfume.image);
  });

  it('2. Venta de decants con frasco sellado disponible mantiene public_catalog sin exponer campos de decants', async () => {
    activeDb = testEnv.authenticatedContext(SELLER_UID).firestore();
    const { processPOSSale } = await import('../services/db');

    // Venta de decant 5ml mientras sigue habiendo 1 frasco sellado
    await processPOSSale(
      'Cliente 1',
      [{ productId: seedPerfume.id, name: seedPerfume.name, quantity: 2, price: 40, subtotal: 80, variationType: '5ml' }],
      80,
      80,
      0,
      'Cash',
      SELLER_UID,
      'Vendedor Cat'
    );

    let pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedPerfume.id));
    expect(pubSnap.exists()).toBe(true);
    expect(pubSnap.data()?.units).toBe(1);
    expect(pubSnap.data()?.hasDecants).toBeUndefined();
    expect(pubSnap.data()?.decants5ml).toBeUndefined();
    expect(pubSnap.data()?.decants10ml).toBeUndefined();
    expect(pubSnap.data()?.priceBs).toBeUndefined();

    // Vendedor NO puede borrar public_catalog mientras quede units > 0
    await assertFails(deleteDoc(doc(activeDb, 'public_catalog', seedPerfume.id)));

    // Venta del último frasco sellado -> se retira de public_catalog sin borrar inventory ni decants
    await processPOSSale(
      'Cliente 2',
      [{ productId: seedPerfume.id, name: seedPerfume.name, quantity: 1, price: 320, subtotal: 320, variationType: 'sealed' }],
      320,
      320,
      0,
      'QR',
      SELLER_UID,
      'Vendedor Cat'
    );

    pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedPerfume.id));
    expect(pubSnap.exists()).toBe(false);

    const invSnap = await getDoc(doc(activeDb, 'inventory', seedPerfume.id));
    expect(invSnap.exists()).toBe(true);
    expect(invSnap.data()?.decants10ml).toBe(1);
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

  it('4. Visibilidad automática: al agotarse desaparece sin borrar inventario y al reingresar stock reaparece automáticamente', async () => {
    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { adjustProductStock } = await import('../services/db');

    // Stock llega a 0 -> se retira automáticamente de public_catalog
    await adjustProductStock(seedSkincare.id, -1, '2026-12-18', 'Ajuste por merma', 'sealed');
    let pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedSkincare.id));
    expect(pubSnap.exists()).toBe(false);

    // Inventario e imagen siguen intactos en la base de datos
    const invSnap = await getDoc(doc(activeDb, 'inventory', seedSkincare.id));
    expect(invSnap.exists()).toBe(true);
    expect(invSnap.data()?.units).toBe(0);
    expect(invSnap.data()?.image).toBe(seedSkincare.image);

    // Al reingresar stock -> reaparece automáticamente sin acción manual
    await adjustProductStock(seedSkincare.id, 3, '2026-12-18', 'Reposición', 'sealed');
    pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedSkincare.id));
    expect(pubSnap.exists()).toBe(true);
    expect(pubSnap.data()?.units).toBe(3);
  });

  it('5. Entrega de decants con units=0 actualiza inventory pero NO publica en public_catalog; entrega sellada sí publica', async () => {
    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { adjustProductStock, createDelivery, voidDelivery } = await import('../services/db');

    // Vaciamos el stock sellado -> se retira del catálogo público aunque queden decants internos
    await adjustProductStock(seedPerfume.id, -1, '2026-12-18', 'Ajuste', 'sealed');
    expect((await getDoc(doc(activeDb, 'public_catalog', seedPerfume.id))).exists()).toBe(false);

    // Entrega solo de decants 5ml actualiza inventory pero NO publica el perfume en public_catalog
    const delivDecant = await createDelivery(
      [{ productId: seedPerfume.id, name: seedPerfume.name, categoryType: 'Perfumes', variationType: '5ml', quantity: 3 }],
      'Reposición decants',
      undefined,
      ADMIN_USER
    );
    expect((await getDoc(doc(activeDb, 'inventory', seedPerfume.id))).data()?.decants5ml).toBe(5);
    expect((await getDoc(doc(activeDb, 'public_catalog', seedPerfume.id))).exists()).toBe(false);

    // Anular esa entrega de decants mantiene inventory consistente y catálogo oculto
    await voidDelivery(delivDecant.id, 'Anulación de prueba', ADMIN_USER);
    expect((await getDoc(doc(activeDb, 'inventory', seedPerfume.id))).data()?.decants5ml).toBe(2);
    expect((await getDoc(doc(activeDb, 'public_catalog', seedPerfume.id))).exists()).toBe(false);

    // Entrega de frasco sellado sí vuelve a publicar en public_catalog sin exponer decants
    const delivSealed = await createDelivery(
      [{ productId: seedPerfume.id, name: seedPerfume.name, categoryType: 'Perfumes', variationType: 'sealed', quantity: 2 }],
      'Reposición sellado',
      undefined,
      ADMIN_USER
    );
    const pubSnap = await getDoc(doc(activeDb, 'public_catalog', seedPerfume.id));
    expect(pubSnap.exists()).toBe(true);
    expect(pubSnap.data()?.units).toBe(2);
    expect(pubSnap.data()?.hasDecants).toBeUndefined();
    expect(pubSnap.data()?.decants5ml).toBeUndefined();

    await voidDelivery(delivSealed.id, 'Anulación sellado', ADMIN_USER);
    expect((await getDoc(doc(activeDb, 'public_catalog', seedPerfume.id))).exists()).toBe(false);
  });

  it('6. Tiempo real (onSnapshot): cliente abierto recibe transiciones 2->1, 1->0 y 0->1, y cliente nuevo ve estado actualizado', async () => {
    const adminDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const sellerDb = testEnv.authenticatedContext(SELLER_UID).firestore();
    const publicDb = testEnv.unauthenticatedContext().firestore();

    // Sembrar producto con stock 2 en inventory y public_catalog
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const seedDb = ctx.firestore();
      await setDoc(doc(seedDb, 'inventory', 'rt-prod-1'), {
        ...seedSkincare,
        id: 'rt-prod-1',
        name: 'Serum Realtime',
        units: 2,
      });
      await setDoc(doc(seedDb, 'public_catalog', 'rt-prod-1'), {
        id: 'rt-prod-1',
        productId: seedSkincare.productId,
        storeId: 'bodega',
        units: 2,
        name: 'Serum Realtime',
        brand: seedSkincare.brand,
        categoryType: seedSkincare.categoryType,
        image: seedSkincare.image,
        sellingPrice: seedSkincare.sellingPrice,
      });
    });

    const { subscribePublicCatalogItems, processPOSSale, adjustProductStock, getPublicCatalogItemsByIds } =
      await import('../services/db');

    // Cliente público A abre el catálogo (onSnapshot)
    activeDb = publicDb;
    const snapshots: Array<Array<{ id: string; units: number }>> = [];
    const waitForCondition = (predicate: (items: Array<{ id: string; units: number }>) => boolean) =>
      new Promise<void>((resolvePromise, rejectPromise) => {
        const timeout = setTimeout(() => rejectPromise(new Error('Timeout waiting for onSnapshot')), 5000);
        const check = () => {
          const last = snapshots[snapshots.length - 1];
          if (last && predicate(last)) {
            clearTimeout(timeout);
            resolvePromise();
          }
        };
        const interval = setInterval(() => {
          const last = snapshots[snapshots.length - 1];
          if (last && predicate(last)) {
            clearInterval(interval);
            clearTimeout(timeout);
            resolvePromise();
          }
        }, 25);
        check();
      });

    const unsubscribe = subscribePublicCatalogItems((items) => {
      snapshots.push(items.map((i) => ({ id: i.id, units: i.units })));
    });

    try {
      await waitForCondition((items) => items.some((i) => i.id === 'rt-prod-1' && i.units === 2));

      // Venta POS desde otro dispositivo (2 -> 1)
      activeDb = sellerDb;
      await processPOSSale(
        'Cliente POS 1',
        [{ productId: 'rt-prod-1', name: 'Serum Realtime', quantity: 1, price: 150, subtotal: 150, variationType: 'sealed' }],
        150,
        150,
        0,
        'Cash',
        SELLER_UID,
        'Vendedor Cat'
      );

      await waitForCondition((items) => items.some((i) => i.id === 'rt-prod-1' && i.units === 1));

      // Venta POS de última unidad (1 -> 0): desaparece en Cliente A en tiempo real
      await processPOSSale(
        'Cliente POS 2',
        [{ productId: 'rt-prod-1', name: 'Serum Realtime', quantity: 1, price: 150, subtotal: 150, variationType: 'sealed' }],
        150,
        150,
        0,
        'Cash',
        SELLER_UID,
        'Vendedor Cat'
      );

      await waitForCondition((items) => !items.some((i) => i.id === 'rt-prod-1'));

      // Cliente nuevo B consulta después de la venta: confirma que está ausente
      activeDb = publicDb;
      const freshAfterSale = await getPublicCatalogItemsByIds(['rt-prod-1']);
      expect(freshAfterSale.get('rt-prod-1')).toBeNull();

      // Reposición desde inventario (0 -> 1): reaparece automáticamente en Cliente A
      activeDb = adminDb;
      await adjustProductStock('rt-prod-1', 1, '2026-12-28', 'Reposición test', 'sealed', ADMIN_USER);

      await waitForCondition((items) => items.some((i) => i.id === 'rt-prod-1' && i.units === 1));
    } finally {
      unsubscribe();
    }
  });

  it('7. migrateAllPerfumesDecants sincroniza public_catalog solo si units > 0 y sin exponer decants ni costos', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const seedDb = ctx.firestore();
      // Perfume legado con units=0 y decants5ml=4 -> NO debe publicarse en public_catalog
      await setDoc(doc(seedDb, 'inventory', 'legacy-perf-0'), {
        id: 'legacy-perf-0',
        productId: 'prod-legacy-0',
        storeId: 'bodega',
        units: 0,
        name: 'Perfume Solo Decants',
        brand: 'Lattafa',
        categoryType: 'Perfumes',
        image: 'https://example.com/p0.webp',
        priceBs: 90,
        wholesalePrice: 110,
        sellingPrice: 300,
        hasDecants: true,
        decants5ml: 4,
        decant5mlPrice: 40,
      });
      // Perfume legado con units=2 y decants5ml=4 -> SÍ se publica, pero sin campos de decants ni costos
      await setDoc(doc(seedDb, 'inventory', 'legacy-perf-2'), {
        id: 'legacy-perf-2',
        productId: 'prod-legacy-2',
        storeId: 'bodega',
        units: 2,
        name: 'Perfume Sellado Con Decants',
        brand: 'Lattafa',
        categoryType: 'Perfumes',
        image: 'https://example.com/p2.webp',
        priceBs: 90,
        wholesalePrice: 110,
        sellingPrice: 300,
        hasDecants: true,
        decants5ml: 4,
        decant5mlPrice: 40,
      });
    });

    activeDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const { migrateAllPerfumesDecants } = await import('../services/db');
    await migrateAllPerfumesDecants();

    // El de units=0 permanece oculto en catálogo público pero migrado internamente en inventory
    expect((await getDoc(doc(activeDb, 'public_catalog', 'legacy-perf-0'))).exists()).toBe(false);
    expect((await getDoc(doc(activeDb, 'inventory', 'legacy-perf-0'))).data()?.decant5mlEnabled).toBe(true);

    // El de units=2 está publicado como sellado sin exponer decants ni costos
    const pubSnap = await getDoc(doc(activeDb, 'public_catalog', 'legacy-perf-2'));
    expect(pubSnap.exists()).toBe(true);
    expect(pubSnap.data()?.units).toBe(2);
    expect(pubSnap.data()?.hasDecants).toBeUndefined();
    expect(pubSnap.data()?.decants5ml).toBeUndefined();
    expect(pubSnap.data()?.priceBs).toBeUndefined();
    expect(pubSnap.data()?.wholesalePrice).toBeUndefined();
  });
});
