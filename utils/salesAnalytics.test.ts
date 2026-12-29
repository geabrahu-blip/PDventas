import { describe, it, expect } from 'vitest';
import type { Sale } from '../types';
import {
  calculateSalesAnalytics,
  type InventoryAnalyticsLookupItem,
} from './salesAnalytics';
import { calculateSalesByCategory } from './salesByCategory';

const baseSale: Omit<Sale, 'id' | 'items' | 'subtotal' | 'total' | 'paymentMethod'> = {
  storeId: 'bodega',
  userId: 'seller-1',
  userName: 'Ana',
  clientName: 'Cliente',
  date: '2026-12-20T15:00:00.000Z',
  status: 'PAID',
};

const sampleInventory: InventoryAnalyticsLookupItem[] = [
  {
    id: 'perf-khamrah',
    productId: 'prod-khamrah',
    name: 'Khamrah ',
    brand: 'Lattafa ',
    categoryType: 'Perfumes',
    category: 'EDP',
  },
  {
    id: 'perf-lemale',
    productId: 'prod-lemale',
    name: 'LE MALE LE PARFUM',
    brand: 'Jean Paul Gaultier',
    categoryType: 'Perfumes',
    category: 'EDP',
  },
  {
    id: 'sk-gel',
    productId: 'prod-sk-gel',
    name: 'Gel Limpiador Espumoso',
    brand: 'cerave ',
    categoryType: 'Skincare',
    category: 'Limpiador facial',
  },
  {
    id: 'sk-locion',
    productId: 'prod-sk-locion',
    name: 'Loción Hidratante',
    brand: 'CeraVe',
    categoryType: 'Skincare',
    category: 'Crema hidratante',
  },
  {
    id: 'sk-solar',
    productId: 'prod-sk-solar',
    name: 'Fusion Water Magic',
    brand: 'Isdin ',
    categoryType: 'Skincare',
    category: 'Protector solar facial',
  },
  {
    id: 'sk-serum',
    productId: 'prod-sk-serum',
    name: 'Hyalu-Cica Water-Fit Sun Serum',
    brand: 'Skin1004',
    categoryType: 'Skincare',
    category: 'protector solar facial ',
  },
];

