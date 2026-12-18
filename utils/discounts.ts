import { Sale, SaleItem } from '../types';

export const roundCurrency = (value: number): number => {
  return Math.round((value + Number.EPSILON) * 100) / 100;
};

export const calculateDiscountPercent = (
  subtotal: number,
  discount: number
): number | null => {
  if (
    typeof subtotal !== 'number' ||
    typeof discount !== 'number' ||
    !Number.isFinite(subtotal) ||
    !Number.isFinite(discount) ||
    subtotal <= 0 ||
    discount < 0
  ) {
    return null;
  }
  if (discount === 0) return 0;
  return roundCurrency((discount / subtotal) * 100);
};

export interface NormalizedSaleTotals {
  subtotal: number;
  discount: number;
  discountPercent: number;
  total: number;
}

export const validateAndNormalizeSaleTotals = (
  subtotal: number,
  rawDiscount: number,
  rawTotal?: number,
  items?: Pick<SaleItem, 'price' | 'quantity'>[]
): NormalizedSaleTotals => {
  if (typeof subtotal !== 'number' || !Number.isFinite(subtotal) || subtotal < 0) {
    throw new Error('El subtotal de la venta no es válido.');
  }
  if (typeof rawDiscount !== 'number' || !Number.isFinite(rawDiscount) || rawDiscount < 0) {
    throw new Error('El descuento global no puede ser negativo.');
  }

  const normalizedSubtotal = roundCurrency(subtotal);
  const normalizedDiscount = roundCurrency(rawDiscount);

  if (normalizedDiscount > normalizedSubtotal) {
    throw new Error('El descuento global no puede superar el subtotal de la venta.');
  }

  if (Array.isArray(items) && items.length > 0) {
    const itemsSum = roundCurrency(
      items.reduce(
        (sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 0),
        0
      )
    );
    if (Math.abs(itemsSum - normalizedSubtotal) > 0.01) {
      throw new Error('El subtotal no coincide con la suma de los productos.');
    }
  }

  const normalizedTotal = roundCurrency(normalizedSubtotal - normalizedDiscount);
  if (normalizedTotal < 0) {
    throw new Error('El total final de la venta no puede ser negativo.');
  }

  if (rawTotal !== undefined) {
    if (typeof rawTotal !== 'number' || !Number.isFinite(rawTotal) || rawTotal < 0) {
      throw new Error('El total final de la venta no es válido.');
    }
    if (Math.abs(roundCurrency(rawTotal) - normalizedTotal) > 0.01) {
      throw new Error('El total final no coincide con subtotal menos descuento.');
    }
  }

  const discountPercent = calculateDiscountPercent(normalizedSubtotal, normalizedDiscount) ?? 0;

  return {
    subtotal: normalizedSubtotal,
    discount: normalizedDiscount,
    discountPercent,
    total: normalizedTotal,
  };
};

export interface SaleDiscountInfo {
  subtotal: number | null;
  discount: number | null;
  discountPercent: number | null;
  total: number;
  reason: string | null;
}

export const resolveSaleDiscountInfo = (
  sale: Pick<
    Sale,
    'subtotal' | 'total' | 'discount' | 'globalDiscount' | 'discountPercent' | 'discountReason'
  >
): SaleDiscountInfo => {
  const subtotal =
    typeof sale.subtotal === 'number' && Number.isFinite(sale.subtotal) ? sale.subtotal : null;

  const rawDiscount = sale.globalDiscount ?? sale.discount;
  const discount =
    typeof rawDiscount === 'number' && Number.isFinite(rawDiscount) ? rawDiscount : null;

  let discountPercent: number | null = null;
  if (typeof sale.discountPercent === 'number' && Number.isFinite(sale.discountPercent)) {
    discountPercent = sale.discountPercent;
  } else if (subtotal !== null && subtotal > 0 && discount !== null && discount >= 0) {
    discountPercent = calculateDiscountPercent(subtotal, discount);
  }

  const reason =
    typeof sale.discountReason === 'string' && sale.discountReason.trim()
      ? sale.discountReason.trim()
      : null;

  return {
    subtotal,
    discount,
    discountPercent,
    total: typeof sale.total === 'number' && Number.isFinite(sale.total) ? sale.total : 0,
    reason,
  };
};
