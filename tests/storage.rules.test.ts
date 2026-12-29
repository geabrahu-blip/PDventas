// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, beforeAll, afterAll, beforeEach } from 'vitest';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, setDoc } from 'firebase/firestore';
import { deleteObject, getBytes, ref, uploadBytes } from 'firebase/storage';

const hasEmulators = Boolean(
  process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_STORAGE_EMULATOR_HOST
);
const PROJECT_ID = 'demo-pieldivina';
const ADMIN_UID = 'admin-storage-1';
const SELLER_UID = 'seller-storage-1';

describe.runIf(hasEmulators)('Storage Rules (products/imports y fotos públicas)', () => {
  let testEnv: RulesTestEnvironment;

  beforeAll(async () => {
    const [fsHost, fsPort] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8088').split(':');
    const [stHost, stPort] = (process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199').split(':');

    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        host: fsHost,
        port: Number(fsPort),
        rules: readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8'),
      },
      storage: {
        host: stHost,
        port: Number(stPort),
        rules: readFileSync(resolve(process.cwd(), 'storage.rules'), 'utf8'),
      },
    });
  });

  afterAll(async () => {
    if (testEnv) await testEnv.cleanup();
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.clearStorage();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'users', ADMIN_UID), {
        id: ADMIN_UID,
        name: 'Admin Storage',
        email: 'admin@pieldivina.com',
        role: 'admin',
      });
      await setDoc(doc(db, 'users', SELLER_UID), {
        id: SELLER_UID,
        name: 'Vendedor Storage',
        email: 'vendedor@pieldivina.com',
        role: 'user',
      });
    });
  });

  it('solo admin puede escribir y eliminar en products/imports/{batchId}/{file}; público puede leer', async () => {
    const adminStorage = testEnv.authenticatedContext(ADMIN_UID).storage();
    const sellerStorage = testEnv.authenticatedContext(SELLER_UID).storage();
    const publicStorage = testEnv.unauthenticatedContext().storage();

    const imgBytes = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]);
    const importPath = 'products/imports/batch_001/kaoru-1_foto.webp';

    // Vendedor y público NO pueden escribir
    await assertFails(uploadBytes(ref(sellerStorage, importPath), imgBytes, { contentType: 'image/webp' }));
    await assertFails(uploadBytes(ref(publicStorage, importPath), imgBytes, { contentType: 'image/webp' }));

    // Admin SÍ puede escribir imagen válida
    await assertSucceeds(uploadBytes(ref(adminStorage, importPath), imgBytes, { contentType: 'image/webp' }));

    // Público SÍ puede leer la foto
    await assertSucceeds(getBytes(ref(publicStorage, importPath)));

    // Vendedor NO puede eliminar; Admin SÍ puede eliminar (limpieza huérfanos)
    await assertFails(deleteObject(ref(sellerStorage, importPath)));
    await assertSucceeds(deleteObject(ref(adminStorage, importPath)));
  });

  it('mantiene lectura pública de fotos existentes en products/ y bloquea escritura a usuarios normales', async () => {
    const adminStorage = testEnv.authenticatedContext(ADMIN_UID).storage();
    const sellerStorage = testEnv.authenticatedContext(SELLER_UID).storage();
    const publicStorage = testEnv.unauthenticatedContext().storage();

    const imgBytes = new Uint8Array([1, 2, 3, 4]);
    const existingPath = 'products/1700000000.webp';

    await assertSucceeds(uploadBytes(ref(adminStorage, existingPath), imgBytes, { contentType: 'image/webp' }));
    await assertSucceeds(getBytes(ref(publicStorage, existingPath)));
    await assertFails(uploadBytes(ref(sellerStorage, existingPath), imgBytes, { contentType: 'image/webp' }));
    await assertFails(uploadBytes(ref(publicStorage, existingPath), imgBytes, { contentType: 'image/webp' }));
  });
});
