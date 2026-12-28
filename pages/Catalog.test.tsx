import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor, within } from '@testing-library/react';
import Catalog from './Catalog';
import { ToastProvider } from '../context/ToastContext';
import type { PublicCatalogItem } from '../types';

type SnapshotCallback = (
  items: PublicCatalogItem[],
  meta: { fromCache: boolean; hasPendingWrites: boolean }
) => void;
type ErrorCallback = (error: Error) => void;

let latestOnData: SnapshotCallback | null = null;
let latestOnError: ErrorCallback | null = null;
const mockUnsubscribe = vi.fn();
const mockSubscribe = vi.fn((onData: SnapshotCallback, onError?: ErrorCallback) => {
  latestOnData = onData;
  latestOnError = onError || null;
  return mockUnsubscribe;
});
const mockGetCatalogConfig = vi.fn();
const mockGetPublicCatalogItemsByIds = vi.fn();
const mockLocalforageGet = vi.fn();
const mockLocalforageSet = vi.fn();

vi.mock('../services/db', () => ({
  subscribePublicCatalogItems: (onData: SnapshotCallback, onError?: ErrorCallback) =>
    mockSubscribe(onData, onError),
  getCatalogConfig: () => mockGetCatalogConfig(),
  getPublicCatalogItemsByIds: (ids: string[]) => mockGetPublicCatalogItemsByIds(ids),
}));

vi.mock('localforage', () => ({
  default: {
    getItem: (...args: unknown[]) => mockLocalforageGet(...args),
    setItem: (...args: unknown[]) => mockLocalforageSet(...args),
  },
}));

const makeProduct = (overrides: Partial<PublicCatalogItem> = {}): PublicCatalogItem => ({
  id: 'p-1',
  productId: 'prod-1',
  storeId: 'bodega',
  units: 2,
  name: 'Serum Hidratante',
  brand: 'cerave ',
  category: 'Hidratación',
  gender: 'Unisex',
  capacity: '30 ml',
  categoryType: 'Skincare',
  image: '',
  sellingPrice: 120,
  ...overrides,
});

const renderCatalog = () =>
  render(
    <ToastProvider>
      <Catalog />
    </ToastProvider>
  );

