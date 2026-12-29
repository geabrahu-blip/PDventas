import type { InventoryItem, Sale, SaleItem } from '../types';
import type { ReportCategory } from './salesByCategory';

export type DecantSizeKey = '5ml' | '10ml' | '30ml';

export type InventoryAnalyticsLookupItem = Pick<InventoryItem, 'id' | 'name'> &
  Partial<Pick<InventoryItem, 'productId' | 'brand' | 'categoryType' | 'category' | 'capacity'>>;

export interface TopProductRow {
  rank: number;
  key: string;
  productId: string;
  name: string;
  brand: string;
  category: ReportCategory;
  presentationLabel: string;
  isDecant: boolean;
  unitsSold: number;
  revenue: number;
}

export interface DecantSizeStat {
  size: DecantSizeKey;
  label: string;
  mlPerUnit: number;
  unitsSold: number;
  totalMl: number;
  revenue: number;
  shareOfDecantsPercent: number;
}

export interface DecantPerfumeRow {
  rank: number;
  productId: string;
  name: string;
  brand: string;
  size: DecantSizeKey;
  sizeLabel: string;
  unitsSold: number;
  totalMl: number;
  revenue: number;
}

export interface TopDecantPerfumeSummary {
  productId: string;
  name: string;
  brand: string;
  unitsSold: number;
  totalMl: number;
  revenue: number;
}

export interface PerfumesAnalytics {
  totalCommercialUnits: number;
  totalRevenue: number;
  sealed: {
    unitsSold: number;
    revenue: number;
  };
  decants: {
    unitsSold: number;
    totalMl: number;
    revenue: number;
    shareOfPerfumeUnitsPercent: number;
    bySize: DecantSizeStat[];
    topSize: DecantSizeStat | null;
    byPerfume: DecantPerfumeRow[];
    topDecantPerfume: TopDecantPerfumeSummary | null;
  };
}

export interface SkincareProductRow {
  rank: number;
  productId: string;
  name: string;
  brand: string;
  subCategory: string;
  unitsSold: number;
  revenue: number;
  shareOfUnitsPercent: number;
  shareOfRevenuePercent: number;
}

export interface SkincareBrandRow {
  rank: number;
  brand: string;
  unitsSold: number;
  revenue: number;
  distinctProductsCount: number;
  shareOfUnitsPercent: number;
}

export interface SkincareSubCategoryRow {
  category: string;
  unitsSold: number;
  revenue: number;
  distinctProductsCount: number;
  shareOfUnitsPercent: number;
}

export interface SkincareDailyPoint {
  date: string;
  unitsSold: number;
  revenue: number;
  salesCount: number;
}

export interface SkincareAnalytics {
  summary: {
    totalUnitsSold: number;
    totalRevenue: number;
    distinctProductsCount: number;
    topBrand: SkincareBrandRow | null;
    topProduct: SkincareProductRow | null;
  };
  topProducts: SkincareProductRow[];
  topBrands: SkincareBrandRow[];
  bySubCategory: SkincareSubCategoryRow[];
  dailyEvolution: SkincareDailyPoint[];
}

export interface SalesAnalyticsReport {
  validSalesCount: number;
  totalUnitsSold: number;
  totalRevenue: number;
  topProducts: TopProductRow[];
  perfumes: PerfumesAnalytics;
  skincare: SkincareAnalytics;
}

const EXCLUDED_STATUSES = new Set([
  'PENDING_QR',
  'CANCELLED',
  'CANCELED',
  'VOIDED',
  'ANULADA',
]);

const DECANT_ML_MAP: Record<DecantSizeKey, number> = {
  '5ml': 5,
  '10ml': 10,
  '30ml': 30,
};

const DECANT_LABEL_MAP: Record<DecantSizeKey, string> = {
  '5ml': '5 ml',
  '10ml': '10 ml',
  '30ml': '30 ml',
};

function normalizeCategory(raw?: string): ReportCategory {
  if (!raw) return 'Otros';
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'perfumes') return 'Perfumes';
  if (normalized === 'skincare') return 'Skincare';
  return 'Otros';
}

function cleanLabel(raw?: string | null): string {
  if (!raw) return '';
  return raw.trim().replace(/\s+/g, ' ');
}

function normalizeKey(raw?: string | null): string {
  return cleanLabel(raw).toLowerCase();
}

function stripSaleNameVariationSuffix(rawName: string): string {
  return cleanLabel(
    rawName
      .replace(/\s*\(Decant\s+(?:5|10|30)\s*ml\)\s*$/i, '')
      .replace(/\s*\(Sellado\)\s*$/i, '')
      .replace(/\s*\(Botella\s+abierta\)\s*$/i, '')
  );
}

