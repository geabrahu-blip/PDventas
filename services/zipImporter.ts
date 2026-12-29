import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  ref,
  uploadBytes,
  type FirebaseStorage,
  type StorageReference,
} from 'firebase/storage';
import { auth, db, storage } from './firebase';
import type { InventoryItem } from '../types';
import {
  buildImportedProductPayloads,
  KAORU_SOURCE_SYSTEM,
  type ParsedKaoruRow,
  type ValidatedZipImage,
} from '../utils/zipImport';

export type ImportItemStatus = 'pending' | 'imported' | 'skipped' | 'failed';

export interface ImportItemResult {
  rowNumber: number;
  sourceProductId: string;
  name: string;
  status: ImportItemStatus;
  inventoryId?: string;
  imageUploaded?: boolean;
  imageWarning?: string;
  message: string;
}

export interface ZipImportBatchResult {
  importBatchId: string;
  completedSuccessfully: boolean;
  importedCount: number;
  skippedCount: number;
  failedCount: number;
  createdItems: InventoryItem[];
  results: ImportItemResult[];
}

export interface StorageUploader {
  uploadImage: (
    batchId: string,
    sourceProductId: string,
    image: ValidatedZipImage
  ) => Promise<{ url: string; cleanup: () => Promise<void> }>;
}

export function createFirebaseStorageUploader(
  storageInstance: FirebaseStorage = storage
): StorageUploader {
  return {
    async uploadImage(batchId, sourceProductId, image) {
      const safeOrigin = sourceProductId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'item';
      const safeFile = image.fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
      const storagePath = `products/imports/${batchId}/${safeOrigin}_${Date.now()}_${safeFile}`;
      const storageRef: StorageReference = ref(storageInstance, storagePath);

      await uploadBytes(storageRef, image.bytes, {
        contentType: image.mimeType,
      });
      const url = await getDownloadURL(storageRef);

      return {
        url,
        cleanup: async () => {
          await deleteObject(storageRef);
        },
      };
    },
  };
}

export function generateImportBatchId(): string {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
  const rand = Math.random().toString(36).slice(2, 8);
  return `kaoru_${stamp}_${rand}`;
}

async function assertAdminCaller(
  firestoreDb: Firestore,
  callerUid?: string
): Promise<void> {
  const uid = callerUid ?? auth?.currentUser?.uid;
  if (!uid) {
    throw new Error('Acceso denegado: debes iniciar sesión como administrador para importar productos.');
  }

  const userSnap = await getDoc(doc(firestoreDb, 'users', uid));
  if (!userSnap.exists() || userSnap.data()?.role !== 'admin') {
    throw new Error('Acceso denegado: solo un administrador puede importar productos desde ZIP.');
  }
}

async function existsImportedOriginInFirestore(
  firestoreDb: Firestore,
  sourceProductId: string
): Promise<boolean> {
  const qOrigin = query(
    collection(firestoreDb, 'inventory'),
    where('sourceSystem', '==', KAORU_SOURCE_SYSTEM),
    where('sourceProductId', '==', sourceProductId)
  );
  const snap = await getDocs(qOrigin);
  return !snap.empty;
}

export interface RunZipImportOptions {
  rows: ParsedKaoruRow[];
  selectedRowNumbers: Set<number>;
  importBatchId?: string;
  callerUid?: string;
  firestoreDb?: Firestore;
  storageUploader?: StorageUploader;
  onProgress?: (progress: { current: number; total: number; lastResult?: ImportItemResult }) => void;
}

/**
 * Imports selected rows from a parsed Kaoru ZIP into Piel Divina (`products` + `inventory` only).
 * - Verifies admin permission before writing.
 * - Re-checks `sourceSystem + sourceProductId` in Firestore to guarantee idempotency on retry.
 * - Uploads images to Piel Divina Firebase Storage (never Base64 in Firestore).
 * - Cleans up orphaned Storage objects if Firestore write fails.
 * - Sets `units: 0` and `inventoryStatus: 'pending_count'` and NEVER publishes to `public_catalog`.
 */
