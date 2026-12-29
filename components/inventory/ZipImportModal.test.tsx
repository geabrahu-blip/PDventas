// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { ZipImportModal, ZipImportErrorBoundary } from './ZipImportModal';
import { EXPECTED_KAORU_COLUMNS, KAORU_SHEET_NAME } from '../../utils/zipImport';

vi.mock('../../services/firebase', () => ({
  db: {},
  auth: {},
  storage: {},
  secondaryAuth: {},
}));

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'admin-1', name: 'Admin', email: 'admin@pieldivina.com', role: 'admin' },
    isAdmin: true,
  }),
}));

vi.mock('../../context/ToastContext', () => ({
  useToast: () => ({ showToast: vi.fn() }),
}));

vi.mock('../../context/InventoryContext', () => ({
  useInventory: () => ({
    inventory: [
      {
        id: 'inv-1',
        productId: 'prod-1',
        storeId: 'bodega',
        name: 'Existente 1',
        brand: 'Lattafa',
        categoryType: 'Perfumes',
        units: 2,
        priceBs: 100,
        wholesalePrice: 120,
        sellingPrice: 250,
        image: '',
      },
    ],
    isLoading: false,
    updateLocalInventoryItem: vi.fn(),
    updateMultipleLocalInventoryItems: vi.fn(),
    removeLocalInventoryItem: vi.fn(),
    refreshInventory: vi.fn(),
  }),
}));

async function buildTestZipFile(): Promise<File> {
  const aoa: unknown[][] = [
    [...EXPECTED_KAORU_COLUMNS],
    [
      'kaoru-test-1',
      'Khamrah Qahwa',
      'Lattafa',
      '6291108731111',
      320,
      360,
      'imagenes/khamrah.webp',
      '10 horas',
      '100',
      'Eau de Parfum',
      'Dulce',
      'Unisex',
      0,
    ],
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  XLSX.utils.book_append_sheet(wb, ws, KAORU_SHEET_NAME);
  const xlsxBytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });

  const zip = new JSZip();
  zip.file('catalogo.xlsx', xlsxBytes);
  zip.file('imagenes/khamrah.webp', new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]));
  const uint8 = await zip.generateAsync({ type: 'uint8array' });
  const file = new File([uint8], 'kaoru_catalogo.zip', { type: 'application/zip' });
  if (typeof file.arrayBuffer !== 'function') {
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => uint8.buffer.slice(uint8.byteOffset, uint8.byteOffset + uint8.byteLength),
    });
  }
  return file;
}

afterEach(() => {
  cleanup();
});

