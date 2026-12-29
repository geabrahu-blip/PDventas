// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, beforeAll, afterAll, beforeEach, expect, vi } from 'vitest';
import { initializeTestEnvironment, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, setDoc } from 'firebase/firestore';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  EXPECTED_KAORU_COLUMNS,
  KAORU_SHEET_NAME,
  KAORU_SOURCE_SYSTEM,
  parseKaoruCatalogZip,
} from '../utils/zipImport';
import { executeKaoruZipImport, type StorageUploader } from '../services/zipImporter';

const hasEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const PROJECT_ID = 'demo-pieldivina-zip-import';
const ADMIN_UID = 'admin-zip-1';
const SELLER_UID = 'seller-zip-1';

let activeDb: any = null;

vi.mock('../services/firebase', () => ({
  get db() {
    return activeDb;
  },
  auth: {},
  storage: {},
  secondaryAuth: {},
}));

async function makeZip(
  rows: Record<string, unknown>[],
  images: Record<string, Uint8Array> = {}
): Promise<Uint8Array> {
  const aoa: unknown[][] = [
    [...EXPECTED_KAORU_COLUMNS],
    ...rows.map((r) => EXPECTED_KAORU_COLUMNS.map((col) => r[col] ?? '')),
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  XLSX.utils.book_append_sheet(wb, ws, KAORU_SHEET_NAME);
  const xlsxBytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });

  const zip = new JSZip();
  zip.file('catalogo.xlsx', xlsxBytes);
  for (const [p, b] of Object.entries(images)) zip.file(p, b);
  return zip.generateAsync({ type: 'uint8array' });
}