export async function executeKaoruZipImport(
  options: RunZipImportOptions
): Promise<ZipImportBatchResult> {
  const firestoreDb = options.firestoreDb ?? db;
  const uploader = options.storageUploader ?? createFirebaseStorageUploader();
  const importBatchId = options.importBatchId || generateImportBatchId();

  await assertAdminCaller(firestoreDb, options.callerUid);

  const results: ImportItemResult[] = [];
  const createdItems: InventoryItem[] = [];

  let importedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  const total = options.rows.length;

  for (let idx = 0; idx < total; idx++) {
    const row = options.rows[idx];

    // Skip rows not selected by admin or with validation errors
    if (!options.selectedRowNumbers.has(row.rowNumber)) {
      const res: ImportItemResult = {
        rowNumber: row.rowNumber,
        sourceProductId: row.sourceProductId,
        name: row.name || `Fila ${row.rowNumber}`,
        status: 'skipped',
        message: row.duplicateReason || 'Omitido por selección o duplicado.',
      };
      results.push(res);
      skippedCount++;
      options.onProgress?.({ current: idx + 1, total, lastResult: res });
      continue;
    }

    if (row.errors.length > 0) {
      const res: ImportItemResult = {
        rowNumber: row.rowNumber,
        sourceProductId: row.sourceProductId,
        name: row.name || `Fila ${row.rowNumber}`,
        status: 'failed',
        message: `Datos inválidos: ${row.errors.join(' ')}`,
      };
      results.push(res);
      failedCount++;
      options.onProgress?.({ current: idx + 1, total, lastResult: res });
      continue;
    }

    let uploadedCleanup: (() => Promise<void>) | null = null;
    try {
      // Server-side idempotency guard (also protects retries)
      const alreadyImported = await existsImportedOriginInFirestore(
        firestoreDb,
        row.sourceProductId
      );
      if (alreadyImported) {
        const res: ImportItemResult = {
          rowNumber: row.rowNumber,
          sourceProductId: row.sourceProductId,
          name: row.name,
          status: 'skipped',
          message: `Ya existe en inventario (ID origen: ${row.sourceProductId}).`,
        };
        results.push(res);
        skippedCount++;
        options.onProgress?.({ current: idx + 1, total, lastResult: res });
        continue;
      }

      // Upload image to Piel Divina's Firebase Storage (if valid image present in ZIP)
      let imageUrl = '';
      let imageUploaded = false;
      let imageWarning: string | undefined;

      if (row.imageData) {
        const uploaded = await uploader.uploadImage(
          importBatchId,
          row.sourceProductId,
          row.imageData
        );
        imageUrl = uploaded.url;
        uploadedCleanup = uploaded.cleanup;
        imageUploaded = true;
      } else if (row.imageRelativePath) {
        imageWarning = 'Importado sin fotografía (archivo faltante o inválido en ZIP).';
      }

      // Create products/{prodId} and inventory/{invId} atomically (NO public_catalog write since units === 0)
      const productDocId = doc(collection(firestoreDb, 'products')).id;
      const inventoryDocId = doc(collection(firestoreDb, 'inventory')).id;

      const { productDoc, inventoryDoc } = buildImportedProductPayloads(
        row,
        imageUrl,
        importBatchId,
        { productDocId, inventoryDocId }
      );

      const batch = writeBatch(firestoreDb);
      batch.set(doc(firestoreDb, 'products', productDocId), productDoc);
      batch.set(doc(firestoreDb, 'inventory', inventoryDocId), inventoryDoc);
      await batch.commit();

      // Firestore commit succeeded -> image is no longer orphan
      uploadedCleanup = null;
      createdItems.push(inventoryDoc);

      const res: ImportItemResult = {
        rowNumber: row.rowNumber,
        sourceProductId: row.sourceProductId,
        name: row.name,
        status: 'imported',
        inventoryId: inventoryDocId,
        imageUploaded,
        imageWarning,
        message: imageUploaded
          ? 'Importado con fotografía (stock 0 · pendiente de conteo).'
          : 'Importado sin fotografía (stock 0 · pendiente de conteo).',
      };
      results.push(res);
      importedCount++;
      options.onProgress?.({ current: idx + 1, total, lastResult: res });
    } catch (err: any) {
      // Clean up orphaned Storage file if upload succeeded but Firestore write failed
      if (uploadedCleanup) {
        await uploadedCleanup().catch((cleanupErr) => {
          console.warn('No se pudo limpiar imagen huérfana de Storage:', cleanupErr);
        });
      }

      const res: ImportItemResult = {
        rowNumber: row.rowNumber,
        sourceProductId: row.sourceProductId,
        name: row.name || `Fila ${row.rowNumber}`,
        status: 'failed',
        message: err?.message || 'Error al importar producto.',
      };
      results.push(res);
      failedCount++;
      options.onProgress?.({ current: idx + 1, total, lastResult: res });
    }
  }

  return {
    importBatchId,
    completedSuccessfully: failedCount === 0,
    importedCount,
    skippedCount,
    failedCount,
    createdItems,
    results,
  };
}
