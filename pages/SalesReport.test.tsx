import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import SalesReport from './SalesReport';
import { ToastProvider } from '../context/ToastContext';
import type { InventoryItem, Sale } from '../types';

const mockGetSales = vi.fn();
const mockCancelSale = vi.fn();

vi.mock('../services/db', () => ({
  getSales: (...args: unknown[]) => mockGetSales(...args),
  cancelSale: (...args: unknown[]) => mockCancelSale(...args),
}));

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'admin-1', name: 'Admin', role: 'admin', email: 'admin@pieldivina.com' },
    isAdmin: true,
    loading: false,
  }),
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
  useInventory: () => ({
    inventory: mockInventory,
    refreshInventory: vi.fn(),
  }),
}));

const todaySales: Sale[] = [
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

describe('SalesReport UI — rankings, pestañas Perfumes/Skincare y filtros de fecha', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSales.mockResolvedValue(todaySales);
  });

  it('renderiza Top 10, alterna Perfumes/Skincare, muestra "Sin categoría" y actualiza rankings al cambiar período', async () => {
    render(
      <ToastProvider>
        <SalesReport />
      </ToastProvider>
    );

    // 1. Secciones visibles: Top 10 y Análisis Detallado por Categoría (Perfumes activo por defecto)
    await waitFor(() => {
      expect(screen.getByText('Top 10 Productos Más Vendidos')).toBeInTheDocument();
      expect(screen.getByText('Análisis Detallado por Categoría')).toBeInTheDocument();
      expect(screen.getByText('Frascos sellados')).toBeInTheDocument();
      expect(screen.getByText('Decants por tamaño')).toBeInTheDocument();
      expect(screen.getByText('Decants más vendidos por perfume')).toBeInTheDocument();
      expect(screen.getByText(/Líder en decants: Khamrah \(4 u · 20 ml\)/i)).toBeInTheDocument();
    });

    // 2. Alternar a pestaña Skincare y verificar "Sin categoría" y ausencia de decants
    fireEvent.click(screen.getByRole('button', { name: 'Skincare' }));
    await waitFor(() => {
      expect(screen.getByText('Top 10 Productos de Skincare Más Vendidos')).toBeInTheDocument();
      expect(screen.getByText('Marcas de Skincare Más Vendidas')).toBeInTheDocument();
      expect(screen.getByText('Sin categoría')).toBeInTheDocument();
      expect(screen.queryByText('Decants por tamaño')).not.toBeInTheDocument();
    });

    // 3. Cambiar período a "Ayer": el ranking debe actualizarse con las ventas de ayer
    mockGetSales.mockResolvedValueOnce(yesterdaySales);
    fireEvent.click(screen.getByRole('button', { name: /Ayer/i }));
    await waitFor(() => {
      expect(screen.getByText('Serum Sin Cat (3 u)')).toBeInTheDocument();
    });
  });
});