describe.runIf(hasEmulator)('Importador ZIP Kaoru Parfums — Firestore Emulator', () => {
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
    if (testEnv) await testEnv.cleanup();
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const seedDb = ctx.firestore();
      await setDoc(doc(seedDb, 'users', ADMIN_UID), {
        id: ADMIN_UID,
        name: 'Admin ZIP',
        email: 'admin@pieldivina.com',
        role: 'admin',
      });
      await setDoc(doc(seedDb, 'users', SELLER_UID), {
        id: SELLER_UID,
        name: 'Vendedor ZIP',
        email: 'vendedor@pieldivina.com',
        role: 'user',
      });
    });
  });

  it('1. Bloquea la importación para usuarios no administradores', async () => {
    const sellerDb = testEnv.authenticatedContext(SELLER_UID).firestore() as any;
    const zipBytes = await makeZip([
      { id_origen: 'k-1', nombre: 'Perfume A', marca: 'Lattafa', precio_venta: 300, stock: 0 },
    ]);
    const parsed = await parseKaoruCatalogZip(zipBytes, []);

    await expect(
      executeKaoruZipImport({
        rows: parsed.rows,
        selectedRowNumbers: new Set([2]),
        callerUid: SELLER_UID,
        firestoreDb: sellerDb,
      })
    ).rejects.toThrow(/administrador/i);
  });

  it('2. Importa productos con stock 0 (pending_count), sube foto a Storage propio sin Base64, no publica en catálogo y evita duplicados al repetir', async () => {
    const adminDb = testEnv.authenticatedContext(ADMIN_UID).firestore() as any;
    activeDb = adminDb;

    const uploadedUrls: string[] = [];
    const mockUploader: StorageUploader = {
      async uploadImage(batchId, sourceId, image) {
        const url = `https://firebasestorage.googleapis.com/v0/b/pieldivina-8e167.firebasestorage.app/o/products%2Fimports%2F${batchId}%2F${sourceId}_${image.fileName}`;
        uploadedUrls.push(url);
        return { url, cleanup: async () => {} };
      },
    };

    const zipBytes = await makeZip(
      [
        {
          id_origen: 'kaoru-100',
          nombre: 'Asad Bourbon',
          marca: 'Lattafa',
          codigo_barras: '6291108739990',
          precio_venta: 310,
          precio_anterior: 350,
          imagen: 'imagenes/asad.webp',
          duracion: '10 horas',
          contenido_ml: '100',
          tipo_perfume: 'Eau de Parfum',
          categoria: 'Especiado',
          genero: 'Varón',
          stock: 0,
        },
      ],
      { 'imagenes/asad.webp': new Uint8Array([1, 2, 3, 4]) }
    );

    const parsed = await parseKaoruCatalogZip(zipBytes, []);
    const firstRun = await executeKaoruZipImport({
      rows: parsed.rows,
      selectedRowNumbers: new Set([2]),
      callerUid: ADMIN_UID,
      firestoreDb: adminDb,
      storageUploader: mockUploader,
    });

    expect(firstRun.completedSuccessfully).toBe(true);
    expect(firstRun.importedCount).toBe(1);
    expect(uploadedUrls).toHaveLength(1);

    const invId = firstRun.createdItems[0].id;
    const invSnap = await getDoc(doc(adminDb, 'inventory', invId));
    expect(invSnap.exists()).toBe(true);
    expect(invSnap.data()).toMatchObject({
      name: 'Asad Bourbon',
      brand: 'Lattafa',
      barcode: '6291108739990',
      sellingPrice: 310,
      originalPrice: 350,
      duration: '10 horas',
      capacity: '100 ml',
      perfumeType: 'Eau de Parfum',
      category: 'Especiado',
      gender: 'Varón',
      categoryType: 'Perfumes',
      units: 0,
      inventoryStatus: 'pending_count',
      sourceSystem: KAORU_SOURCE_SYSTEM,
      sourceProductId: 'kaoru-100',
      importBatchId: firstRun.importBatchId,
    });
    expect(invSnap.data()?.image).toMatch(/^https:\/\/firebasestorage\.googleapis\.com/);
    expect(invSnap.data()?.image).not.toMatch(/^data:/);

    // NO publicado en public_catalog mientras units === 0
    expect((await getDoc(doc(adminDb, 'public_catalog', invId))).exists()).toBe(false);

    // POS bloquea venta mientras está pending_count
    const { processPOSSale, adjustProductStock } = await import('../services/db');
    await expect(
      processPOSSale(
        'Cliente',
        [{ productId: invId, name: 'Asad Bourbon', quantity: 1, price: 310, subtotal: 310, variationType: 'sealed' }],
        310,
        310,
        0,
        'Cash',
        ADMIN_UID,
        'Admin ZIP'
      )
    ).rejects.toThrow(/pendiente de conteo/i);

    // Segunda importación del mismo ZIP omite el producto sin duplicar
    const secondRun = await executeKaoruZipImport({
      rows: parsed.rows,
      selectedRowNumbers: new Set([2]),
      callerUid: ADMIN_UID,
      firestoreDb: adminDb,
      storageUploader: mockUploader,
    });
    expect(secondRun.importedCount).toBe(0);
    expect(secondRun.skippedCount).toBe(1);
    expect((await getDocs(collection(adminDb, 'inventory'))).size).toBe(1);

    // Al confirmar conteo físico con adjustProductStock (+3), pasa a counted y se publica en catálogo
    await adjustProductStock(invId, 3, '2026-12-28', 'Conteo físico inicial', 'sealed', {
      id: ADMIN_UID,
      name: 'Admin ZIP',
    });
    const invAfterCount = (await getDoc(doc(adminDb, 'inventory', invId))).data();
    expect(invAfterCount?.units).toBe(3);
    expect(invAfterCount?.inventoryStatus).toBe('counted');
    const pubAfterCount = await getDoc(doc(adminDb, 'public_catalog', invId));
    expect(pubAfterCount.exists()).toBe(true);
    expect(pubAfterCount.data()?.units).toBe(3);
  });

  it('3. Limpia la imagen huérfana de Storage si falla la escritura en Firestore y marca el lote incompleto', async () => {
    const adminDb = testEnv.authenticatedContext(ADMIN_UID).firestore() as any;
    let cleanedUp = false;

    const mockUploader: StorageUploader = {
      async uploadImage() {
        return {
          url: 'https://firebasestorage.googleapis.com/v0/b/pieldivina-8e167/o/orphan.webp',
          cleanup: async () => {
            cleanedUp = true;
          },
        };
      },
    };

    const zipBytes = await makeZip(
      [
        {
          id_origen: 'kaoru-fail-1',
          nombre: 'Perfume Fallo',
          marca: 'Lattafa',
          precio_venta: 250,
          imagen: 'imagenes/fail.webp',
          stock: 0,
        },
      ],
      { 'imagenes/fail.webp': new Uint8Array([9, 8, 7]) }
    );
    const parsed = await parseKaoruCatalogZip(zipBytes, []);

    // Simular fallo en Storage upload o en escritura usando uploader que falla en un caso y DB con seller en escritura:
    // Aquí usamos un Firestore db de un usuario sin permisos después de pasar admin check no aplica,
    // así que probamos cleanup pasando un row cuyo batch.commit falla (revoking admin role mid-flight).
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', ADMIN_UID), {
        id: ADMIN_UID,
        name: 'Admin ZIP',
        email: 'admin@pieldivina.com',
        role: 'admin',
      });
    });

    const uploaderRevokingAdmin: StorageUploader = {
      async uploadImage(batchId, sourceId, image) {
        const res = await mockUploader.uploadImage(batchId, sourceId, image);
        // Revocar rol justo después de subir la foto para forzar fallo en batch.commit()
        await testEnv.withSecurityRulesDisabled(async (ctx) => {
          await setDoc(doc(ctx.firestore(), 'users', ADMIN_UID), {
            id: ADMIN_UID,
            name: 'Admin ZIP',
            email: 'admin@pieldivina.com',
            role: 'user',
          });
        });
        return res;
      },
    };

    const failedRun = await executeKaoruZipImport({
      rows: parsed.rows,
      selectedRowNumbers: new Set([2]),
      callerUid: ADMIN_UID,
      firestoreDb: adminDb,
      storageUploader: uploaderRevokingAdmin,
    });

    expect(failedRun.completedSuccessfully).toBe(false);
    expect(failedRun.failedCount).toBe(1);
    expect(cleanedUp).toBe(true);
  });
});