describe('calculateSalesAnalytics — Ranking general, Perfumes/Decants y Skincare', () => {
  it('agrupa varias líneas del mismo producto, distingue presentaciones comerciales y ordena con desempate determinista', () => {
    const sales: Sale[] = [
      {
        ...baseSale,
        id: 's1',
        paymentMethod: 'Cash',
        subtotal: 760,
        total: 760,
        items: [
          {
            productId: 'perf-khamrah',
            name: 'Khamrah',
            quantity: 1,
            price: 320,
            subtotal: 320,
            variationType: 'sealed',
            categoryType: 'Perfumes',
          },
          {
            productId: 'perf-khamrah',
            name: 'Khamrah',
            quantity: 1,
            price: 320,
            subtotal: 320,
            variationType: 'sealed',
            categoryType: 'Perfumes',
          },
          {
            productId: 'perf-khamrah',
            name: 'Khamrah (Decant 5ml)',
            quantity: 3,
            price: 40,
            subtotal: 120,
            variationType: '5ml',
            categoryType: 'Perfumes',
          },
        ],
      },
      {
        ...baseSale,
        id: 's2',
        paymentMethod: 'QR',
        subtotal: 400,
        total: 400,
        items: [
          {
            productId: 'sk-gel',
            name: 'Gel Limpiador Espumoso',
            quantity: 2,
            price: 200,
            subtotal: 400,
            categoryType: 'Skincare',
          },
        ],
      },
    ];

    const report = calculateSalesAnalytics(sales, sampleInventory);

    expect(report.topProducts).toHaveLength(3);
    // #1: Khamrah Decant 5 ml (3 u, Bs. 120)
    expect(report.topProducts[0]).toMatchObject({
      rank: 1,
      name: 'Khamrah',
      brand: 'Lattafa',
      presentationLabel: 'Decant 5 ml',
      unitsSold: 3,
      revenue: 120,
    });
    // #2 vs #3 empate en 2 unidades -> desempate por importe: Khamrah sellado (Bs. 640) antes que Gel (Bs. 400)
    expect(report.topProducts[1]).toMatchObject({
      rank: 2,
      name: 'Khamrah',
      presentationLabel: 'Frasco sellado',
      unitsSold: 2,
      revenue: 640,
    });
    expect(report.topProducts[2]).toMatchObject({
      rank: 3,
      name: 'Gel Limpiador Espumoso',
      brand: 'cerave',
      unitsSold: 2,
      revenue: 400,
    });
  });

  it('limita el ranking general a los 10 productos más vendidos', () => {
    const items = Array.from({ length: 12 }, (_, idx) => ({
      productId: `p-${idx + 1}`,
      name: `Producto ${idx + 1}`,
      quantity: idx + 1,
      price: 100,
      subtotal: (idx + 1) * 100,
      categoryType: 'Skincare',
    }));
    const subtotal = items.reduce((s, i) => s + i.subtotal, 0);
    const sales: Sale[] = [
      {
        ...baseSale,
        id: 's-many',
        paymentMethod: 'Cash',
        items,
        subtotal,
        total: subtotal,
      },
    ];

    const report = calculateSalesAnalytics(sales, []);
    expect(report.topProducts).toHaveLength(10);
    expect(report.topProducts[0].productId).toBe('p-12');
    expect(report.topProducts[9].productId).toBe('p-3');
  });

  it('separa exactamente frascos sellados y decants (5, 10 y 30 ml), calcula ml totales, % comercial y rankings de decants', () => {
    const sales: Sale[] = [
      {
        ...baseSale,
        id: 's-perf-1',
        paymentMethod: 'Cash',
        subtotal: 1290,
        total: 1290,
        items: [
          // 2 frascos sellados
          {
            productId: 'perf-khamrah',
            name: 'Khamrah',
            quantity: 2,
            price: 320,
            subtotal: 640,
            variationType: 'sealed',
            categoryType: 'Perfumes',
          },
          // 4 decants 5ml (20 ml)
          {
            productId: 'perf-khamrah',
            name: 'Khamrah (Decant 5ml)',
            quantity: 4,
            price: 40,
            subtotal: 160,
            variationType: '5ml',
            categoryType: 'Perfumes',
          },
          // 2 decants 10ml (20 ml)
          {
            productId: 'perf-khamrah',
            name: 'Khamrah (Decant 10ml)',
            quantity: 2,
            price: 75,
            subtotal: 150,
            variationType: '10ml',
            categoryType: 'Perfumes',
          },
          // 1 decant 30ml (30 ml) de otro perfume
          {
            productId: 'perf-lemale',
            name: 'LE MALE LE PARFUM (Decant 30ml)',
            quantity: 1,
            price: 220,
            subtotal: 220,
            variationType: '30ml',
            categoryType: 'Perfumes',
          },
          // 1 decant 10ml (10 ml) de LE MALE
          {
            productId: 'perf-lemale',
            name: 'LE MALE LE PARFUM (Decant 10ml)',
            quantity: 1,
            price: 120,
            subtotal: 120,
            variationType: '10ml',
            categoryType: 'Perfumes',
          },
        ],
      },
    ];

    const report = calculateSalesAnalytics(sales, sampleInventory);
    const { perfumes } = report;

    // Frascos sellados: 2 (no incluye ninguno de los 8 decants)
    expect(perfumes.sealed).toEqual({ unitsSold: 2, revenue: 640 });
    // Decants: 4 + 2 + 1 + 1 = 8 unidades; ml = 20 + 20 + 30 + 10 = 80 ml
    expect(perfumes.decants.unitsSold).toBe(8);
    expect(perfumes.decants.totalMl).toBe(80);
    expect(perfumes.decants.revenue).toBe(650);
    // Total comercial: 2 + 8 = 10 -> decants = 80%
    expect(perfumes.totalCommercialUnits).toBe(10);
    expect(perfumes.decants.shareOfPerfumeUnitsPercent).toBeCloseTo(80, 5);

    // Ranking por tamaño: 5ml (4 u), 10ml (3 u), 30ml (1 u)
    expect(perfumes.decants.topSize?.size).toBe('5ml');
    expect(perfumes.decants.bySize.map((s) => [s.size, s.unitsSold, s.totalMl])).toEqual([
      ['5ml', 4, 20],
      ['10ml', 3, 30],
      ['30ml', 1, 30],
    ]);

    // Líder en decants por perfume (agregado): Khamrah (6 u, 40 ml) > LE MALE (2 u, 40 ml)
    expect(perfumes.decants.topDecantPerfume).toMatchObject({
      productId: 'perf-khamrah',
      name: 'Khamrah',
      brand: 'Lattafa',
      unitsSold: 6,
      totalMl: 40,
    });

    // Ranking detallado por perfume + tamaño
    expect(perfumes.decants.byPerfume[0]).toMatchObject({
      rank: 1,
      name: 'Khamrah',
      size: '5ml',
      unitsSold: 4,
    });
  });

  it('excluye ventas PENDING_QR y anuladas, no duplica QR ni mixtas, y aplica descuentos proporcionales con consistencia total', () => {
    const sales: Sale[] = [
      // Venta QR válida con descuento global 10% (subtotal 400, desc 40, total 360)
      {
        ...baseSale,
        id: 'sale-qr-1',
        status: 'PAID',
        paymentMethod: 'QR',
        subtotal: 400,
        globalDiscount: 40,
        discount: 40,
        total: 360,
        items: [
          {
            productId: 'perf-khamrah',
            name: 'Khamrah',
            quantity: 1,
            price: 300,
            subtotal: 300,
            variationType: 'sealed',
            categoryType: 'Perfumes',
          },
          {
            productId: 'sk-gel',
            name: 'Gel Limpiador Espumoso',
            quantity: 1,
            price: 100,
            subtotal: 100,
            categoryType: 'Skincare',
          },
        ],
      },
      // Duplicado accidental mismo ID -> no debe contarse doble
      {
        ...baseSale,
        id: 'sale-qr-1',
        status: 'PAID',
        paymentMethod: 'QR',
        subtotal: 400,
        globalDiscount: 40,
        total: 360,
        items: [
          {
            productId: 'perf-khamrah',
            name: 'Khamrah',
            quantity: 1,
            price: 300,
            subtotal: 300,
            variationType: 'sealed',
            categoryType: 'Perfumes',
          },
        ],
      },
      // Venta Mixta válida (sin duplicar por Cash + QR)
      {
        ...baseSale,
        id: 'sale-mix-1',
        status: 'PAID',
        paymentMethod: 'Mixto',
        amountCash: 100,
        amountQR: 100,
        subtotal: 200,
        total: 200,
        items: [
          {
            productId: 'sk-solar',
            name: 'Fusion Water Magic',
            quantity: 1,
            price: 200,
            subtotal: 200,
            categoryType: 'Skincare',
          },
        ],
      },
      // Pendiente QR -> excluida
      {
        ...baseSale,
        id: 'sale-pending',
        status: 'PENDING_QR',
        paymentMethod: 'QR',
        subtotal: 500,
        total: 500,
        items: [
          {
            productId: 'sk-gel',
            name: 'Gel Limpiador Espumoso',
            quantity: 5,
            price: 100,
            subtotal: 500,
            categoryType: 'Skincare',
          },
        ],
      },
      // Anulada -> excluida
      {
        ...baseSale,
        id: 'sale-void',
        status: 'CANCELLED' as Sale['status'],
        paymentMethod: 'Cash',
        subtotal: 300,
        total: 300,
        items: [
          {
            productId: 'perf-lemale',
            name: 'LE MALE LE PARFUM',
            quantity: 1,
            price: 300,
            subtotal: 300,
            categoryType: 'Perfumes',
          },
        ],
      },
    ];

    const analytics = calculateSalesAnalytics(sales, sampleInventory);
    const byCat = calculateSalesByCategory([sales[0], sales[2]], sampleInventory);

    expect(analytics.validSalesCount).toBe(2);
    expect(analytics.totalUnitsSold).toBe(3);
    // 360 + 200 = 560, exact match con salesByCategory
    expect(analytics.totalRevenue).toBeCloseTo(560, 6);
    expect(analytics.totalRevenue).toBeCloseTo(byCat.totals.total, 6);
    // Perfumes: 300 - 30 = 270; Skincare: (100 - 10) + 200 = 290
    expect(analytics.perfumes.totalRevenue).toBeCloseTo(270, 6);
    expect(analytics.skincare.summary.totalRevenue).toBeCloseTo(290, 6);
  });

  it('calcula estadísticas completas de Skincare: top productos, marcas, categorías reales, evolución diaria y separación estricta', () => {
    const sales: Sale[] = [
      {
        ...baseSale,
        id: 'sk-day1',
        date: '2026-12-18T14:00:00.000Z',
        paymentMethod: 'Cash',
        subtotal: 750,
        globalDiscount: 50,
        total: 700,
        items: [
          // 3x Gel CeraVe (300) + 1x Loción CeraVe (150) + 1x Perfume Khamrah (300)
          {
            productId: 'sk-gel',
            name: 'Gel Limpiador Espumoso',
            quantity: 3,
            price: 100,
            subtotal: 300,
          },
          {
            productId: 'sk-locion',
            name: 'Loción Hidratante',
            quantity: 1,
            price: 150,
            subtotal: 150,
          },
          {
            productId: 'perf-khamrah',
            name: 'Khamrah (Decant 5ml)',
            quantity: 5,
            price: 60,
            subtotal: 300,
            variationType: '5ml',
            categoryType: 'Perfumes',
          },
        ],
      },
      {
        ...baseSale,
        id: 'sk-day2',
        date: '2026-12-19T16:00:00.000Z',
        paymentMethod: 'QR',
        subtotal: 650,
        total: 650,
        items: [
          {
            productId: 'sk-solar',
            name: 'Fusion Water Magic',
            quantity: 2,
            price: 200,
            subtotal: 400,
            categoryType: 'Skincare',
          },
          {
            productId: 'sk-serum',
            name: 'Hyalu-Cica Water-Fit Sun Serum',
            quantity: 1,
            price: 250,
            subtotal: 250,
            categoryType: 'Skincare',
          },
        ],
      },
    ];

    const report = calculateSalesAnalytics(sales, sampleInventory);
    const { skincare, perfumes } = report;

    // Separación estricta: los 5 decants de perfume NO entran a Skincare
    expect(perfumes.decants.unitsSold).toBe(5);
    expect(skincare.summary.totalUnitsSold).toBe(7); // 3 + 1 + 2 + 1
    expect(skincare.summary.distinctProductsCount).toBe(4);

    // Importe neto Skincare:
    // Día 1: Skincare subtotal = 450/750 = 60% -> descuento asignado = 30 -> neto = 420
    // Día 2: 650 neto -> Total = 1070
    expect(skincare.summary.totalRevenue).toBeCloseTo(1070, 5);

    // Producto #1: Gel Limpiador Espumoso (3 u / 7 = 42.86%)
    expect(skincare.summary.topProduct).toMatchObject({
      rank: 1,
      productId: 'sk-gel',
      name: 'Gel Limpiador Espumoso',
      unitsSold: 3,
    });
    expect(skincare.summary.topProduct?.shareOfUnitsPercent).toBeCloseTo((3 / 7) * 100, 4);

    // Ranking de marcas: CeraVe (agrupa "cerave " y "CeraVe") -> 4 u, 2 productos distintos
    expect(skincare.summary.topBrand).toMatchObject({
      rank: 1,
      unitsSold: 4,
      distinctProductsCount: 2,
    });
    expect(skincare.topBrands.map((b) => b.unitsSold)).toEqual([4, 2, 1]);

    // Categorías reales (agrupa "Protector solar facial" y "protector solar facial "; empate en 3 u -> desempate por importe Bs. 650 > Bs. 280)
    expect(skincare.bySubCategory.map((c) => [c.category.toLowerCase(), c.unitsSold, c.distinctProductsCount])).toEqual([
      ['protector solar facial', 3, 2],
      ['limpiador facial', 3, 1],
      ['crema hidratante', 1, 1],
    ]);

    // Evolución diaria ordenada cronológicamente
    expect(skincare.dailyEvolution).toHaveLength(2);
    expect(skincare.dailyEvolution[0]).toMatchObject({
      date: '2026-12-18',
      unitsSold: 4,
      salesCount: 1,
    });
    expect(skincare.dailyEvolution[1]).toMatchObject({
      date: '2026-12-19',
      unitsSold: 3,
      revenue: 650,
      salesCount: 1,
    });
  });

  it('respeta exactamente el subconjunto de fechas y el filtro por vendedor (userId)', () => {
    const day1Sales: Sale[] = [
      {
        ...baseSale,
        id: 'd1-s1',
        userId: 'seller-1',
        date: '2026-12-10T10:00:00.000Z',
        paymentMethod: 'Cash',
        subtotal: 200,
        total: 200,
        items: [{ productId: 'sk-gel', name: 'Gel Limpiador Espumoso', quantity: 2, price: 100, subtotal: 200, categoryType: 'Skincare' }],
      },
      {
        ...baseSale,
        id: 'd1-s2',
        userId: 'seller-2',
        date: '2026-12-10T11:00:00.000Z',
        paymentMethod: 'QR',
        subtotal: 320,
        total: 320,
        items: [{ productId: 'perf-khamrah', name: 'Khamrah', quantity: 1, price: 320, subtotal: 320, variationType: 'sealed', categoryType: 'Perfumes' }],
      },
    ];

    const adminPeriodReport = calculateSalesAnalytics(day1Sales, sampleInventory);
    expect(adminPeriodReport.totalUnitsSold).toBe(3);
    expect(adminPeriodReport.perfumes.sealed.unitsSold).toBe(1);
    expect(adminPeriodReport.skincare.summary.totalUnitsSold).toBe(2);

    const seller1Report = calculateSalesAnalytics(day1Sales, sampleInventory, 'seller-1');
    expect(seller1Report.totalUnitsSold).toBe(2);
    expect(seller1Report.perfumes.sealed.unitsSold).toBe(0);
    expect(seller1Report.skincare.summary.totalUnitsSold).toBe(2);
  });
});
