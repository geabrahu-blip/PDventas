import type { InventoryItem, Sale } from '../types';

export type ReportCategory = 'Perfumes' | 'Skincare' | 'Otros';

export interface CategorySalesSummary {
  category: ReportCategory;
  cash: number;
  qr: number;
  total: number;
  itemCount: number;
}

export interface SalesByCategoryReport {
  rows: CategorySalesSummary[];
  byCategory: Record<ReportCategory, CategorySalesSummary>;
  totals: {
    cash: number;
    qr: number;
    total: number;
    itemCount: number;
  };
}

type InventoryCategoryLookup = Pick<InventoryItem, 'id' | 'categoryType'> & {
  productId?: string;
};

function normalizeReportCategory(raw?: string): ReportCategory {
  if (!raw) return 'Otros';
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'perfumes') return 'Perfumes';
  if (normalized === 'skincare') return 'Skincare';
  return 'Otros';
}

function buildCategoryLookup(inventory: InventoryCategoryLookup[]): Map<string, string> {
  const byId = new Map<string, string>();
  const byProductId = new Map<string, string>();

  for (const inv of inventory) {
    if (!inv.categoryType) continue;
    if (inv.id && !byId.has(inv.id)) {
      byId.set(inv.id, inv.categoryType);
    }
    if (inv.productId && !byProductId.has(inv.productId)) {
      byProductId.set(inv.productId, inv.categoryType);
    }
  }

  for (const [productId, categoryType] of byProductId.entries()) {
    if (!byId.has(productId)) {
      byId.set(productId, categoryType);
    }
  }

  return byId;
}

function createEmptySummary(category: ReportCategory): CategorySalesSummary {
  return { category, cash: 0, qr: 0, total: 0, itemCount: 0 };
}

function getPaymentRatios(sale: Sale): { cashRatio: number; qrRatio: number } {
  if (sale.paymentMethod === 'Cash') {
    return { cashRatio: 1, qrRatio: 0 };
  }
  if (sale.paymentMethod === 'QR') {
    return { cashRatio: 0, qrRatio: 1 };
  }
  if (sale.paymentMethod === 'Mixto' && sale.total > 0) {
    const amountCash = sale.amountCash ?? 0;
    const amountQR = sale.amountQR ?? 0;
    return {
      cashRatio: amountCash / sale.total,
      qrRatio: amountQR / sale.total,
    };
  }
  return { cashRatio: 0, qrRatio: 0 };
}

export function calculateSalesByCategory(
  sales: Sale[],
  inventory: InventoryCategoryLookup[],
  userId?: string
): SalesByCategoryReport {
  const lookup = buildCategoryLookup(inventory);
  const byCategory: Record<ReportCategory, CategorySalesSummary> = {
    Perfumes: createEmptySummary('Perfumes'),
    Skincare: createEmptySummary('Skincare'),
    Otros: createEmptySummary('Otros'),
  };

  for (const sale of sales) {
    if (sale.status === 'PENDING_QR') continue;
    if (userId !== undefined && sale.userId !== userId) continue;

    const { cashRatio, qrRatio } = getPaymentRatios(sale);
    const items = sale.items ?? [];
    const itemsSubtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);

    if (items.length === 0) {
      if (sale.total !== 0) {
        byCategory.Otros.total += sale.total;
        byCategory.Otros.cash += sale.total * cashRatio;
        byCategory.Otros.qr += sale.total * qrRatio;
      }
      continue;
    }

    const rawDiscount = sale.globalDiscount ?? sale.discount ?? 0;
    const effectiveDiscount =
      itemsSubtotal > 0 && Math.abs(itemsSubtotal - rawDiscount - sale.total) > 1e-6
        ? itemsSubtotal - sale.total
        : rawDiscount;

    for (const item of items) {
      const rawCategory = item.categoryType ?? lookup.get(item.productId);
      const category = normalizeReportCategory(rawCategory);
      const itemSubtotal = item.price * item.quantity;
      const itemDiscount =
        itemsSubtotal > 0 ? (effectiveDiscount * itemSubtotal) / itemsSubtotal : 0;
      const itemRevenue = itemSubtotal - itemDiscount;

      const bucket = byCategory[category];
      bucket.itemCount += item.quantity;
      bucket.total += itemRevenue;
      bucket.cash += itemRevenue * cashRatio;
      bucket.qr += itemRevenue * qrRatio;
    }
  }

  const rows: CategorySalesSummary[] = [byCategory.Perfumes, byCategory.Skincare];
  if (byCategory.Otros.itemCount > 0 || Math.abs(byCategory.Otros.total) > 1e-6) {
    rows.push(byCategory.Otros);
  }

  const totals = {
    cash: byCategory.Perfumes.cash + byCategory.Skincare.cash + byCategory.Otros.cash,
    qr: byCategory.Perfumes.qr + byCategory.Skincare.qr + byCategory.Otros.qr,
    total: byCategory.Perfumes.total + byCategory.Skincare.total + byCategory.Otros.total,
    itemCount:
      byCategory.Perfumes.itemCount + byCategory.Skincare.itemCount + byCategory.Otros.itemCount,
  };

  return { rows, byCategory, totals };
}
