import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import type { InventoryItem, Product } from '../types';
import { normalizeText } from './textUtils';

export const KAORU_SOURCE_SYSTEM = 'kaoru-parfums' as const;
export const KAORU_EXCEL_FILENAME = 'catalogo.xlsx';
export const KAORU_JSON_FILENAME = 'products.json';
export const KAORU_MANIFEST_FILENAME = 'manifest.json';
export const KAORU_SHEET_NAME = 'Catalogo_Perfumes';
export const MAX_IMPORT_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

export const EXPECTED_KAORU_COLUMNS = [
  'id_origen',
  'nombre',
  'marca',
  'codigo_barras',
  'precio_venta',
  'precio_anterior',
  'imagen',
  'duracion',
  'contenido_ml',
  'tipo_perfume',
  'categoria',
  'genero',
  'stock',
] as const;

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
};

export interface ValidatedZipImage {
  relativePath: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  bytes: Uint8Array;
}

export type DuplicateClassification =
  | 'new'
  | 'duplicate_origin'
  | 'duplicate_in_zip'
  | 'duplicate_barcode'
  | 'similar_warning';

export interface ParsedKaoruRow {
  rowNumber: number; // 1-based Excel row number
  sourceProductId: string;
  name: string;
  brand?: string;
  barcode?: string;
  sellingPrice: number;
  originalPrice?: number;
  imageRelativePath?: string;
  imageData?: ValidatedZipImage;
  duration?: string;
  capacity?: string;
  perfumeType?: string;
  category?: string;
  gender?: string;
  units: 0; // Always forced to 0 on import
  errors: string[];
  warnings: string[];
  duplicateStatus: DuplicateClassification;
  duplicateReason?: string;
  matchedInventoryId?: string;
  matchedInventoryName?: string;
}

export interface KaoruManifestInfo {
  format?: string;
  formatVersion?: string;
  exportedAt?: string;
  sourceSystem?: string;
  sourceProject?: string;
  productCount?: number;
  imageCount?: number;
}

export interface ZipImportDiagnostics {
  reason: string;
  expectedFileName: string;
  expectedSheetName: string;
  filesFound: string[];
  xlsxFilesDetected: string[];
  sheetsByFile: Record<string, string[]>;
}

export interface ParsedKaoruZipResult {
  rows: ParsedKaoruRow[];
  missingColumns: string[];
  fatalError?: string;
  packageFormat?: 'json' | 'excel';
  detectedExcelPath?: string;
  detectedSourcePath?: string;
  manifestInfo?: KaoruManifestInfo;
  diagnostics?: ZipImportDiagnostics;
  summary: {
    totalRows: number;
    validNew: number;
    duplicateOrigin: number;
    duplicateInZip: number;
    duplicateBarcode: number;
    similarWarning: number;
    invalidRows: number;
    imagesFound: number;
    imagesMissingOrInvalid: number;
  };
}

function asTrimmedString(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function parseOptionalPositiveNumber(val: unknown): { value?: number; invalid: boolean } {
  const raw = asTrimmedString(val);
  if (!raw) return { value: undefined, invalid: false };
  const normalized = raw.replace(',', '.');
  const num = Number(normalized);
  if (Number.isNaN(num) || !Number.isFinite(num) || num < 0) {
    return { value: undefined, invalid: true };
  }
  if (num === 0) return { value: undefined, invalid: false };
  return { value: num, invalid: false };
}

export function normalizeKaoruGender(raw?: string): { value?: string; warning?: string } {
  const trimmed = asTrimmedString(raw);
  if (!trimmed) return { value: undefined };
  const norm = normalizeText(trimmed);
  if (norm === 'varon' || norm === 'hombre' || norm === 'masculino') {
    return { value: 'Varón' };
  }
  if (norm === 'mujer' || norm === 'femenino' || norm === 'dama') {
    return { value: 'Mujer' };
  }
  if (norm === 'unisex') {
    return { value: 'Unisex' };
  }
  return {
    value: trimmed,
    warning: `Género no estándar "${trimmed}" (se esperaba Varón, Mujer o Unisex).`,
  };
}

export function normalizeCapacity(raw?: string): string | undefined {
  const trimmed = asTrimmedString(raw);
  if (!trimmed) return undefined;
  if (/^\d+(?:[.,]\d+)?$/.test(trimmed)) {
    return `${trimmed.replace(',', '.')} ml`;
  }
  return trimmed;
}

export function validateZipImagePath(
  rawPath?: string,
  allowedRootDirs: readonly string[] = ['imagenes', 'images']
):
  | { status: 'none' }
  | { status: 'valid'; normalizedPath: string; fileName: string; mimeType: string }
  | { status: 'invalid'; reason: string } {
  const trimmed = asTrimmedString(rawPath);
  if (!trimmed) return { status: 'none' };

  if (trimmed.includes('\0') || /^https?:\/\//i.test(trimmed)) {
    return {
      status: 'invalid',
      reason: `Ruta de imagen no permitida (debe ser ruta relativa en el ZIP): "${trimmed}".`,
    };
  }

  const normalized = trimmed.replace(/\\/g, '/').replace(/^\.\//, '');

  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    return { status: 'invalid', reason: `Ruta absoluta no permitida: "${trimmed}".` };
  }

  const segments = normalized.split('/');
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
    return {
      status: 'invalid',
      reason: `Ruta insegura fuera de imagenes/ o images/: "${trimmed}".`,
    };
  }

  const allowedLower = allowedRootDirs.map((d) => d.toLowerCase());
  if (!allowedLower.includes(segments[0].toLowerCase()) || segments.length < 2) {
    return {
      status: 'invalid',
      reason: `La imagen debe estar dentro de la carpeta imagenes/ o images/: "${trimmed}".`,
    };
  }

  const fileName = segments[segments.length - 1];
  const dotIdx = fileName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? fileName.slice(dotIdx).toLowerCase() : '';
  const mimeType = MIME_BY_EXT[ext];
  if (!mimeType) {
    return {
      status: 'invalid',
      reason: `Formato de imagen no soportado ("${ext || 'sin extensión'}") en "${trimmed}".`,
    };
  }

  return {
    status: 'valid',
    normalizedPath: normalized,
    fileName,
    mimeType,
  };
}