function buildInventoryLookup(
  inventory: InventoryAnalyticsLookupItem[]
): Map<string, InventoryAnalyticsLookupItem> {
  const map = new Map<string, InventoryAnalyticsLookupItem>();

  // Map by productId first so inventory.id takes precedence
  for (const inv of inventory) {
    if (inv.productId && !map.has(inv.productId)) {
      map.set(inv.productId, inv);
    }
  }
  for (const inv of inventory) {
    if (inv.id) {
      map.set(inv.id, inv);
    }
  }

  return map;
}

function isDecantVariation(
  variationType?: SaleItem['variationType']
): variationType is DecantSizeKey {
  return variationType === '5ml' || variationType === '10ml' || variationType === '30ml';
}

export function isValidCompletedSale(sale: Sale, userId?: string): boolean {
  if (!sale) return false;
  const status = typeof sale.status === 'string' ? sale.status.trim().toUpperCase() : '';
  if (status && EXCLUDED_STATUSES.has(status)) return false;
  if (userId !== undefined && sale.userId !== userId) return false;
  return true;
}

function toLocalDateKey(isoOrDateStr?: string): string {
  if (!isoOrDateStr) return 'Sin fecha';
  const parsed = new Date(isoOrDateStr);
  if (Number.isNaN(parsed.getTime())) {
    return isoOrDateStr.slice(0, 10) || 'Sin fecha';
  }
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, '0');
  const d = String(parsed.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function calculateSalesAnalytics(
  sales: Sale[],
  inventory: InventoryAnalyticsLookupItem[],
  userId?: string
): SalesAnalyticsReport {
  const invLookup = buildInventoryLookup(inventory);
  const seenSaleIds = new Set<string>();

  let validSalesCount = 0;
  let totalUnitsSold = 0;
  let totalRevenue = 0;

  // General product ranking accumulator
  const generalMap = new Map<
    string,
    {
      key: string;
      productId: string;
      name: string;
      brand: string;
      category: ReportCategory;
      presentationLabel: string;
      isDecant: boolean;
      unitsSold: number;
      revenue: number;
    }
  >();

  // Perfumes accumulators
  let perfumeSealedUnits = 0;
  let perfumeSealedRevenue = 0;
  let perfumeDecantUnits = 0;
  let perfumeDecantMl = 0;
  let perfumeDecantRevenue = 0;
  let perfumeTotalRevenue = 0;

  const decantsBySizeMap: Record<
    DecantSizeKey,
    { unitsSold: number; totalMl: number; revenue: number }
  > = {
    '5ml': { unitsSold: 0, totalMl: 0, revenue: 0 },
    '10ml': { unitsSold: 0, totalMl: 0, revenue: 0 },
    '30ml': { unitsSold: 0, totalMl: 0, revenue: 0 },
  };

  const decantsByPerfumeSizeMap = new Map<
    string,
    {
      productId: string;
      name: string;
      brand: string;
      size: DecantSizeKey;
      unitsSold: number;
      totalMl: number;
      revenue: number;
    }
  >();

  const decantsByPerfumeTotalMap = new Map<
    string,
    {
      productId: string;
      name: string;
      brand: string;
      unitsSold: number;
      totalMl: number;
      revenue: number;
    }
  >();

  // Skincare accumulators
  let skincareTotalUnits = 0;
  let skincareTotalRevenue = 0;

  const skincareProductsMap = new Map<
    string,
    {
      productId: string;
      name: string;
      brand: string;
      subCategory: string;
      unitsSold: number;
      revenue: number;
    }
  >();

  const skincareBrandsMap = new Map<
    string,
    {
      brand: string;
      unitsSold: number;
      revenue: number;
      productKeys: Set<string>;
    }
  >();

  const skincareSubCatsMap = new Map<
    string,
    {
      category: string;
      unitsSold: number;
      revenue: number;
      productKeys: Set<string>;
    }
  >();

  const skincareDailyMap = new Map<
    string,
    {
      date: string;
      unitsSold: number;
      revenue: number;
      saleIds: Set<string>;
    }
  >();

  for (const sale of sales) {
    if (!isValidCompletedSale(sale, userId)) continue;
    if (sale.id && seenSaleIds.has(sale.id)) continue;
    if (sale.id) seenSaleIds.add(sale.id);

    validSalesCount++;
    const items = Array.isArray(sale.items) ? sale.items : [];
    if (items.length === 0) continue;

    const itemsSubtotal = items.reduce(
      (sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 0),
      0
    );
    const rawDiscount = Number(sale.globalDiscount ?? sale.discount ?? 0);
    const effectiveDiscount =
      itemsSubtotal > 0 && Math.abs(itemsSubtotal - rawDiscount - Number(sale.total || 0)) > 1e-6
        ? itemsSubtotal - Number(sale.total || 0)
        : rawDiscount;

    const saleDateKey = toLocalDateKey(sale.date);

    for (const item of items) {
      const qty = Number(item.quantity || 0);
      if (qty <= 0) continue;

      const inv = item.productId ? invLookup.get(item.productId) : undefined;
      const rawCategory = item.categoryType ?? inv?.categoryType;
      const category = normalizeCategory(rawCategory);

      const itemSubtotal = Number(item.price || 0) * qty;
      const itemDiscount =
        itemsSubtotal > 0 ? (effectiveDiscount * itemSubtotal) / itemsSubtotal : 0;
      const itemRevenue = itemSubtotal - itemDiscount;

      const resolvedName =
        cleanLabel(inv?.name) || stripSaleNameVariationSuffix(item.name || 'Producto sin nombre');
      const resolvedBrand = cleanLabel(inv?.brand) || 'Sin marca';
      const productKey = item.productId || normalizeKey(resolvedName);

      const decant = isDecantVariation(item.variationType);
      const isOpened = item.variationType === 'opened';
      const presentationKey = decant ? item.variationType! : isOpened ? 'opened' : 'sealed';
      const presentationLabel = decant
        ? `Decant ${DECANT_LABEL_MAP[item.variationType!]}`
        : isOpened
          ? 'Botella abierta'
          : category === 'Perfumes'
            ? 'Frasco sellado'
            : 'Estándar';

      totalUnitsSold += qty;
      totalRevenue += itemRevenue;

      // 1. General Top Products accumulation (distinguishing productId + commercial presentation)
      const generalKey = `${productKey}::${presentationKey}`;
      const existingGeneral = generalMap.get(generalKey);
      if (existingGeneral) {
        existingGeneral.unitsSold += qty;
        existingGeneral.revenue += itemRevenue;
      } else {
        generalMap.set(generalKey, {
          key: generalKey,
          productId: item.productId || productKey,
          name: resolvedName,
          brand: resolvedBrand,
          category,
          presentationLabel,
          isDecant: decant,
          unitsSold: qty,
          revenue: itemRevenue,
        });
      }

      // 2. Perfumes analytics
      if (category === 'Perfumes') {
        perfumeTotalRevenue += itemRevenue;

        if (decant) {
          const size = item.variationType!;
          const ml = DECANT_ML_MAP[size] * qty;
          perfumeDecantUnits += qty;
          perfumeDecantMl += ml;
          perfumeDecantRevenue += itemRevenue;

          decantsBySizeMap[size].unitsSold += qty;
          decantsBySizeMap[size].totalMl += ml;
          decantsBySizeMap[size].revenue += itemRevenue;

          const perfSizeKey = `${productKey}::${size}`;
          const existingPerfSize = decantsByPerfumeSizeMap.get(perfSizeKey);
          if (existingPerfSize) {
            existingPerfSize.unitsSold += qty;
            existingPerfSize.totalMl += ml;
            existingPerfSize.revenue += itemRevenue;
          } else {
            decantsByPerfumeSizeMap.set(perfSizeKey, {
              productId: item.productId || productKey,
              name: resolvedName,
              brand: resolvedBrand,
              size,
              unitsSold: qty,
              totalMl: ml,
              revenue: itemRevenue,
            });
          }

          const existingPerfTotal = decantsByPerfumeTotalMap.get(productKey);
          if (existingPerfTotal) {
            existingPerfTotal.unitsSold += qty;
            existingPerfTotal.totalMl += ml;
            existingPerfTotal.revenue += itemRevenue;
          } else {
            decantsByPerfumeTotalMap.set(productKey, {
              productId: item.productId || productKey,
              name: resolvedName,
              brand: resolvedBrand,
              unitsSold: qty,
              totalMl: ml,
              revenue: itemRevenue,
            });
          }
        } else if (!isOpened) {
          perfumeSealedUnits += qty;
          perfumeSealedRevenue += itemRevenue;
        }
      }

      // 3. Skincare analytics (strictly Skincare items only)
      if (category === 'Skincare') {
        skincareTotalUnits += qty;
        skincareTotalRevenue += itemRevenue;

        const resolvedSubCat = cleanLabel(inv?.category) || 'Sin categoría';
        const existingSk = skincareProductsMap.get(productKey);
        if (existingSk) {
          existingSk.unitsSold += qty;
          existingSk.revenue += itemRevenue;
        } else {
          skincareProductsMap.set(productKey, {
            productId: item.productId || productKey,
            name: resolvedName,
            brand: resolvedBrand,
            subCategory: resolvedSubCat,
            unitsSold: qty,
            revenue: itemRevenue,
          });
        }

        const brandKey = normalizeKey(resolvedBrand) || 'sin marca';
        const existingBrand = skincareBrandsMap.get(brandKey);
        if (existingBrand) {
          existingBrand.unitsSold += qty;
          existingBrand.revenue += itemRevenue;
          existingBrand.productKeys.add(productKey);
        } else {
          skincareBrandsMap.set(brandKey, {
            brand: resolvedBrand,
            unitsSold: qty,
            revenue: itemRevenue,
            productKeys: new Set([productKey]),
          });
        }

        const subCatKey = normalizeKey(resolvedSubCat) || 'sin categoría';
        const existingSubCat = skincareSubCatsMap.get(subCatKey);
        if (existingSubCat) {
          existingSubCat.unitsSold += qty;
          existingSubCat.revenue += itemRevenue;
          existingSubCat.productKeys.add(productKey);
        } else {
          skincareSubCatsMap.set(subCatKey, {
            category: resolvedSubCat,
            unitsSold: qty,
            revenue: itemRevenue,
            productKeys: new Set([productKey]),
          });
        }

        const existingDay = skincareDailyMap.get(saleDateKey);
        if (existingDay) {
          existingDay.unitsSold += qty;
          existingDay.revenue += itemRevenue;
          existingDay.saleIds.add(sale.id || `${saleDateKey}-${validSalesCount}`);
        } else {
          skincareDailyMap.set(saleDateKey, {
            date: saleDateKey,
            unitsSold: qty,
            revenue: itemRevenue,
            saleIds: new Set([sale.id || `${saleDateKey}-${validSalesCount}`]),
          });
        }
      }
    }
  }

  // Finalize General Top 10
  const topProducts: TopProductRow[] = Array.from(generalMap.values())
    .sort((a, b) => {
      if (b.unitsSold !== a.unitsSold) return b.unitsSold - a.unitsSold;
      if (Math.abs(b.revenue - a.revenue) > 1e-6) return b.revenue - a.revenue;
      const nameCmp = a.name.localeCompare(b.name, 'es');
      if (nameCmp !== 0) return nameCmp;
      return a.presentationLabel.localeCompare(b.presentationLabel, 'es');
    })
    .slice(0, 10)
    .map((row, idx) => ({
      rank: idx + 1,
      ...row,
    }));

  // Finalize Perfumes analytics
  const totalPerfumeCommercialUnits = perfumeSealedUnits + perfumeDecantUnits;
  const decantShareOfPerfumeUnits =
    totalPerfumeCommercialUnits > 0
      ? (perfumeDecantUnits / totalPerfumeCommercialUnits) * 100
      : 0;

  const decantsBySize: DecantSizeStat[] = (['5ml', '10ml', '30ml'] as DecantSizeKey[])
    .map((size) => {
      const entry = decantsBySizeMap[size];
      return {
        size,
        label: DECANT_LABEL_MAP[size],
        mlPerUnit: DECANT_ML_MAP[size],
        unitsSold: entry.unitsSold,
        totalMl: entry.totalMl,
        revenue: entry.revenue,
        shareOfDecantsPercent:
          perfumeDecantUnits > 0 ? (entry.unitsSold / perfumeDecantUnits) * 100 : 0,
      };
    })
    .sort((a, b) => {
      if (b.unitsSold !== a.unitsSold) return b.unitsSold - a.unitsSold;
      if (Math.abs(b.revenue - a.revenue) > 1e-6) return b.revenue - a.revenue;
      return a.mlPerUnit - b.mlPerUnit;
    });

  const topSize =
    decantsBySize.length > 0 && decantsBySize[0].unitsSold > 0 ? decantsBySize[0] : null;

  const decantsByPerfume: DecantPerfumeRow[] = Array.from(decantsByPerfumeSizeMap.values())
    .sort((a, b) => {
      if (b.unitsSold !== a.unitsSold) return b.unitsSold - a.unitsSold;
      if (Math.abs(b.revenue - a.revenue) > 1e-6) return b.revenue - a.revenue;
      const nameCmp = a.name.localeCompare(b.name, 'es');
      if (nameCmp !== 0) return nameCmp;
      return DECANT_ML_MAP[a.size] - DECANT_ML_MAP[b.size];
    })
    .map((row, idx) => ({
      rank: idx + 1,
      ...row,
      sizeLabel: DECANT_LABEL_MAP[row.size],
    }));

  const sortedPerfumeTotals = Array.from(decantsByPerfumeTotalMap.values()).sort((a, b) => {
    if (b.unitsSold !== a.unitsSold) return b.unitsSold - a.unitsSold;
    if (Math.abs(b.revenue - a.revenue) > 1e-6) return b.revenue - a.revenue;
    return a.name.localeCompare(b.name, 'es');
  });
  const topDecantPerfume = sortedPerfumeTotals.length > 0 ? sortedPerfumeTotals[0] : null;

  // Finalize Skincare analytics
  const skincareAllProducts: SkincareProductRow[] = Array.from(skincareProductsMap.values())
    .sort((a, b) => {
      if (b.unitsSold !== a.unitsSold) return b.unitsSold - a.unitsSold;
      if (Math.abs(b.revenue - a.revenue) > 1e-6) return b.revenue - a.revenue;
      return a.name.localeCompare(b.name, 'es');
    })
    .map((row, idx) => ({
      rank: idx + 1,
      ...row,
      shareOfUnitsPercent:
        skincareTotalUnits > 0 ? (row.unitsSold / skincareTotalUnits) * 100 : 0,
      shareOfRevenuePercent:
        skincareTotalRevenue > 0 ? (row.revenue / skincareTotalRevenue) * 100 : 0,
    }));

  const skincareTopProducts = skincareAllProducts.slice(0, 10);

  const skincareTopBrands: SkincareBrandRow[] = Array.from(skincareBrandsMap.values())
    .sort((a, b) => {
      if (b.unitsSold !== a.unitsSold) return b.unitsSold - a.unitsSold;
      if (Math.abs(b.revenue - a.revenue) > 1e-6) return b.revenue - a.revenue;
      return a.brand.localeCompare(b.brand, 'es');
    })
    .map((row, idx) => ({
      rank: idx + 1,
      brand: row.brand,
      unitsSold: row.unitsSold,
      revenue: row.revenue,
      distinctProductsCount: row.productKeys.size,
      shareOfUnitsPercent:
        skincareTotalUnits > 0 ? (row.unitsSold / skincareTotalUnits) * 100 : 0,
    }));

  const skincareBySubCategory: SkincareSubCategoryRow[] = Array.from(skincareSubCatsMap.values())
    .sort((a, b) => {
      if (b.unitsSold !== a.unitsSold) return b.unitsSold - a.unitsSold;
      if (Math.abs(b.revenue - a.revenue) > 1e-6) return b.revenue - a.revenue;
      return a.category.localeCompare(b.category, 'es');
    })
    .map((row) => ({
      category: row.category,
      unitsSold: row.unitsSold,
      revenue: row.revenue,
      distinctProductsCount: row.productKeys.size,
      shareOfUnitsPercent:
        skincareTotalUnits > 0 ? (row.unitsSold / skincareTotalUnits) * 100 : 0,
    }));

  const skincareDailyEvolution: SkincareDailyPoint[] = Array.from(skincareDailyMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((row) => ({
      date: row.date,
      unitsSold: row.unitsSold,
      revenue: row.revenue,
      salesCount: row.saleIds.size,
    }));

  return {
    validSalesCount,
    totalUnitsSold,
    totalRevenue,
    topProducts,
    perfumes: {
      totalCommercialUnits: totalPerfumeCommercialUnits,
      totalRevenue: perfumeTotalRevenue,
      sealed: {
        unitsSold: perfumeSealedUnits,
        revenue: perfumeSealedRevenue,
      },
      decants: {
        unitsSold: perfumeDecantUnits,
        totalMl: perfumeDecantMl,
        revenue: perfumeDecantRevenue,
        shareOfPerfumeUnitsPercent: decantShareOfPerfumeUnits,
        bySize: decantsBySize,
        topSize,
        byPerfume: decantsByPerfume,
        topDecantPerfume,
      },
    },
    skincare: {
      summary: {
        totalUnitsSold: skincareTotalUnits,
        totalRevenue: skincareTotalRevenue,
        distinctProductsCount: skincareProductsMap.size,
        topBrand: skincareTopBrands.length > 0 ? skincareTopBrands[0] : null,
        topProduct: skincareAllProducts.length > 0 ? skincareAllProducts[0] : null,
      },
      topProducts: skincareTopProducts,
      topBrands: skincareTopBrands,
      bySubCategory: skincareBySubCategory,
      dailyEvolution: skincareDailyEvolution,
    },
  };
}
