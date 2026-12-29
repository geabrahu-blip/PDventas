import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import SalesReport from './SalesReport';
import Layout from '../components/Layout';
import { ToastProvider } from '../context/ToastContext';
import type { InventoryItem, Sale, User } from '../types';

const mockGetSales = vi.fn();
const mockCancelSale = vi.fn();
const mockLogout = vi.fn();

let mockAuthState: {
  user: User | null;
  isAdmin: boolean;
  loading: boolean;
  logout: () => void;
} = {
  user: { id: 'admin-1', name: 'Admin', role: 'admin', email: 'admin@pieldivina.com' },
  isAdmin: true,
  loading: false,
  logout: mockLogout,
};

vi.mock('../services/db', () => ({
  getSales: (...args: unknown[]) => mockGetSales(...args),
  cancelSale: (...args: unknown[]) => mockCancelSale(...args),
}));

vi.mock('../context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useAuth: () => mockAuthState,
}));

const mockInventory: InventoryItem[] = [
  {
    id: 'perf-1',
    productId: 'p-perf-1',
    storeId: 'bodega',
    units: 5,
    name: 'Khamrah',
    brand: 'Lattafa',
    categoryType: 'Perfumes',
    category: 'EDP',
    image: '',
    priceBs: 0,
    wholesalePrice: 0,
    sellingPrice: 320,
  },
  {
    id: 'sk-1',
    productId: 'p-sk-1',
    storeId: 'bodega',
    units: 10,
    name: 'Serum Sin Cat',
    brand: 'CeraVe',
    categoryType: 'Skincare',
    image: '',
    priceBs: 80,
    wholesalePrice: 100,
    sellingPrice: 180,
  },
];

vi.mock('../context/InventoryContext', () => ({
  InventoryProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useInventory: () => ({
    inventory: mockInventory,
    refreshInventory: vi.fn(),
  }),
}));

const adminSalesToday: Sale[] = [
  {
    id: 'sale-today-1',
    storeId: 'bodega',
    userId: 'admin-1',
    userName: 'Admin',
    clientName: 'Cliente Hoy',
    date: '2026-12-28T14:00:00.000Z',
    status: 'PAID',
    paymentMethod: 'Cash',
    subtotal: 660,
    total: 660,
    items: [
      {
        productId: 'perf-1',
        name: 'Khamrah',
        quantity: 1,
        price: 320,
        subtotal: 320,
        variationType: 'sealed',
        categoryType: 'Perfumes',
      },
      {
        productId: 'perf-1',
        name: 'Khamrah (Decant 5ml)',
        quantity: 4,
        price: 40,
        subtotal: 160,
        variationType: '5ml',
        categoryType: 'Perfumes',
      },
      {
        productId: 'sk-1',
        name: 'Serum Sin Cat',
        quantity: 1,
        price: 180,
        subtotal: 180,
        categoryType: 'Skincare',
      },
    ],
  },
];

const sellerSalesToday: Sale[] = [
  {
    id: 'sale-seller-1',
    storeId: 'bodega',
    userId: 'seller-1',
    userName: 'Vendedor',
    clientName: 'Cliente Vendedor',
    date: '2026-12-28T15:00:00.000Z',
    status: 'PAID',
    paymentMethod: 'Cash',
    subtotal: 320,
    total: 320,
    items: [
      {
        productId: 'perf-1',
        name: 'Khamrah',
        quantity: 1,
        price: 320,
        subtotal: 320,
        variationType: 'sealed',
        categoryType: 'Perfumes',
      },
    ],
  },
];

const yesterdaySales: Sale[] = [
  {
    id: 'sale-ayer-1',
    storeId: 'bodega',
    userId: 'admin-1',
    userName: 'Admin',
    clientName: 'Cliente Ayer',
    date: '2026-12-27T14:00:00.000Z',
    status: 'PAID',
    paymentMethod: 'QR',
    subtotal: 540,
    total: 540,
    items: [
      {
        productId: 'sk-1',
        name: 'Serum Sin Cat',
        quantity: 3,
        price: 180,
        subtotal: 540,
        categoryType: 'Skincare',
      },
    ],
  },
];