export function classifyImportDuplicates(
  rows: ParsedKaoruRow[],
  existingInventory: Pick<
    InventoryItem,
    'id' | 'name' | 'brand' | 'capacity' | 'barcode' | 'sourceSystem' | 'sourceProductId'
  >[]
): ParsedKaoruRow[] {
  const byOrigin = new Map<string, (typeof existingInventory)[number]>();
  const byBarcode = new Map<string, (typeof existingInventory)[number]>();
  const bySimilarity = new Map<string, (typeof existingInventory)[number]>();

  for (const inv of existingInventory) {
    if (inv.sourceSystem === KAORU_SOURCE_SYSTEM && inv.sourceProductId) {
      byOrigin.set(inv.sourceProductId.trim(), inv);
    }
    const cleanBarcode = asTrimmedString(inv.barcode);
    if (cleanBarcode) {
      byBarcode.set(cleanBarcode.toLowerCase(), inv);
    }
    const simKey = `${normalizeText(inv.name)}|${normalizeText(inv.brand)}|${normalizeText(inv.capacity)}`;
    if (normalizeText(inv.name)) {
      bySimilarity.set(simKey, inv);
    }
  }

  const seenOriginInZip = new Set<string>();

  return rows.map((row) => {
    const warnings = [...row.warnings];
    const originId = row.sourceProductId.trim();

    // 1. Priority 1: Origin ID (sourceSystem + sourceProductId)
    if (originId) {
      if (byOrigin.has(originId)) {
        const match = byOrigin.get(originId)!;
        return {
          ...row,
          warnings,
          duplicateStatus: 'duplicate_origin' as const,
          duplicateReason: `Ya importado previamente desde Kaoru (ID origen: ${originId}).`,
          matchedInventoryId: match.id,
          matchedInventoryName: match.name,
        };
      }
      if (seenOriginInZip.has(originId)) {
        return {
          ...row,
          warnings,
          duplicateStatus: 'duplicate_in_zip' as const,
          duplicateReason: `ID de origen "${originId}" repetido dentro del mismo ZIP.`,
        };
      }
      seenOriginInZip.add(originId);
    }

    // 2. Priority 2: Barcode match against existing inventory
    if (row.barcode) {
      const barcodeMatch = byBarcode.get(row.barcode.trim().toLowerCase());
      if (barcodeMatch) {
        warnings.push(
          `Código de barras "${row.barcode}" ya existe en "${barcodeMatch.name}". Requiere revisión manual (omitido por defecto).`
        );
        return {
          ...row,
          warnings,
          duplicateStatus: 'duplicate_barcode' as const,
          duplicateReason: `Código de barras coincidente con "${barcodeMatch.name}".`,
          matchedInventoryId: barcodeMatch.id,
          matchedInventoryName: barcodeMatch.name,
        };
      }
    }

    // 3. Priority 3: Probable match by name + brand + capacity (suggestion only, never auto-merge)
    const simKey = `${normalizeText(row.name)}|${normalizeText(row.brand)}|${normalizeText(row.capacity)}`;
    const simMatch = normalizeText(row.name) ? bySimilarity.get(simKey) : undefined;
    if (simMatch) {
      warnings.push(
        `Posible coincidencia por nombre, marca y capacidad con "${simMatch.name}" (no se fusionará automáticamente).`
      );
      return {
        ...row,
        warnings,
        duplicateStatus: 'similar_warning' as const,
        duplicateReason: `Coincidencia probable con "${simMatch.name}".`,
        matchedInventoryId: simMatch.id,
        matchedInventoryName: simMatch.name,
      };
    }

    return {
      ...row,
      warnings,
      duplicateStatus: 'new' as const,
    };
  });
}