describe('Catalog.tsx — tiempo real, marcas, búsqueda, modal, carrito y paginación', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    latestOnData = null;
    latestOnError = null;
    mockLocalforageGet.mockResolvedValue(null);
    mockLocalforageSet.mockResolvedValue(undefined);
    mockGetCatalogConfig.mockResolvedValue({
      featuredBrands: ['cerave', 'dr althea', 'medicube', 'isdin', 'sesderma'],
    });
    mockGetPublicCatalogItemsByIds.mockResolvedValue(new Map());
  });

  it('crea una sola suscripción onSnapshot y ejecuta unsubscribe al desmontar (incluso en montajes repetidos)', async () => {
    const first = renderCatalog();
    expect(mockSubscribe).toHaveBeenCalledTimes(1);

    act(() => {
      latestOnData?.([makeProduct({ id: 'p-1', units: 2 })], {
        fromCache: false,
        hasPendingWrites: false,
      });
    });

    first.unmount();
    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);

    const second = renderCatalog();
    expect(mockSubscribe).toHaveBeenCalledTimes(2);
    second.unmount();
    expect(mockUnsubscribe).toHaveBeenCalledTimes(2);
  });

  it('muestra marcas destacadas con espacios finales (cerave, dr althea, medicube, isdin, sesderma)', async () => {
    renderCatalog();

    act(() => {
      latestOnData?.(
        [
          makeProduct({ id: 'c1', name: 'Loción CeraVe', brand: 'cerave ', units: 1 }),
          makeProduct({ id: 'd1', name: 'Crema 345', brand: 'dr althea ', units: 2 }),
          makeProduct({ id: 'm1', name: 'PDRN Pink', brand: 'medicube ', units: 3 }),
          makeProduct({ id: 'i1', name: 'Fusion Water', brand: 'Isdin ', units: 4 }),
          makeProduct({ id: 's1', name: 'Retisil', brand: 'sesderma ', units: 5 }),
        ],
        { fromCache: false, hasPendingWrites: false }
      );
    });

    await waitFor(() => {
      expect(screen.getByText('✨ Novedades en cerave')).toBeInTheDocument();
      expect(screen.getByText('✨ Novedades en dr althea')).toBeInTheDocument();
      expect(screen.getByText('✨ Novedades en medicube')).toBeInTheDocument();
      expect(screen.getByText('✨ Novedades en isdin')).toBeInTheDocument();
      expect(screen.getByText('✨ Novedades en sesderma')).toBeInTheDocument();
    });
  });

  it('actualiza en tiempo real transiciones 2->1, 1->0 y 0->1 con el catálogo abierto y notifica en modal y carrito', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    renderCatalog();

    const initialProd = makeProduct({ id: 'live-1', name: 'Crema Viva', units: 2, sellingPrice: 100 });
    act(() => {
      latestOnData?.([initialProd], { fromCache: false, hasPendingWrites: false });
    });

    // Abrir "Ver todos" para ver la tarjeta única en grilla
    const viewAllButtons = await screen.findAllByText('Ver todos');
    fireEvent.click(viewAllButtons[0]);
    expect(screen.getByText('Crema Viva')).toBeInTheDocument();

    // Añadir 1 unidad al carrito y abrir modal
    fireEvent.click(screen.getByRole('button', { name: 'Añadir' }));
    fireEvent.click(screen.getByText('Crema Viva'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    // Transición 2 -> 1: sigue visible y disponible en modal
    act(() => {
      latestOnData?.([{ ...initialProd, units: 1 }], {
        fromCache: false,
        hasPendingWrites: false,
      });
    });
    expect(screen.queryByText(/se agotó/i)).not.toBeInTheDocument();

    // Transición 1 -> 0 (venta desde otro dispositivo): desaparece de public_catalog
    act(() => {
      latestOnData?.([], { fromCache: false, hasPendingWrites: false });
    });

    await waitFor(() => {
      const dialog = screen.getByRole('dialog');
      expect(
        within(dialog).getByText('Este producto se agotó y ya no está disponible.')
      ).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: 'Producto agotado' })).toBeDisabled();
    });

    // Cerrar modal y abrir carrito: debe advertir y bloquear checkout
    fireEvent.click(screen.getByRole('button', { name: 'Volver al catálogo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Abrir carrito de compras' }));
    expect(screen.getByText('Agotado — retíralo del carrito')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pedir por WhatsApp/i })).toBeDisabled();
    expect(openSpy).not.toHaveBeenCalled();

    // Transición 0 -> 1 (reposición desde inventario): reaparece automáticamente
    act(() => {
      latestOnData?.([{ ...initialProd, units: 1 }], {
        fromCache: false,
        hasPendingWrites: false,
      });
    });

    await waitFor(() => {
      expect(screen.queryByText('Agotado — retíralo del carrito')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Pedir por WhatsApp/i })).not.toBeDisabled();
    });

    // Revalidación previa al checkout: si en servidor se agotó justo antes del clic, bloquea WhatsApp
    mockGetPublicCatalogItemsByIds.mockResolvedValueOnce(new Map([['live-1', null]]));
    fireEvent.click(screen.getByRole('button', { name: /Pedir por WhatsApp/i }));
    await waitFor(() => {
      expect(mockGetPublicCatalogItemsByIds).toHaveBeenCalledWith(['live-1']);
    });
    expect(openSpy).not.toHaveBeenCalled();
    openSpy.mockRestore();
  });

  it('permite búsqueda multi-palabra, preserva productos con distinto id e igual nombre, y pagina todo el catálogo sin omisiones', async () => {
    renderCatalog();

    // 30 productos disponibles (incluyendo 2 con igual nombre/marca/capacidad pero distinto id/precio)
    const thirtyProducts: PublicCatalogItem[] = [
      makeProduct({
        id: 'dup-a',
        name: 'Glutathione Niacinamide',
        brand: 'aplb ',
        capacity: '40 ml',
        sellingPrice: 250,
        units: 3,
      }),
      makeProduct({
        id: 'dup-b',
        name: 'Glutathione Niacinamide',
        brand: 'aplb ',
        capacity: '40 ml',
        sellingPrice: 230,
        units: 2,
      }),
      ...Array.from({ length: 28 }, (_, idx) =>
        makeProduct({
          id: `item-${idx + 1}`,
          name: `Producto Catálogo ${idx + 1}`,
          brand: 'MarcaTest',
          units: 1,
        })
      ),
    ];

    act(() => {
      latestOnData?.(thirtyProducts, { fromCache: false, hasPendingWrites: false });
    });

    const viewAllButtons = await screen.findAllByText('Ver todos');
    fireEvent.click(viewAllButtons[0]);

    // Primera página: 24 ítems + botón Cargar más
    expect(screen.getAllByRole('button', { name: 'Añadir' })).toHaveLength(24);
    expect(screen.getByText('Bs. 250.00')).toBeInTheDocument();
    expect(screen.getByText('Bs. 230.00')).toBeInTheDocument();

    // Cargar más: deben mostrarse los 30 productos completos
    fireEvent.click(screen.getByRole('button', { name: 'Cargar más' }));
    expect(screen.getAllByRole('button', { name: 'Añadir' })).toHaveLength(30);
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();

    // Búsqueda multi-palabra: "aplb glutathione"
    fireEvent.click(screen.getByRole('button', { name: 'Buscar cosméticos' }));
    const searchInput = screen.getByPlaceholderText('Buscar cosméticos o marcas...');
    fireEvent.change(searchInput, { target: { value: 'aplb glutathione' } });

    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Añadir' })).toHaveLength(2);
    });
  });

  it('muestra error de conexión visible incluso si había datos previos en caché localforage', async () => {
    mockLocalforageGet.mockResolvedValueOnce({
      items: [makeProduct({ id: 'cached-1', name: 'Producto Cacheado', units: 2 })],
      featuredBrands: [],
      updatedAt: Date.now() - 60000,
    });

    renderCatalog();

    await waitFor(() => {
      expect(screen.getAllByText('Producto Cacheado').length).toBeGreaterThan(0);
    });

    act(() => {
      latestOnError?.(new Error('Sin conexión a Firestore'));
    });

    await waitFor(() => {
      expect(
        screen.getByText(/No se pudo sincronizar el catálogo en tiempo real/i)
      ).toBeInTheDocument();
    });
  });

  it('oculta decants en el catálogo público: muestra perfumes con units >= 1 solo como sellados y oculta los de units = 0 aunque tengan decants', async () => {
    renderCatalog();

    act(() => {
      latestOnData?.(
        [
          makeProduct({
            id: 'perf-sealed',
            name: 'Khamrah Sellado',
            brand: 'Lattafa',
            categoryType: 'Perfumes',
            units: 2,
            sellingPrice: 320,
            hasDecants: true,
            decant5mlEnabled: true,
            decants5ml: 5,
            decant5mlPrice: 40,
            decant10mlEnabled: true,
            decants10ml: 3,
            decant10mlPrice: 75,
          }),
          makeProduct({
            id: 'perf-decants-only',
            name: 'Solo Decant Oculto',
            brand: 'Lattafa',
            categoryType: 'Perfumes',
            units: 0,
            sellingPrice: 300,
            hasDecants: true,
            decant5mlEnabled: true,
            decants5ml: 4,
            decant5mlPrice: 40,
          }),
        ],
        { fromCache: false, hasPendingWrites: false }
      );
    });

    const viewAllButtons = await screen.findAllByText('Ver todos');
    fireEvent.click(viewAllButtons[0]);

    // El perfume con units >= 1 aparece solo como sellado, sin etiquetas ni precios de decants
    expect(screen.getByText('Khamrah Sellado')).toBeInTheDocument();
    expect(screen.queryByText('Solo Decant Oculto')).not.toBeInTheDocument();
    expect(screen.queryByText(/5ml/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/10ml/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Solo decants/i)).not.toBeInTheDocument();

    // Al abrir el detalle tampoco muestra decants ni botones de consulta de decants
    fireEvent.click(screen.getByText('Khamrah Sellado'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByText(/Decant/i)).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /Añadir al carrito/i })).toBeInTheDocument();
  });
});