describe('ZipImportModal — apertura desde Inventario, vista previa, cierre y ErrorBoundary', () => {
  it('1. Al pulsar "Importar ZIP" en Inventory abre el modal sin pantalla blanca y permite cerrarlo', async () => {
    const { default: Inventory } = await import('../../pages/Inventory');
    render(<Inventory />);

    const openBtn = screen.getByRole('button', { name: /Importar ZIP/i });
    fireEvent.click(openBtn);

    expect(
      await screen.findByText(/Importar Perfumes desde ZIP \(Kaoru Parfums\)/i)
    ).toBeTruthy();

    const cancelBtn = screen.getByRole('button', { name: /Cancelar/i });
    fireEvent.click(cancelBtn);

    await waitFor(() => {
      expect(screen.queryByText(/Importar Perfumes desde ZIP \(Kaoru Parfums\)/i)).toBeNull();
    });
  });

  it('2. Permite seleccionar un archivo ZIP, muestra la vista previa y respeta el botón Cancelar', async () => {
    const onClose = vi.fn();
    const onImported = vi.fn();

    render(
      <ZipImportModal
        existingInventory={[]}
        callerUid="admin-1"
        onClose={onClose}
        onImported={onImported}
      />
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toBeTruthy();

    const zipFile = await buildTestZipFile();
    fireEvent.change(fileInput, { target: { files: [zipFile] } });

    expect(await screen.findByText('Khamrah Qahwa')).toBeTruthy();
    expect(screen.getByText(/Bs\. 320\.00/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Confirmar importación \(1\)/i })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Cancelar/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('3. ZipImportErrorBoundary evita pantalla blanca y muestra mensaje comprensible si falla el render', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onClose = vi.fn();

    const BrokenChild = (): React.ReactElement => {
      throw new Error('Fallo simulado al iniciar importador');
    };

    render(
      <ZipImportErrorBoundary onClose={onClose}>
        <BrokenChild />
      </ZipImportErrorBoundary>
    );

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText(/No se pudo abrir el importador ZIP/i)).toBeTruthy();
    expect(screen.getByText(/Fallo simulado al iniciar importador/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Cerrar/i }));
    expect(onClose).toHaveBeenCalledTimes(1);

    consoleSpy.mockRestore();
  });

  it('4. Muestra diagnóstico detallado (archivos, XLSX detectados y hojas) cuando el ZIP no contiene Catalogo_Perfumes', async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['col1'], ['val1']]), 'OtraHoja');
    const xlsxBytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    const zip = new JSZip();
    zip.file('export/mi_archivo.xlsx', xlsxBytes);
    const uint8 = await zip.generateAsync({ type: 'uint8array' });
    const badFile = new File([uint8], 'bad.zip', { type: 'application/zip' });
    if (typeof badFile.arrayBuffer !== 'function') {
      Object.defineProperty(badFile, 'arrayBuffer', {
        value: async () => uint8.buffer.slice(uint8.byteOffset, uint8.byteOffset + uint8.byteLength),
      });
    }

    render(
      <ZipImportModal
        existingInventory={[]}
        callerUid="admin-1"
        onClose={vi.fn()}
        onImported={vi.fn()}
      />
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [badFile] } });

    expect(await screen.findByText(/No se pudo procesar el archivo ZIP/i)).toBeTruthy();
    expect(screen.getByText(/Archivos XLSX detectados:/i)).toBeTruthy();
    expect(screen.getByText(/export\/mi_archivo\.xlsx: OtraHoja/i)).toBeTruthy();
  });

  it('5. Permite seleccionar un ZIP JSON (products.json + manifest.json + images/) y muestra la vista previa', async () => {
    const zip = new JSZip();
    zip.file(
      'manifest.json',
      JSON.stringify({
        format: 'kaoru-vorazlive-selective',
        formatVersion: '1.0',
        productCount: 1,
        imageCount: 1,
      })
    );
    zip.file(
      'products.json',
      JSON.stringify([
        {
          sourceSystem: 'kaoru',
          sourceProductId: 'IIX9KfMZyOghpF1ahgqt',
          name: 'ASAD POLAR',
          brand: 'Lattafa',
          category: 'Árabe',
          perfumeType: 'Eau De Parfum',
          capacity: '100ml',
          gender: 'Varón',
          duration: '7-9 horas',
          barcode: '6298043161992',
          sellingPrice: 519,
          precioAnterior: 586.47,
          image: 'images/IIX9KfMZyOghpF1ahgqt.webp',
          stock: 0,
        },
      ])
    );
    zip.file('images/IIX9KfMZyOghpF1ahgqt.webp', new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]));
    const uint8 = await zip.generateAsync({ type: 'uint8array' });
    const jsonZipFile = new File([uint8], 'kaoru-seleccion-vorazlive-20261229-1009.zip', {
      type: 'application/zip',
    });
    if (typeof jsonZipFile.arrayBuffer !== 'function') {
      Object.defineProperty(jsonZipFile, 'arrayBuffer', {
        value: async () => uint8.buffer.slice(uint8.byteOffset, uint8.byteOffset + uint8.byteLength),
      });
    }

    render(
      <ZipImportModal
        existingInventory={[]}
        callerUid="admin-1"
        onClose={vi.fn()}
        onImported={vi.fn()}
      />
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [jsonZipFile] } });

    expect(await screen.findByText('ASAD POLAR')).toBeTruthy();
    expect(screen.getByText(/Formato JSON detectado/i)).toBeTruthy();
    expect(screen.getByText(/kaoru-vorazlive-selective/i)).toBeTruthy();
    expect(screen.getByText(/Bs\. 519\.00/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Confirmar importación \(1\)/i })).toBeTruthy();
  });
});