describe('SalesReport — Reportes generales y estadísticas nuevas exclusivas de admin', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState = {
      user: { id: 'admin-1', name: 'Admin', role: 'admin', email: 'admin@pieldivina.com' },
      isAdmin: true,
      loading: false,
      logout: mockLogout,
    };
    mockGetSales.mockResolvedValue(adminSalesToday);
  });

  it('1. Administrador: ve reportes antiguos y todas las estadísticas nuevas (Top 10, Perfumes/Decants y Skincare)', async () => {
    render(
      <ToastProvider>
        <SalesReport />
      </ToastProvider>
    );

    await waitFor(() => {
      // Reportes anteriores
      expect(screen.getByText('Filtrar Ventas por Período')).toBeInTheDocument();
      expect(screen.getByText('Total Ventas Efectivo')).toBeInTheDocument();
      expect(screen.getByText('Por categoría')).toBeInTheDocument();
      expect(screen.getByText('Cliente Hoy')).toBeInTheDocument();
      // Estadísticas nuevas (solo admin)
      expect(screen.getByText('Top 10 Productos Más Vendidos')).toBeInTheDocument();
      expect(screen.getByText('Análisis Detallado por Categoría')).toBeInTheDocument();
      expect(screen.getByText('Frascos sellados')).toBeInTheDocument();
      expect(screen.getByText('Decants por tamaño')).toBeInTheDocument();
      expect(screen.getByText(/Líder en decants: Khamrah \(4 u · 20 ml\)/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Skincare' }));
    await waitFor(() => {
      expect(screen.getByText('Top 10 Productos de Skincare Más Vendidos')).toBeInTheDocument();
      expect(screen.getByText('Marcas de Skincare Más Vendidas')).toBeInTheDocument();
      expect(screen.getByText('Sin categoría')).toBeInTheDocument();
    });

    mockGetSales.mockResolvedValueOnce(yesterdaySales);
    fireEvent.click(screen.getByRole('button', { name: /Ayer/i }));
    await waitFor(() => {
      expect(screen.getByText('Serum Sin Cat (3 u)')).toBeInTheDocument();
    });
  });

  it('2. Usuario normal: ve Reportes anteriores y NO ve ninguna estadística nueva', async () => {
    mockAuthState = {
      user: { id: 'seller-1', name: 'Vendedor', role: 'user', email: 'vendedor@pieldivina.com' },
      isAdmin: false,
      loading: false,
      logout: mockLogout,
    };
    mockGetSales.mockResolvedValue(sellerSalesToday);

    render(
      <ToastProvider>
        <SalesReport />
      </ToastProvider>
    );

    await waitFor(() => {
      // Conserva reportes anteriores del vendedor
      expect(screen.getByText('Ventas de Hoy')).toBeInTheDocument();
      expect(screen.getByText('Estás visualizando tus ventas de hoy.')).toBeInTheDocument();
      expect(screen.getByText('Total Ventas Efectivo')).toBeInTheDocument();
      expect(screen.getByText('Por categoría')).toBeInTheDocument();
      expect(screen.getByText('Cliente Vendedor')).toBeInTheDocument();
      expect(mockGetSales).toHaveBeenCalledWith(expect.any(String), expect.any(String), 'seller-1');
    });

    // Ninguna sección nueva de estadísticas debe mostrarse
    expect(screen.queryByText('Top 10 Productos Más Vendidos')).not.toBeInTheDocument();
    expect(screen.queryByText('Análisis Detallado por Categoría')).not.toBeInTheDocument();
    expect(screen.queryByText('Frascos sellados')).not.toBeInTheDocument();
    expect(screen.queryByText('Decants por tamaño')).not.toBeInTheDocument();
    expect(screen.queryByText('Top 10 Productos de Skincare Más Vendidos')).not.toBeInTheDocument();
    expect(screen.queryByText('Marcas de Skincare Más Vendidas')).not.toBeInTheDocument();
    expect(screen.queryByText('Detalle activo')).not.toBeInTheDocument();
  });

  it('3 y 4. Usuario normal accede directamente a /reports y conserva el enlace Reportes en el menú de Layout', async () => {
    mockAuthState = {
      user: { id: 'seller-1', name: 'Vendedor', role: 'user', email: 'vendedor@pieldivina.com' },
      isAdmin: false,
      loading: false,
      logout: mockLogout,
    };
    mockGetSales.mockResolvedValue(sellerSalesToday);

    render(
      <ToastProvider>
        <MemoryRouter initialEntries={['/reports']}>
          <Routes>
            <Route path="/login" element={<div>Pantalla Login</div>} />
            <Route element={<Layout />}>
              <Route path="/reports" element={<SalesReport />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    );

    // Enlace Reportes presente en escritorio y móvil
    expect(screen.getAllByText('Reportes').length).toBeGreaterThan(0);
    await waitFor(() => {
      expect(screen.getByText('Ventas de Hoy')).toBeInTheDocument();
      expect(screen.getByText('Cliente Vendedor')).toBeInTheDocument();
    });
    expect(screen.queryByText('Top 10 Productos Más Vendidos')).not.toBeInTheDocument();
  });

  it('5. Usuario sin sesión es redirigido a /login al intentar entrar a /reports', () => {
    mockAuthState = {
      user: null,
      isAdmin: false,
      loading: false,
      logout: mockLogout,
    };

    render(
      <ToastProvider>
        <MemoryRouter initialEntries={['/reports']}>
          <Routes>
            <Route path="/login" element={<div>Pantalla Login</div>} />
            <Route element={<Layout />}>
              <Route path="/reports" element={<SalesReport />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    );

    expect(screen.getByText('Pantalla Login')).toBeInTheDocument();
    expect(mockGetSales).not.toHaveBeenCalled();
  });
});
