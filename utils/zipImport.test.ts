import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  EXPECTED_KAORU_COLUMNS,
  KAORU_SHEET_NAME,
  KAORU_SOURCE_SYSTEM,
  parseKaoruCatalogZip,
  validateZipImagePath,
} from './zipImport';

async function buildTestZip(
  rows: Record<string, unknown>[],
  images: Record<string, Uint8Array> = {},
  sheetName: string = KAORU_SHEET_NAME
): Promise<Uint8Array> {
  const aoa: unknown[][] = [
    [...EXPECTED_KAORU_COLUMNS],
    ...rows.map((r) => EXPECTED_KAORU_COLUMNS.map((col) => r[col] ?? '')),
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  const xlsxBytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });

  const zip = new JSZip();
  zip.file('catalogo.xlsx', xlsxBytes);
  for (const [imgPath, bytes] of Object.entries(images)) {
    zip.file(imgPath, bytes);
  }
  return zip.generateAsync({ type: 'uint8array' });
}

describe('zipImport — lectura ZIP/Excel, validación de rutas y detección de duplicados', () => {
  it('lee catalogo.xlsx (Catalogo_Perfumes), conserva todos los campos sin mezclar tipo_perfume y categoria, y fuerza stock 0', async () => {
    const fakeWebp = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]);
    const zipBytes = await buildTestZip(
      [
        {
          id_origen: 'kaoru-001',
          nombre: 'Khamrah Qahwa',
          marca: 'Lattafa',
          codigo_barras: '6291108737194',
          precio_venta: 320,
          precio_anterior: 360,
          imagen: 'imagenes/khamrah.webp',
          duracion: '8-10 horas',
          contenido_ml: '100',
          tipo_perfume: 'Eau de Parfum',
          categoria: 'Árabe Dulce',
          genero: 'Unisex',
          stock: 5, // debe forzarse a 0 con advertencia
        },
        {
          id_origen: 'kaoru-002',
          nombre: 'Yara Moi',
          marca: 'Lattafa',
          codigo_barras: '', // opcional
          precio_venta: 280,
          precio_anterior: '', // opcional
          imagen: '', // opcional
          duracion: '',
          contenido_ml: '100 ml',
          tipo_perfume: 'EDP',
          categoria: 'Femenino Floral',
          genero: 'mujer',
          stock: 0,
        },
      ],
      { 'imagenes/khamrah.webp': fakeWebp }
    );

    const parsed = await parseKaoruCatalogZip(zipBytes, []);
    expect(parsed.fatalError).toBeUndefined();
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.summary.validNew).toBe(2);
    expect(parsed.summary.imagesFound).toBe(1);

    const first = parsed.rows[0];
    expect(first).toMatchObject({
      sourceProductId: 'kaoru-001',
      name: 'Khamrah Qahwa',
      brand: 'Lattafa',
      barcode: '6291108737194',
      sellingPrice: 320,
      originalPrice: 360,
      duration: '8-10 horas',
      capacity: '100 ml',
      perfumeType: 'Eau de Parfum',
      category: 'Árabe Dulce',
      gender: 'Unisex',
      units: 0,
      duplicateStatus: 'new',
    });
    expect(first.imageData?.mimeType).toBe('image/webp');
    expect(first.warnings.some((w) => w.includes('se importará obligatoriamente en 0'))).toBe(true);

    const second = parsed.rows[1];
    expect(second.barcode).toBeUndefined();
    expect(second.originalPrice).toBeUndefined();
    expect(second.imageData).toBeUndefined();
    expect(second.gender).toBe('Mujer');
    expect(second.perfumeType).toBe('EDP');
    expect(second.category).toBe('Femenino Floral');
  });

  it('bloquea rutas de imagen inseguras fuera de imagenes/ o formatos no soportados', () => {
    expect(validateZipImagePath('../secret.jpg').status).toBe('invalid');
    expect(validateZipImagePath('imagenes/../secret.jpg').status).toBe('invalid');
    expect(validateZipImagePath('/etc/passwd.png').status).toBe('invalid');
    expect(validateZipImagePath('fotos/perfume.jpg').status).toBe('invalid');
    expect(validateZipImagePath('imagenes/script.exe').status).toBe('invalid');
    expect(validateZipImagePath('imagenes/perfume.webp')).toMatchObject({
      status: 'valid',
      normalizedPath: 'imagenes/perfume.webp',
      mimeType: 'image/webp',
    });
    expect(validateZipImagePath('')).toEqual({ status: 'none' });
  });

  it('aplica prioridad de duplicados: 1) id_origen, 2) codigo_barras, 3) similitud (solo advertencia, sin fusión)', async () => {
    const zipBytes = await buildTestZip([
      {
        id_origen: 'k-existing',
        nombre: 'Perfume Ya Importado',
        marca: 'Lattafa',
        codigo_barras: '',
        precio_venta: 300,
        stock: 0,
      },
      {
        id_origen: 'k-new-barcode',
        nombre: 'Perfume Con Código Repetido',
        marca: 'Armaf',
        codigo_barras: '777888999',
        precio_venta: 310,
        stock: 0,
      },
      {
        id_origen: 'k-similar',
        nombre: 'Club de Nuit Intense',
        marca: 'Armaf',
        contenido_ml: '105 ml',
        precio_venta: 340,
        stock: 0,
      },
      {
        id_origen: 'k-brand-new',
        nombre: 'Perfume Totalmente Nuevo',
        marca: 'Afnan',
        contenido_ml: '100 ml',
        precio_venta: 290,
        stock: 0,
      },
    ]);

    const existingInventory = [
      {
        id: 'inv-1',
        name: 'Perfume Ya Importado',
        brand: 'Lattafa',
        sourceSystem: KAORU_SOURCE_SYSTEM,
        sourceProductId: 'k-existing',
      },
      {
        id: 'inv-2',
        name: 'Producto Existente CB',
        brand: 'Armaf',
        barcode: '777888999',
      },
      {
        id: 'inv-3',
        name: 'Club de Nuit Intense ',
        brand: 'armaf',
        capacity: '105 ml',
      },
    ];

    const parsed = await parseKaoruCatalogZip(zipBytes, existingInventory);
    expect(parsed.rows.map((r) => r.duplicateStatus)).toEqual([
      'duplicate_origin',
      'duplicate_barcode',
      'similar_warning',
      'new',
    ]);
    expect(parsed.summary.duplicateOrigin).toBe(1);
    expect(parsed.summary.duplicateBarcode).toBe(1);
    expect(parsed.summary.similarWarning).toBe(1);
    expect(parsed.summary.validNew).toBe(1);
  });

  it('detecta Excel y carpeta imagenes/ dentro de una carpeta contenedora y con mayúsculas/minúsculas', async () => {
    const fakeWebp = new Uint8Array([82, 73, 70, 70, 9, 8, 7, 6]);
    const aoa: unknown[][] = [
      [...EXPECTED_KAORU_COLUMNS],
      [
        'kaoru-folder-1',
        'Yara Tous',
        'Lattafa',
        '',
        295,
        '',
        'imagenes/yara.webp',
        '8 horas',
        '100',
        'Eau de Parfum',
        'Tropical',
        'Mujer',
        0,
      ],
    ];
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    XLSX.utils.book_append_sheet(wb, ws, KAORU_SHEET_NAME);
    const xlsxBytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });

    const zip = new JSZip();
    zip.file('kaoru-seleccion-vorazlive-20261229-1009/CATALOGO.XLSX', xlsxBytes);
    zip.file('kaoru-seleccion-vorazlive-20261229-1009/imagenes/yara.webp', fakeWebp);
    zip.file('__MACOSX/._CATALOGO.XLSX', new Uint8Array([1, 2]));
    const zipBytes = await zip.generateAsync({ type: 'uint8array' });

    const parsed = await parseKaoruCatalogZip(zipBytes, []);
    expect(parsed.fatalError).toBeUndefined();
    expect(parsed.detectedExcelPath).toBe('kaoru-seleccion-vorazlive-20261229-1009/CATALOGO.XLSX');
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].name).toBe('Yara Tous');
    expect(parsed.rows[0].imageData?.fileName).toBe('yara.webp');
    expect(parsed.summary.imagesFound).toBe(1);
  });

  it('acepta nombre alternativo de archivo XLSX cuando es el único Excel válido con hoja Catalogo_Perfumes', async () => {
    const fakeJpg = new Uint8Array([255, 216, 255, 224, 1, 2]);
    const aoa: unknown[][] = [
      [...EXPECTED_KAORU_COLUMNS],
      [
        'kaoru-alt-1',
        'Asad Zanzibar',
        'Lattafa',
        '6291108732222',
        310,
        340,
        'imagenes/asad.jpg',
        '9 horas',
        '100',
        'Eau de Parfum',
        'Fresco',
        'Varón',
        0,
      ],
    ];
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    XLSX.utils.book_append_sheet(wb, ws, KAORU_SHEET_NAME);
    const xlsxBytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });

    const zip = new JSZip();
    zip.file('kaoru-seleccion-vorazlive-20261229-1009.xlsx', xlsxBytes);
    zip.file('imagenes/asad.jpg', fakeJpg);
    const zipBytes = await zip.generateAsync({ type: 'uint8array' });

    const parsed = await parseKaoruCatalogZip(zipBytes, []);
    expect(parsed.fatalError).toBeUndefined();
    expect(parsed.detectedExcelPath).toBe('kaoru-seleccion-vorazlive-20261229-1009.xlsx');
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].imageData?.mimeType).toBe('image/jpeg');
  });

  it('rechaza con error claro y diagnóstico si hay múltiples Excel válidos con hoja Catalogo_Perfumes', async () => {
    const aoa: unknown[][] = [
      [...EXPECTED_KAORU_COLUMNS],
      ['id-1', 'Perfume 1', 'Marca', '', 200, '', '', '', '', '', '', '', 0],
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), KAORU_SHEET_NAME);
    const xlsxBytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });

    const zip = new JSZip();
    zip.file('catalogo.xlsx', xlsxBytes);
    zip.file('subcarpeta/otro_catalogo.xlsx', xlsxBytes);
    const zipBytes = await zip.generateAsync({ type: 'uint8array' });

    const parsed = await parseKaoruCatalogZip(zipBytes, []);
    expect(parsed.fatalError).toMatch(/2 archivos Excel/i);
    expect(parsed.diagnostics?.xlsxFilesDetected).toEqual([
      'catalogo.xlsx',
      'subcarpeta/otro_catalogo.xlsx',
    ]);
    expect(parsed.diagnostics?.expectedSheetName).toBe(KAORU_SHEET_NAME);
  });

  it('rechaza hoja incorrecta devolviendo archivos encontrados, XLSX detectados y hojas disponibles', async () => {
    const zipBytes = await buildTestZip(
      [{ id_origen: 'k-1', nombre: 'A', precio_venta: 100, stock: 0 }],
      {},
      'Hoja_Equivocada'
    );

    const parsed = await parseKaoruCatalogZip(zipBytes, []);
    expect(parsed.fatalError).toMatch(/Catalogo_Perfumes/);
    expect(parsed.diagnostics).toMatchObject({
      expectedSheetName: KAORU_SHEET_NAME,
      xlsxFilesDetected: ['catalogo.xlsx'],
      sheetsByFile: { 'catalogo.xlsx': ['Hoja_Equivocada'] },
      filesFound: ['catalogo.xlsx'],
    });
  });

  it('mantiene bloqueo contra rutas inseguras (Zip Slip) incluso con carpeta contenedora', async () => {
    const aoa: unknown[][] = [
      [...EXPECTED_KAORU_COLUMNS],
      [
        'k-unsafe-1',
        'Perfume Ruta Insegura',
        'Marca',
        '',
        250,
        '',
        'imagenes/../../secret.jpg',
        '',
        '100',
        'EDP',
        'Amaderado',
        'Unisex',
        0,
      ],
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), KAORU_SHEET_NAME);
    const xlsxBytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });

    const zip = new JSZip();
    zip.file('export/catalogo.xlsx', xlsxBytes);
    zip.file('secret.jpg', new Uint8Array([1, 2, 3]));
    const zipBytes = await zip.generateAsync({ type: 'uint8array' });

    const parsed = await parseKaoruCatalogZip(zipBytes, []);
    expect(parsed.fatalError).toBeUndefined();
    expect(parsed.rows[0].imageData).toBeUndefined();
    expect(parsed.rows[0].warnings.some((w) => /insegura/i.test(w))).toBe(true);
    expect(parsed.summary.imagesMissingOrInvalid).toBe(1);
  });

  it('lee el formato JSON actual de Kaoru (products.json + manifest.json + images/), conserva categoría y tipo separados, y soporta productos con y sin foto', async () => {
    const fakeWebp = new Uint8Array([82, 73, 70, 70, 5, 6, 7, 8]);
    const manifest = {
      format: 'kaoru-vorazlive-selective',
      formatVersion: '1.0',
      exportedAt: '2026-12-29T14:09:03.938Z',
      sourceSystem: 'kaoru',
      sourceProject: 'inventario-perfumes',
      productCount: 2,
      imageCount: 1,
      productIds: ['BX2gPjJ35vysfHXwNwPp', 'NOIMG12345'],
    };
    const products = [
      {
        sourceSystem: 'kaoru',
        sourceProductId: 'BX2gPjJ35vysfHXwNwPp',
        name: 'club de nuit intense man',
        brand: 'ARMAF',
        category: 'Árabe',
        perfumeType: 'Eau De Parfum',
        capacity: '200ml',
        gender: 'Varón',
        duration: '9-11 horas',
        barcode: '6294015131024',
        sellingPrice: 699,
        precioAnterior: 789.87,
        image: 'images/BX2gPjJ35vysfHXwNwPp.webp',
        stock: 0,
      },
      {
        sourceSystem: 'kaoru',
        sourceProductId: 'NOIMG12345',
        name: 'BORN IN ROMA INTENSE',
        brand: 'VALENTINO UOMO',
        category: 'Diseñador',
        perfumeType: 'Eau De Parfum',
        capacity: '100ml',
        gender: 'Varón',
        sellingPrice: 1689,
        stock: 3, // debe forzarse a 0 con advertencia
      },
    ];

    const zip = new JSZip();
    zip.file('manifest.json', JSON.stringify(manifest));
    zip.file('products.json', JSON.stringify(products));
    zip.file('images/BX2gPjJ35vysfHXwNwPp.webp', fakeWebp);
    const zipBytes = await zip.generateAsync({ type: 'uint8array' });

    const parsed = await parseKaoruCatalogZip(zipBytes, []);
    expect(parsed.fatalError).toBeUndefined();
    expect(parsed.packageFormat).toBe('json');
    expect(parsed.manifestInfo).toMatchObject({
      format: 'kaoru-vorazlive-selective',
      formatVersion: '1.0',
      productCount: 2,
      imageCount: 1,
    });
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.summary.validNew).toBe(2);
    expect(parsed.summary.imagesFound).toBe(1);

    expect(parsed.rows[0]).toMatchObject({
      sourceProductId: 'BX2gPjJ35vysfHXwNwPp',
      name: 'club de nuit intense man',
      brand: 'ARMAF',
      category: 'Árabe',
      perfumeType: 'Eau De Parfum',
      capacity: '200ml',
      gender: 'Varón',
      duration: '9-11 horas',
      barcode: '6294015131024',
      sellingPrice: 699,
      originalPrice: 789.87,
      units: 0,
      duplicateStatus: 'new',
    });
    expect(parsed.rows[0].imageData?.mimeType).toBe('image/webp');
    expect(parsed.rows[0].imageData?.fileName).toBe('BX2gPjJ35vysfHXwNwPp.webp');

    expect(parsed.rows[1]).toMatchObject({
      sourceProductId: 'NOIMG12345',
      category: 'Diseñador',
      perfumeType: 'Eau De Parfum',
      units: 0,
    });
    expect(parsed.rows[1].imageData).toBeUndefined();
    expect(parsed.rows[1].barcode).toBeUndefined();
    expect(parsed.rows[1].duration).toBeUndefined();
    expect(parsed.rows[1].warnings.some((w) => w.includes('se importará obligatoriamente en 0'))).toBe(true);
  });

  it('en formato JSON detecta duplicados en segunda importación y bloquea rutas inseguras o URLs externas', async () => {
    const products = [
      {
        sourceProductId: 'BX2gPjJ35vysfHXwNwPp',
        name: 'club de nuit intense man',
        brand: 'ARMAF',
        sellingPrice: 699,
        image: 'images/BX2gPjJ35vysfHXwNwPp.webp',
        stock: 0,
      },
      {
        sourceProductId: 'UNSAFE-1',
        name: 'Perfume URL externa',
        brand: 'Test',
        sellingPrice: 300,
        image: 'https://storage.googleapis.com/kaoru/foto.webp',
        stock: 0,
      },
      {
        sourceProductId: 'UNSAFE-2',
        name: 'Perfume Zip Slip',
        brand: 'Test',
        sellingPrice: 300,
        image: 'images/../../etc/passwd.png',
        stock: 0,
      },
    ];

    const zip = new JSZip();
    zip.file('products.json', JSON.stringify(products));
    zip.file('images/BX2gPjJ35vysfHXwNwPp.webp', new Uint8Array([1, 2, 3, 4]));
    const zipBytes = await zip.generateAsync({ type: 'uint8array' });

    const existingInventory = [
      {
        id: 'inv-already-imported',
        name: 'club de nuit intense man',
        brand: 'ARMAF',
        sourceSystem: KAORU_SOURCE_SYSTEM,
        sourceProductId: 'BX2gPjJ35vysfHXwNwPp',
      },
    ];

    const parsed = await parseKaoruCatalogZip(zipBytes, existingInventory);
    expect(parsed.fatalError).toBeUndefined();
    expect(parsed.rows[0].duplicateStatus).toBe('duplicate_origin');
    expect(parsed.rows[1].imageData).toBeUndefined();
    expect(parsed.rows[1].warnings.some((w) => /no permitida/i.test(w))).toBe(true);
    expect(parsed.rows[2].imageData).toBeUndefined();
    expect(parsed.rows[2].warnings.some((w) => /insegura/i.test(w))).toBe(true);
    expect(parsed.summary.duplicateOrigin).toBe(1);
    expect(parsed.summary.imagesMissingOrInvalid).toBe(2);
  });
});