export function buildImportedProductPayloads(
  row: ParsedKaoruRow,
  imageUrl: string,
  batchId: string,
  ids: { productDocId: string; inventoryDocId: string }
): { productDoc: Product; inventoryDoc: InventoryItem } {
  const productDoc: Product = {
    id: ids.productDocId,
    name: row.name,
    brand: row.brand,
    category: row.category,
    gender: row.gender,
    capacity: row.capacity,
    categoryType: 'Perfumes',
    barcode: row.barcode,
    image: imageUrl,
    priceBs: 0,
    wholesalePrice: 0,
    sellingPrice: row.sellingPrice,
    originalPrice: row.originalPrice,
    units: 0,
    totalPrice: 0,
    hasDecants: false,
    decant5mlEnabled: false,
    decant10mlEnabled: false,
    decant30mlEnabled: false,
    perfumeType: row.perfumeType,
    duration: row.duration,
    inventoryStatus: 'pending_count',
    sourceSystem: KAORU_SOURCE_SYSTEM,
    sourceProductId: row.sourceProductId,
    importBatchId: batchId,
  };

  const inventoryDoc: InventoryItem = {
    id: ids.inventoryDocId,
    productId: ids.productDocId,
    storeId: 'bodega',
    units: 0,
    name: row.name,
    brand: row.brand,
    category: row.category,
    gender: row.gender,
    capacity: row.capacity,
    categoryType: 'Perfumes',
    barcode: row.barcode,
    image: imageUrl,
    priceBs: 0,
    wholesalePrice: 0,
    sellingPrice: row.sellingPrice,
    originalPrice: row.originalPrice,
    hasDecants: false,
    decant5mlEnabled: false,
    decant10mlEnabled: false,
    decant30mlEnabled: false,
    perfumeType: row.perfumeType,
    duration: row.duration,
    inventoryStatus: 'pending_count',
    sourceSystem: KAORU_SOURCE_SYSTEM,
    sourceProductId: row.sourceProductId,
    importBatchId: batchId,
  };

  return {
    productDoc: JSON.parse(JSON.stringify(productDoc)),
    inventoryDoc: JSON.parse(JSON.stringify(inventoryDoc)),
  };
}

