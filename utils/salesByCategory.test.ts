import { describe, it, expect } from 'vitest';
import type { Sale } from '../types';
import { calculateSalesByCategory } from './salesByCategory';

const baseSale: Omit<Sale, 'id' | 'items' | 'subtotal' | 'total' | 'paymentMethod'> = {
  storeId: 'bodega',
  userId: 'seller-1',
  userName: 'Ana',
  clientName: 'Cliente',
  date: '2026-12-17T10:00:00.000Z',
  status: 'PAID',
};

describe('calculateSalesByCategory', () => {
  it('calcula venta solo perfume en efectivo', () => {
    const sales: Sale[] = [
      {
        ...baseSale,
        id: 's1',
        items: [
          {
            productId: 'p1',
            name: 'Perfume A',
            quantity: 2,
            price: 150,
            subtotal: 300,
            categoryType: 'Perfumes',
          },
        ],
        subtotal: 300,
        total: 300,
        paymentMethod: 'Cash',
      },
    ];

    const report = calculateSalesByCategory(sales, []);

    expect(report.byCategory.Perfumes).toEqual({
      category: 'Perfumes',
      cash: 300,
      qr: 0,
      total: 300,
      itemCount: 2,
    });
    expect(report.byCategory.Skincare.total).toBe(0);
    expect(report.rows.map((r) => r.category)).toEqual(['Perfumes', 'Skincare']);
    expect(report.totals.total).toBe(300);
  });

  it('calcula venta solo skincare en QR', () => {
    const sales: Sale[] = [
      {
        ...baseSale,
        id: 's2',
        items: [
          {
            productId: 'sk1',
            name: 'Serum C',
            quantity: 1,
            price: 120,
            subtotal: 120,
            categoryType: 'Skincare',
          },
        ],
        subtotal: 120,
        total: 120,
        paymentMethod: 'QR',
      },
    ];

    const report = calculateSalesByCategory(sales, []);

    expect(report.byCategory.Skincare).toEqual({
      category: 'Skincare',
      cash: 0,
      qr: 120,
      total: 120,
      itemCount: 1,
    });
    expect(report.byCategory.Perfumes.total).toBe(0);
    expect(report.rows.map((r) => r.category)).toEqual(['Perfumes', 'Skincare']);
    expect(report.totals.total).toBe(120);
  });

  it('reparte proporcionalmente descuento global y pago mixto en venta combinada', () => {
    // Subtotal 400 (Perfumes 300 = 75%, Skincare 100 = 25%), descuento 40 -> total 360
    // Perfumes neto: 300 - 30 = 270; Skincare neto: 100 - 10 = 90
    // Mixto: Cash 180 (50%), QR 180 (50%)
    const sales: Sale[] = [
      {
        ...baseSale,
        id: 's3',
        items: [
          {
            productId: 'p1',
            name: 'Perfume A',
            quantity: 3,
            price: 100,
            subtotal: 300,
            categoryType: 'Perfumes',
          },
          {
            productId: 'sk1',
            name: 'Crema B',
            quantity: 2,
            price: 50,
            subtotal: 100,
            categoryType: 'Skincare',
          },
        ],
        subtotal: 400,
        globalDiscount: 40,
        total: 360,
        paymentMethod: 'Mixto',
        amountCash: 180,
        amountQR: 180,
      },
    ];

    const report = calculateSalesByCategory(sales, []);

    expect(report.byCategory.Perfumes.total).toBeCloseTo(270, 6);
    expect(report.byCategory.Perfumes.cash).toBeCloseTo(135, 6);
    expect(report.byCategory.Perfumes.qr).toBeCloseTo(135, 6);
    expect(report.byCategory.Perfumes.itemCount).toBe(3);

    expect(report.byCategory.Skincare.total).toBeCloseTo(90, 6);
    expect(report.byCategory.Skincare.cash).toBeCloseTo(45, 6);
    expect(report.byCategory.Skincare.qr).toBeCloseTo(45, 6);
    expect(report.byCategory.Skincare.itemCount).toBe(2);

    expect(report.totals.total).toBeCloseTo(360, 6);
    expect(report.totals.cash).toBeCloseTo(180, 6);
    expect(report.totals.qr).toBeCloseTo(180, 6);
    expect(report.totals.itemCount).toBe(5);
  });

  it('resuelve ventas antiguas sin categoryType usando inventario cargado o Otros', () => {
    const inventory = [
      { id: 'p-old', productId: 'prod-p-old', categoryType: 'Perfumes' },
      { id: 'sk-old', productId: 'prod-sk-old', categoryType: 'Skincare' },
    ];
    const sales: Sale[] = [
      {
        ...baseSale,
        id: 's4',
        items: [
          { productId: 'p-old', name: 'Perfume Viejo', quantity: 1, price: 200, subtotal: 200 },
          { productId: 'sk-old', name: 'Crema Vieja', quantity: 1, price: 80, subtotal: 80 },
          { productId: 'deleted-id', name: 'Producto Eliminado', quantity: 1, price: 50, subtotal: 50 },
        ],
        subtotal: 330,
        total: 330,
        paymentMethod: 'Cash',
      },
    ];

    const report = calculateSalesByCategory(sales, inventory);

    expect(report.byCategory.Perfumes.total).toBe(200);
    expect(report.byCategory.Skincare.total).toBe(80);
    expect(report.byCategory.Otros.total).toBe(50);
    expect(report.byCategory.Otros.itemCount).toBe(1);
    expect(report.rows.map((r) => r.category)).toEqual(['Perfumes', 'Skincare', 'Otros']);
    expect(report.totals.total).toBe(330);
  });

  it('excluye PENDING_QR y respeta el filtro por userId', () => {
    const sales: Sale[] = [
      {
        ...baseSale,
        id: 'paid-1',
        userId: 'seller-1',
        status: 'PAID',
        items: [{ productId: 'p1', name: 'P1', quantity: 1, price: 100, subtotal: 100, categoryType: 'Perfumes' }],
        subtotal: 100,
        total: 100,
        paymentMethod: 'Cash',
      },
      {
        ...baseSale,
        id: 'pending-1',
        userId: 'seller-1',
        status: 'PENDING_QR',
        items: [{ productId: 'p2', name: 'P2', quantity: 1, price: 200, subtotal: 200, categoryType: 'Perfumes' }],
        subtotal: 200,
        total: 200,
        paymentMethod: 'QR',
      },
      {
        ...baseSale,
        id: 'paid-other',
        userId: 'seller-2',
        status: 'PAID',
        items: [{ productId: 'sk1', name: 'SK1', quantity: 1, price: 90, subtotal: 90, categoryType: 'Skincare' }],
        subtotal: 90,
        total: 90,
        paymentMethod: 'QR',
      },
    ];

    const adminReport = calculateSalesByCategory(sales, []);
    expect(adminReport.totals.total).toBe(190);

    const sellerReport = calculateSalesByCategory(sales, [], 'seller-1');
    expect(sellerReport.totals.total).toBe(100);
    expect(sellerReport.byCategory.Skincare.total).toBe(0);
  });
});
