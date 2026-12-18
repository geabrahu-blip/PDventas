import { describe, it, expect } from 'vitest';
import {
  aggregateDeliveryItems,
  applyDeliveryToInventoryItems,
  getAvailableVariationsForProduct,
  getStockFieldForVariation,
  getVariationLabel,
  toDateTimeLocalValue,
  validateDeliveryItemAgainstProduct,
  validateVoidReason,
} from './deliveries';
import type { InventoryItem } from '../types';

const makeProduct = (overrides: Partial<InventoryItem> = {}): InventoryItem => ({
  id: 'p1',
  productId: 'prod-1',
  storeId: 'bodega',
  units: 2,
  name: 'Khamrah',
  categoryType: 'Perfumes',
  image: '',
  priceBs: 100,
  wholesalePrice: 120,
  sellingPrice: 250,
  hasDecants: true,
  decant5mlEnabled: true,
  decant10mlEnabled: false,
  decant30mlEnabled: true,
  decants5ml: 1,
  decants10ml: 0,
  decants30ml: 0,
  ...overrides,
});

describe('utils/deliveries', () => {
  it('mapea variationType a campo de stock y etiqueta', () => {
    expect(getStockFieldForVariation('sealed')).toBe('units');
    expect(getStockFieldForVariation('5ml')).toBe('decants5ml');
    expect(getStockFieldForVariation('10ml')).toBe('decants10ml');
    expect(getStockFieldForVariation('30ml')).toBe('decants30ml');
    expect(getVariationLabel('sealed')).toBe('Sellado');
    expect(getVariationLabel('10ml')).toBe('Decant 10ml');
  });

  it('retorna variaciones disponibles según categoryType y getDecantConfig', () => {
    expect(getAvailableVariationsForProduct(makeProduct())).toEqual(['sealed', '5ml', '30ml']);
    expect(
      getAvailableVariationsForProduct(
        makeProduct({ categoryType: 'Skincare', hasDecants: true, decant5mlEnabled: true })
      )
    ).toEqual(['sealed']);
    expect(
      getAvailableVariationsForProduct(
        makeProduct({
          hasDecants: true,
          decant5mlEnabled: undefined,
          decant10mlEnabled: undefined,
          decant30mlEnabled: undefined,
        })
      )
    ).toEqual(['sealed', '5ml']);
  });

  it('valida ítems contra el producto', () => {
    const perfume = makeProduct();
    const skincare = makeProduct({ name: 'Serum', categoryType: 'Skincare' });

    expect(
      validateDeliveryItemAgainstProduct({ productId: 'p1', variationType: 'sealed', quantity: 2 }, perfume).valid
    ).toBe(true);
    expect(
      validateDeliveryItemAgainstProduct({ productId: 'p1', variationType: '5ml', quantity: 3 }, perfume).valid
    ).toBe(true);

    const disabledSize = validateDeliveryItemAgainstProduct(
      { productId: 'p1', variationType: '10ml', quantity: 1 },
      perfume
    );
    expect(disabledSize.valid).toBe(false);

    const nonPerfumeDecant = validateDeliveryItemAgainstProduct(
      { productId: 'p2', variationType: '5ml', quantity: 1 },
      skincare
    );
    expect(nonPerfumeDecant.valid).toBe(false);

    expect(
      validateDeliveryItemAgainstProduct({ productId: 'p1', variationType: 'sealed', quantity: 0 }, perfume).valid
    ).toBe(false);
    expect(
      validateDeliveryItemAgainstProduct({ productId: 'p1', variationType: 'sealed', quantity: 1.5 }, perfume).valid
    ).toBe(false);
  });

  it('acumula ítems repetidos por productId + variationType y preserva distintos tipos', () => {
    const result = aggregateDeliveryItems([
      { productId: 'p1', name: 'Khamrah', categoryType: 'Perfumes', variationType: 'sealed', quantity: 2 },
      { productId: 'p1', name: 'Khamrah', categoryType: 'Perfumes', variationType: '5ml', quantity: 4 },
      { productId: 'p1', name: 'Khamrah', categoryType: 'Perfumes', variationType: 'sealed', quantity: 3 },
    ]);

    expect(result).toEqual([
      { productId: 'p1', name: 'Khamrah', categoryType: 'Perfumes', variationType: 'sealed', quantity: 5 },
      { productId: 'p1', name: 'Khamrah', categoryType: 'Perfumes', variationType: '5ml', quantity: 4 },
    ]);
  });

  it('rechaza cantidades inválidas al acumular', () => {
    expect(() =>
      aggregateDeliveryItems([
        { productId: 'p1', name: 'Khamrah', categoryType: 'Perfumes', variationType: 'sealed', quantity: -1 },
      ])
    ).toThrow();
  });

  it('valida motivo de anulación (mínimo 5 caracteres)', () => {
    expect(validateVoidReason('  abc ').valid).toBe(false);
    expect(validateVoidReason('   Error de carga  ')).toEqual({
      valid: true,
      trimmed: 'Error de carga',
    });
  });

  it('aplica delta de entrega al inventario local (add y subtract)', () => {
    const inv = [makeProduct({ id: 'p1', units: 2, decants5ml: 1 }), makeProduct({ id: 'p2', units: 5 })];
    const items = [
      { productId: 'p1', variationType: 'sealed' as const, quantity: 3 },
      { productId: 'p1', variationType: '5ml' as const, quantity: 2 },
    ];

    const added = applyDeliveryToInventoryItems(inv, items, 'add');
    expect(added).toHaveLength(1);
    expect(added[0].units).toBe(5);
    expect(added[0].decants5ml).toBe(3);

    const subtracted = applyDeliveryToInventoryItems(added, items, 'subtract');
    expect(subtracted[0].units).toBe(2);
    expect(subtracted[0].decants5ml).toBe(1);
  });

  it('formatea datetime-local correctamente', () => {
    const d = new Date(2026, 11, 18, 9, 5);
    expect(toDateTimeLocalValue(d)).toBe('2026-12-18T09:05');
  });
});