function normalizeZipEntryPath(rawName: string): string {
  return rawName.replace(/\\/g, '/').replace(/^\.\//, '');
}

function isIgnoredZipMetadataPath(normalizedPath: string): boolean {
  const lower = normalizedPath.toLowerCase();
  const baseName = normalizedPath.split('/').pop() || '';
  return (
    lower.startsWith('__macosx/') ||
    lower.includes('/__macosx/') ||
    baseName === '.ds_store' ||
    baseName.startsWith('._') ||
    baseName.startsWith('~$')
  );
}

function isSafeZipEntryPath(normalizedPath: string): boolean {
  if (!normalizedPath || normalizedPath.includes('\0')) return false;
  if (normalizedPath.startsWith('/') || /^[a-zA-Z]:/.test(normalizedPath)) return false;
  const segments = normalizedPath.split('/');
  return !segments.some((seg) => seg === '' || seg === '.' || seg === '..');
}

function getParentDirPrefix(normalizedPath: string): string {
  const idx = normalizedPath.lastIndexOf('/');
  return idx >= 0 ? normalizedPath.slice(0, idx + 1) : '';
}

export async function parseKaoruCatalogZip(
  zipInput: File | ArrayBuffer | Uint8Array,
  existingInventory: Pick<
    InventoryItem,
    'id' | 'name' | 'brand' | 'capacity' | 'barcode' | 'sourceSystem' | 'sourceProductId'
  >[] = []
): Promise<ParsedKaoruZipResult> {
  const emptySummary = {
    totalRows: 0,
    validNew: 0,
    duplicateOrigin: 0,
    duplicateInZip: 0,
    duplicateBarcode: 0,
    similarWarning: 0,
    invalidRows: 0,
    imagesFound: 0,
    imagesMissingOrInvalid: 0,
  };

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(zipInput);
  } catch {
    return {
      rows: [],
      missingColumns: [],
      fatalError: 'El archivo seleccionado no es un ZIP válido o está dañado.',
      diagnostics: {
        reason: 'No se pudo descomprimir el archivo ZIP.',
        expectedFileName: KAORU_EXCEL_FILENAME,
        expectedSheetName: KAORU_SHEET_NAME,
        filesFound: [],
        xlsxFilesDetected: [],
        sheetsByFile: {},
      },
      summary: emptySummary,
    };
  }

  // Collect all non-directory, non-metadata entries in the ZIP
  const allEntries: { path: string; lowerPath: string; obj: JSZip.JSZipObject }[] = [];
  for (const f of Object.values(zip.files)) {
    if (f.dir) continue;
    const normPath = normalizeZipEntryPath(f.name);
    if (!normPath || isIgnoredZipMetadataPath(normPath)) continue;
    allEntries.push({ path: normPath, lowerPath: normPath.toLowerCase(), obj: f });
  }

  const filesFound = allEntries.map((e) => e.path);
  const safeEntries = allEntries.filter((e) => isSafeZipEntryPath(e.path));

  // Case-insensitive lookup map for safe files inside the ZIP
  const zipFileByLowerPath = new Map<string, JSZip.JSZipObject>();
  for (const entry of safeEntries) {
    zipFileByLowerPath.set(entry.lowerPath, entry.obj);
  }

  const buildImageResolver = (baseDir: string) => {
    const topLevelFolders = new Set<string>();
    for (const entry of safeEntries) {
      const slashIdx = entry.path.indexOf('/');
      if (slashIdx > 0) {
        topLevelFolders.add(entry.path.slice(0, slashIdx + 1));
      }
    }
    const singleContainerPrefix =
      !baseDir && topLevelFolders.size === 1 ? Array.from(topLevelFolders)[0] : '';

    return (normalizedImagePath: string): JSZip.JSZipObject | undefined => {
      const lowerRel = normalizedImagePath.toLowerCase();
      if (baseDir) {
        const inBaseDir = zipFileByLowerPath.get(`${baseDir.toLowerCase()}${lowerRel}`);
        if (inBaseDir) return inBaseDir;
      }
      const atRoot = zipFileByLowerPath.get(lowerRel);
      if (atRoot) return atRoot;
      if (singleContainerPrefix) {
        const inContainer = zipFileByLowerPath.get(
          `${singleContainerPrefix.toLowerCase()}${lowerRel}`
        );
        if (inContainer) return inContainer;
      }
      return undefined;
    };
  };

  // -------------------------------------------------------------------------
  // FORMAT 1: Kaoru JSON package (products.json + manifest.json + images/)
  // -------------------------------------------------------------------------
  const jsonEntries = safeEntries.filter((e) => {
    const baseName = e.lowerPath.split('/').pop();
    return baseName === KAORU_JSON_FILENAME;
  });

  if (jsonEntries.length > 1) {
    const reason = `Se encontraron ${jsonEntries.length} archivos "${KAORU_JSON_FILENAME}" en el ZIP (${jsonEntries.map((e) => e.path).join(', ')}). No se puede elegir uno automáticamente.`;
    return {
      rows: [],
      missingColumns: [],
      fatalError: reason,
      diagnostics: {
        reason,
        expectedFileName: `${KAORU_JSON_FILENAME} o ${KAORU_EXCEL_FILENAME}`,
        expectedSheetName: KAORU_SHEET_NAME,
        filesFound,
        xlsxFilesDetected: safeEntries
          .filter((e) => e.lowerPath.endsWith('.xlsx'))
          .map((e) => e.path),
        sheetsByFile: {},
      },
      summary: emptySummary,
    };
  }

  if (jsonEntries.length === 1) {
    const jsonEntry = jsonEntries[0];
    const jsonBaseDir = getParentDirPrefix(jsonEntry.path);
    const resolveImageZipObject = buildImageResolver(jsonBaseDir);

    // Optional sibling manifest.json
    let manifestInfo: KaoruManifestInfo | undefined;
    const manifestObj =
      zipFileByLowerPath.get(`${jsonBaseDir.toLowerCase()}${KAORU_MANIFEST_FILENAME}`) ||
      zipFileByLowerPath.get(KAORU_MANIFEST_FILENAME);
    if (manifestObj) {
      try {
        const rawManifest = JSON.parse(await manifestObj.async('string'));
        if (rawManifest && typeof rawManifest === 'object' && !Array.isArray(rawManifest)) {
          manifestInfo = {
            format: typeof rawManifest.format === 'string' ? rawManifest.format : undefined,
            formatVersion:
              typeof rawManifest.formatVersion === 'string'
                ? rawManifest.formatVersion
                : undefined,
            exportedAt:
              typeof rawManifest.exportedAt === 'string' ? rawManifest.exportedAt : undefined,
            sourceSystem:
              typeof rawManifest.sourceSystem === 'string' ? rawManifest.sourceSystem : undefined,
            sourceProject:
              typeof rawManifest.sourceProject === 'string'
                ? rawManifest.sourceProject
                : undefined,
            productCount:
              typeof rawManifest.productCount === 'number' ? rawManifest.productCount : undefined,
            imageCount:
              typeof rawManifest.imageCount === 'number' ? rawManifest.imageCount : undefined,
          };
        }
      } catch {
        const reason = `El archivo "${KAORU_MANIFEST_FILENAME}" dentro del ZIP no contiene un JSON válido.`;
        return {
          rows: [],
          missingColumns: [],
          fatalError: reason,
          diagnostics: {
            reason,
            expectedFileName: KAORU_JSON_FILENAME,
            expectedSheetName: KAORU_SHEET_NAME,
            filesFound,
            xlsxFilesDetected: [],
            sheetsByFile: {},
          },
          summary: emptySummary,
        };
      }
    }

    let rawProducts: unknown;
    try {
      rawProducts = JSON.parse(await jsonEntry.obj.async('string'));
    } catch {
      const reason = `El archivo "${jsonEntry.path}" dentro del ZIP no contiene un JSON válido.`;
      return {
        rows: [],
        missingColumns: [],
        fatalError: reason,
        diagnostics: {
          reason,
          expectedFileName: KAORU_JSON_FILENAME,
          expectedSheetName: KAORU_SHEET_NAME,
          filesFound,
          xlsxFilesDetected: [],
          sheetsByFile: {},
        },
        summary: emptySummary,
      };
    }

    if (!Array.isArray(rawProducts)) {
      const reason = `El archivo "${jsonEntry.path}" debe contener un arreglo de productos.`;
      return {
        rows: [],
        missingColumns: [],
        fatalError: reason,
        diagnostics: {
          reason,
          expectedFileName: KAORU_JSON_FILENAME,
          expectedSheetName: KAORU_SHEET_NAME,
          filesFound,
          xlsxFilesDetected: [],
          sheetsByFile: {},
        },
        summary: emptySummary,
      };
    }

    const parsedRows: ParsedKaoruRow[] = [];
    let imagesFound = 0;
    let imagesMissingOrInvalid = 0;

    for (let i = 0; i < rawProducts.length; i++) {
      const rec = (rawProducts[i] && typeof rawProducts[i] === 'object'
        ? rawProducts[i]
        : {}) as Record<string, unknown>;
      const errors: string[] = [];
      const warnings: string[] = [];

      const sourceProductId = asTrimmedString(rec.sourceProductId ?? rec.id_origen);
      const name = asTrimmedString(rec.name ?? rec.nombre);
      const brand = asTrimmedString(rec.brand ?? rec.marca) || undefined;

      const rawBarcode = rec.barcode ?? rec.codigo_barras;
      const barcode =
        typeof rawBarcode === 'number' && Number.isInteger(rawBarcode)
          ? rawBarcode.toFixed(0)
          : asTrimmedString(rawBarcode) || undefined;

      const duration = asTrimmedString(rec.duration ?? rec.duracion) || undefined;
      const capacity = normalizeCapacity(asTrimmedString(rec.capacity ?? rec.contenido_ml));
      // Keep perfumeType and category strictly separate
      const perfumeType = asTrimmedString(rec.perfumeType ?? rec.tipo_perfume) || undefined;
      const category =
        asTrimmedString(rec.catalogCategory ?? rec.category ?? rec.categoria) || undefined;

      if (!sourceProductId) errors.push('Falta sourceProductId.');
      if (!name) errors.push('Falta nombre.');

      const sellingParsed = parseOptionalPositiveNumber(rec.sellingPrice ?? rec.precio_venta);
      if (sellingParsed.invalid || sellingParsed.value === undefined) {
        errors.push('sellingPrice debe ser un número mayor a 0.');
      }

      const originalParsed = parseOptionalPositiveNumber(
        rec.originalPrice ?? rec.precioAnterior ?? rec.precio_anterior
      );
      if (originalParsed.invalid) {
        warnings.push('precioAnterior inválido; se omitirá.');
      }

      const genderRes = normalizeKaoruGender(asTrimmedString(rec.gender ?? rec.genero));
      if (genderRes.warning) warnings.push(genderRes.warning);

      const rawStock = asTrimmedString(rec.stock);
      if (rawStock && Number(rawStock) !== 0) {
        warnings.push(
          `stock en JSON era "${rawStock}"; se importará obligatoriamente en 0 (pendiente de conteo).`
        );
      }

      const rawImgPath = asTrimmedString(rec.image ?? rec.imagePath ?? rec.imagen);
      const imgValidation = validateZipImagePath(rawImgPath, ['images', 'imagenes']);
      let imageRelativePath: string | undefined;
      let imageData: ValidatedZipImage | undefined;

      if (imgValidation.status === 'invalid') {
        warnings.push(imgValidation.reason);
        imagesMissingOrInvalid++;
      } else if (imgValidation.status === 'valid') {
        imageRelativePath = imgValidation.normalizedPath;
        const zipObj = resolveImageZipObject(imgValidation.normalizedPath);
        if (!zipObj) {
          warnings.push(`Fotografía no encontrada dentro del ZIP: "${imgValidation.normalizedPath}".`);
          imagesMissingOrInvalid++;
        } else {
          const bytes = await zipObj.async('uint8array');
          if (bytes.byteLength === 0) {
            warnings.push(`Fotografía vacía en ZIP: "${imgValidation.normalizedPath}".`);
            imagesMissingOrInvalid++;
          } else if (bytes.byteLength > MAX_IMPORT_IMAGE_BYTES) {
            warnings.push(
              `Fotografía excede el límite de 5 MB (${(bytes.byteLength / (1024 * 1024)).toFixed(1)} MB): "${imgValidation.normalizedPath}".`
            );
            imagesMissingOrInvalid++;
          } else {
            imageData = {
              relativePath: imgValidation.normalizedPath,
              fileName: imgValidation.fileName,
              mimeType: imgValidation.mimeType,
              sizeBytes: bytes.byteLength,
              bytes,
            };
            imagesFound++;
          }
        }
      }

      parsedRows.push({
        rowNumber: i + 1,
        sourceProductId,
        name,
        brand,
        barcode,
        sellingPrice: sellingParsed.value ?? 0,
        originalPrice: originalParsed.value,
        imageRelativePath,
        imageData,
        duration,
        capacity,
        perfumeType,
        category,
        gender: genderRes.value,
        units: 0,
        errors,
        warnings,
        duplicateStatus: 'new',
      });
    }

    const classified = classifyImportDuplicates(parsedRows, existingInventory);

    const summary = {
      totalRows: classified.length,
      validNew: classified.filter((r) => r.errors.length === 0 && r.duplicateStatus === 'new').length,
      duplicateOrigin: classified.filter((r) => r.duplicateStatus === 'duplicate_origin').length,
      duplicateInZip: classified.filter((r) => r.duplicateStatus === 'duplicate_in_zip').length,
      duplicateBarcode: classified.filter((r) => r.duplicateStatus === 'duplicate_barcode').length,
      similarWarning: classified.filter(
        (r) => r.errors.length === 0 && r.duplicateStatus === 'similar_warning'
      ).length,
      invalidRows: classified.filter((r) => r.errors.length > 0).length,
      imagesFound,
      imagesMissingOrInvalid,
    };

    return {
      rows: classified,
      missingColumns: [],
      packageFormat: 'json',
      detectedSourcePath: jsonEntry.path,
      manifestInfo,
      summary,
    };
  }

  // -------------------------------------------------------------------------
  // FORMAT 2: Legacy/Catalog Kaoru Excel package (*.xlsx + imagenes/)
  // -------------------------------------------------------------------------
  const xlsxEntries = safeEntries.filter((e) => e.lowerPath.endsWith('.xlsx'));
  const xlsxFilesDetected = xlsxEntries.map((e) => e.path);

  if (xlsxEntries.length === 0) {
    const reason =
      'No se encontró ni "products.json" ni ningún archivo .xlsx válido dentro del ZIP.';
    return {
      rows: [],
      missingColumns: [],
      fatalError: reason,
      diagnostics: {
        reason,
        expectedFileName: `${KAORU_JSON_FILENAME} o ${KAORU_EXCEL_FILENAME}`,
        expectedSheetName: KAORU_SHEET_NAME,
        filesFound,
        xlsxFilesDetected,
        sheetsByFile: {},
      },
      summary: emptySummary,
    };
  }

  // Inspect all .xlsx candidates to find those with the required Catalogo_Perfumes sheet
  const sheetsByFile: Record<string, string[]> = {};
  const validCandidates: {
    entry: (typeof xlsxEntries)[number];
    workbook: XLSX.WorkBook;
    sheet: XLSX.WorkSheet;
  }[] = [];
  const unreadableFiles: string[] = [];

  for (const candidate of xlsxEntries) {
    try {
      const excelBuffer = await candidate.obj.async('arraybuffer');
      const wb = XLSX.read(excelBuffer, { type: 'array' });
      const sheetNames = wb.SheetNames || [];
      sheetsByFile[candidate.path] = sheetNames;

      const targetSheet = wb.Sheets[KAORU_SHEET_NAME];
      if (targetSheet) {
        validCandidates.push({ entry: candidate, workbook: wb, sheet: targetSheet });
      }
    } catch {
      sheetsByFile[candidate.path] = [];
      unreadableFiles.push(candidate.path);
    }
  }

  if (validCandidates.length === 0) {
    const reason =
      unreadableFiles.length === xlsxEntries.length
        ? `No se pudo leer ningún archivo Excel válido (${unreadableFiles.join(', ')}).`
        : `Ninguno de los archivos Excel encontrados contiene la hoja requerida "${KAORU_SHEET_NAME}".`;
    return {
      rows: [],
      missingColumns: [],
      fatalError: reason,
      diagnostics: {
        reason,
        expectedFileName: KAORU_EXCEL_FILENAME,
        expectedSheetName: KAORU_SHEET_NAME,
        filesFound,
        xlsxFilesDetected,
        sheetsByFile,
      },
      summary: emptySummary,
    };
  }

  if (validCandidates.length > 1) {
    const candidatePaths = validCandidates.map((c) => c.entry.path);
    const reason = `Se encontraron ${validCandidates.length} archivos Excel con la hoja "${KAORU_SHEET_NAME}" (${candidatePaths.join(', ')}). No se puede elegir uno automáticamente; deja un solo archivo Excel válido en el ZIP.`;
    return {
      rows: [],
      missingColumns: [],
      fatalError: reason,
      diagnostics: {
        reason,
        expectedFileName: KAORU_EXCEL_FILENAME,
        expectedSheetName: KAORU_SHEET_NAME,
        filesFound,
        xlsxFilesDetected,
        sheetsByFile,
      },
      summary: emptySummary,
    };
  }

  const chosen = validCandidates[0];
  const excelEntry = chosen.entry;
  const sheet = chosen.sheet;
  const excelBaseDir = getParentDirPrefix(excelEntry.path);

  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    blankrows: false,
  });

  if (rawRows.length === 0) {
    const reason = `La hoja "${KAORU_SHEET_NAME}" en "${excelEntry.path}" está vacía.`;
    return {
      rows: [],
      missingColumns: [...EXPECTED_KAORU_COLUMNS],
      fatalError: reason,
      detectedExcelPath: excelEntry.path,
      diagnostics: {
        reason,
        expectedFileName: KAORU_EXCEL_FILENAME,
        expectedSheetName: KAORU_SHEET_NAME,
        filesFound,
        xlsxFilesDetected,
        sheetsByFile,
      },
      summary: emptySummary,
    };
  }

  const headerRow = (rawRows[0] || []).map((cell) => asTrimmedString(cell));
  const colIndex = new Map<string, number>();
  headerRow.forEach((h, idx) => {
    if (h && !colIndex.has(h)) {
      colIndex.set(h, idx);
    }
  });

  const missingColumns = EXPECTED_KAORU_COLUMNS.filter((col) => !colIndex.has(col));
  if (missingColumns.length > 0) {
    const reason = `Faltan columnas requeridas en "${KAORU_SHEET_NAME}" (${excelEntry.path}): ${missingColumns.join(', ')}.`;
    return {
      rows: [],
      missingColumns,
      fatalError: reason,
      detectedExcelPath: excelEntry.path,
      diagnostics: {
        reason,
        expectedFileName: KAORU_EXCEL_FILENAME,
        expectedSheetName: KAORU_SHEET_NAME,
        filesFound,
        xlsxFilesDetected,
        sheetsByFile,
      },
      summary: emptySummary,
    };
  }

  const resolveImageZipObject = buildImageResolver(excelBaseDir);

  const parsedRows: ParsedKaoruRow[] = [];
  let imagesFound = 0;
  let imagesMissingOrInvalid = 0;

  for (let i = 1; i < rawRows.length; i++) {
    const cells = rawRows[i] || [];
    const getCell = (col: (typeof EXPECTED_KAORU_COLUMNS)[number]) =>
      cells[colIndex.get(col)!];

    // Skip completely blank rows
    const hasAnyContent = EXPECTED_KAORU_COLUMNS.some((col) => asTrimmedString(getCell(col)) !== '');
    if (!hasAnyContent) continue;

    const errors: string[] = [];
    const warnings: string[] = [];

    const sourceProductId = asTrimmedString(getCell('id_origen'));
    const name = asTrimmedString(getCell('nombre'));
    const brand = asTrimmedString(getCell('marca')) || undefined;
    const barcode = asTrimmedString(getCell('codigo_barras')) || undefined;
    const duration = asTrimmedString(getCell('duracion')) || undefined;
    const capacity = normalizeCapacity(asTrimmedString(getCell('contenido_ml')));
    const perfumeType = asTrimmedString(getCell('tipo_perfume')) || undefined;
    const category = asTrimmedString(getCell('categoria')) || undefined;

    if (!sourceProductId) errors.push('Falta id_origen.');
    if (!name) errors.push('Falta nombre.');

    const sellingParsed = parseOptionalPositiveNumber(getCell('precio_venta'));
    if (sellingParsed.invalid || sellingParsed.value === undefined) {
      errors.push('precio_venta debe ser un número mayor a 0.');
    }

    const originalParsed = parseOptionalPositiveNumber(getCell('precio_anterior'));
    if (originalParsed.invalid) {
      warnings.push('precio_anterior inválido; se omitirá.');
    }

    const genderRes = normalizeKaoruGender(asTrimmedString(getCell('genero')));
    if (genderRes.warning) warnings.push(genderRes.warning);

    const rawStock = asTrimmedString(getCell('stock'));
    if (rawStock && Number(rawStock) !== 0) {
      warnings.push(`stock en Excel era "${rawStock}"; se importará obligatoriamente en 0 (pendiente de conteo).`);
    }

    // Image validation & extraction from ZIP
    const rawImgPath = asTrimmedString(getCell('imagen'));
    const imgValidation = validateZipImagePath(rawImgPath);
    let imageRelativePath: string | undefined;
    let imageData: ValidatedZipImage | undefined;

    if (imgValidation.status === 'invalid') {
      warnings.push(imgValidation.reason);
      imagesMissingOrInvalid++;
    } else if (imgValidation.status === 'valid') {
      imageRelativePath = imgValidation.normalizedPath;
      const zipObj = resolveImageZipObject(imgValidation.normalizedPath);
      if (!zipObj) {
        warnings.push(`Fotografía no encontrada dentro del ZIP: "${imgValidation.normalizedPath}".`);
        imagesMissingOrInvalid++;
      } else {
        const bytes = await zipObj.async('uint8array');
        if (bytes.byteLength === 0) {
          warnings.push(`Fotografía vacía en ZIP: "${imgValidation.normalizedPath}".`);
          imagesMissingOrInvalid++;
        } else if (bytes.byteLength > MAX_IMPORT_IMAGE_BYTES) {
          warnings.push(
            `Fotografía excede el límite de 5 MB (${(bytes.byteLength / (1024 * 1024)).toFixed(1)} MB): "${imgValidation.normalizedPath}".`
          );
          imagesMissingOrInvalid++;
        } else {
          imageData = {
            relativePath: imgValidation.normalizedPath,
            fileName: imgValidation.fileName,
            mimeType: imgValidation.mimeType,
            sizeBytes: bytes.byteLength,
            bytes,
          };
          imagesFound++;
        }
      }
    }

    parsedRows.push({
      rowNumber: i + 1,
      sourceProductId,
      name,
      brand,
      barcode,
      sellingPrice: sellingParsed.value ?? 0,
      originalPrice: originalParsed.value,
      imageRelativePath,
      imageData,
      duration,
      capacity,
      perfumeType,
      category,
      gender: genderRes.value,
      units: 0,
      errors,
      warnings,
      duplicateStatus: 'new',
    });
  }

  const classified = classifyImportDuplicates(parsedRows, existingInventory);

  const summary = {
    totalRows: classified.length,
    validNew: classified.filter((r) => r.errors.length === 0 && r.duplicateStatus === 'new').length,
    duplicateOrigin: classified.filter((r) => r.duplicateStatus === 'duplicate_origin').length,
    duplicateInZip: classified.filter((r) => r.duplicateStatus === 'duplicate_in_zip').length,
    duplicateBarcode: classified.filter((r) => r.duplicateStatus === 'duplicate_barcode').length,
    similarWarning: classified.filter((r) => r.errors.length === 0 && r.duplicateStatus === 'similar_warning').length,
    invalidRows: classified.filter((r) => r.errors.length > 0).length,
    imagesFound,
    imagesMissingOrInvalid,
  };

  return {
    rows: classified,
    missingColumns: [],
    packageFormat: 'excel',
    detectedExcelPath: excelEntry.path,
    detectedSourcePath: excelEntry.path,
    summary,
  };
}
