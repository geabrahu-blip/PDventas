import { describe, it, expect } from 'vitest';
import {
  calculateDiscountPercent,
  resolveSaleDiscountInfo,
  validateAndNormalizeSaleTotals,
} from './discounts';

describe('utils/discounts (M3)', () => {
  it('calcula porcentaje equivalente correctamente y devuelve null si subtotal <= 0', () => {
    expect(calculateDiscountPercent(1000, 150)).toBe(15);
    expect(calculateDiscountPercent(1000, 0)).toBe(0);
    expect(calculateDiscountPercent(300, 100)).toBe(33.33);
    expect(calculateDiscountPercent(0, 10)).toBeNull();
    expect(calculateDiscountPercent(100, -5)).toBeNull();
  });

  it('valida y normaliza totales con descuento libre > Bs 20', () => {
    const res = validateAndNormalizeSaleTotals(1000, 150, 850, [
      { price: 500, quantity: 2 },
    ]);
    expect(res).toEqual({
      subtotal: 1000,
      discount: 150,
      discountPercent: 15,
      total: 850,
    });
  });

  it('rechaza descuentos negativos, mayores al subtotal, o totales manipulados', () => {
    expect(() => validateAndNormalizeSaleTotals(1000, -10, 1010)).toThrow(/negativo/i);
    expect(() => validateAndNormalizeSaleTotals(1000, 1050, 0)).toThrow(/superar el subtotal/i);
    expect(() => validateAndNormalizeSaleTotals(1000, 150, 500)).toThrow(/no coincide/i);
    expect(() =>
      validateAndNormalizeSaleTotals(1000, 150, 850, [{ price: 200, quantity: 2 }])
    ).toThrow(/suma de los productos/i);
  });

  it('resuelve descuentos en ventas nuevas e históricas sin inventar datos', () => {
    // Venta nueva completa
    expect(
      resolveSaleDiscountInfo({
        subtotal: 1000,
        globalDiscount: 150,
        discount: 150,
        discountPercent: 15,
        discountReason: 'Promoción de decants',
        total: 850,
      })
    ).toEqual({
      subtotal: 1000,
      discount: 150,
      discountPercent: 15,
      total: 850,
      reason: 'Promoción de decants',
    });

    // Venta histórica sin discountPercent ni motivo, pero con subtotal y discount válidos
    expect(
      resolveSaleDiscountInfo({
        subtotal: 200,
        discount: 20,
        total: 180,
      })
    ).toEqual({
      subtotal: 200,
      discount: 20,
      discountPercent: 10,
      total: 180,
      reason: null,
    });

    // Venta histórica incompleta (sin subtotal ni discount)
    expect(
      resolveSaleDiscountInfo({
        subtotal: undefined as unknown as number,
        total: 120,
      })
    ).toEqual({
      subtotal: null,
      discount: null,
      discountPercent: null,
      total: 120,
      reason: null,
    });
  });
});
