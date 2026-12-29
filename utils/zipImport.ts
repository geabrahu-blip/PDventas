import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import type { InventoryItem, Product } from '../types';
import { normalizeText } from './textUtils';

export const KAORU_SOURCE_SYSTEM = 'kaoru-parfums' as const;
export const KAORU_EXCEL_FILENAME = 'catalogo.xlsx';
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

export interface ParsedKaoruZipResult {
  rows: ParsedKaoruRow[];
  missingColumns: string[];
  fatalError?: string;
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
  rawPath?: string
):
  | { status: 'none' }
  | { status: 'valid'; normalizedPath: string; fileName: string; mimeType: string }
  | { status: 'invalid'; reason: string } {
  const trimmed = asTrimmedString(rawPath);
  if (!trimmed) return { status: 'none' };

  if (trimmed.includes('\0')) {
    return { status: 'invalid', reason: 'Ruta de imagen inválida (caracter nulo).' };
  }

  const normalized = trimmed.replace(/\\/g, '/').replace(/^\.\//, '');

  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    return { status: 'invalid', reason: `Ruta absoluta no permitida: "${trimmed}".` };
  }

  const segments = normalized.split('/');
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
    return {
      status: 'invalid',
      reason: `Ruta insegura fuera de imagenes/: "${trimmed}".`,
    };
  }

  if (segments[0].toLowerCase() !== 'imagenes' || segments.length < 2) {
    return {
      status: 'invalid',
      reason: `La imagen debe estar dentro de la carpeta imagenes/: "${trimmed}".`,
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
      summary: emptySummary,
    };
  }

  // Locate catalogo.xlsx at ZIP root (case-insensitive)
  const excelEntry = Object.values(zip.files).find(
    (f) => !f.dir && f.name.replace(/^\.\//, '').toLowerCase() === KAORU_EXCEL_FILENAME
  );
  if (!excelEntry) {
    return {
      rows: [],
      missingColumns: [],
      fatalError: `No se encontró el archivo "${KAORU_EXCEL_FILENAME}" en la raíz del ZIP.`,
      summary: emptySummary,
    };
  }

  let workbook: XLSX.WorkBook;
  try {
    const excelBuffer = await excelEntry.async('arraybuffer');
    workbook = XLSX.read(excelBuffer, { type: 'array' });
  } catch {
    return {
      rows: [],
      missingColumns: [],
      fatalError: `No se pudo leer "${KAORU_EXCEL_FILENAME}". Verifica que sea un archivo Excel válido.`,
      summary: emptySummary,
    };
  }

  const sheet = workbook.Sheets[KAORU_SHEET_NAME];
  if (!sheet) {
    return {
      rows: [],
      missingColumns: [],
      fatalError: `El Excel no contiene la hoja requerida "${KAORU_SHEET_NAME}".`,
      summary: emptySummary,
    };
  }

  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    blankrows: false,
  });

  if (rawRows.length === 0) {
    return {
      rows: [],
      missingColumns: [...EXPECTED_KAORU_COLUMNS],
      fatalError: `La hoja "${KAORU_SHEET_NAME}" está vacía.`,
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
    return {
      rows: [],
      missingColumns,
      fatalError: `Faltan columnas requeridas en "${KAORU_SHEET_NAME}": ${missingColumns.join(', ')}.`,
      summary: emptySummary,
    };
  }

  // Case-insensitive lookup map for files inside imagenes/
  const zipFileByLowerPath = new Map<string, JSZip.JSZipObject>();
  for (const f of Object.values(zip.files)) {
    if (!f.dir) {
      zipFileByLowerPath.set(f.name.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase(), f);
    }
  }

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
      const zipObj = zipFileByLowerPath.get(imgValidation.normalizedPath.toLowerCase());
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
    summary,
  };
}
