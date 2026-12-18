import { describe, it, expect } from 'vitest';
import {
  getAvailableDecants,
  hasAvailableDecants,
  hasRealAvailability,
  isDecantSizeEnabled,
  isSealedAvailable,
  isVisibleInPublicCatalog,
} from './decants';
import { isDecantSizeEnabled as pricingIsDecantSizeEnabled } from './pricing';
import type { InventoryItem } from '../types';

const makePerfume = (overrides: Partial<InventoryItem> = {}): InventoryItem => ({
  id: 'perf-1',
  productId: 'prod-1',
  storeId: 'bodega',
  units: 2,
  name: 'Khamrah',
  brand: 'Lattafa',
  categoryType: 'Perfumes',
  image: 'https://example.com/k.webp',
  priceBs: 100,
  wholesalePrice: 120,
  sellingPrice: 320,
  hasDecants: true,
  decant5mlEnabled: true,
  decant10mlEnabled: true,
  decant30mlEnabled: false,
  decants5ml: 4,
  decant5mlPrice: 40,
  decants10ml: 0,
  decant10mlPrice: 75,
  decants30ml: 5,
  decant30mlPrice: 220,
  ...overrides,
});

describe('Disponibilidad real del catálogo (M2)', () => {
  it('unifica isDecantSizeEnabled entre decants.ts y pricing.ts', () => {
    expect(pricingIsDecantSizeEnabled).toBe(isDecantSizeEnabled);
  });

  it('producto con stock sellado > 0 está disponible y visible', () => {
    const skincare = makePerfume({
      categoryType: 'Skincare',
      hasDecants: false,
      units: 3,
    });
    expect(isSealedAvailable(skincare)).toBe(true);
    expect(hasRealAvailability(skincare)).toBe(true);
    expect(isVisibleInPublicCatalog(skincare)).toBe(true);
  });

  it('producto sin stock sellado (0) pero con decants habilitados > 0 sigue visible', () => {
    const perfume = makePerfume({ units: 0, decants5ml: 4, decants10ml: 0 });
    expect(isSealedAvailable(perfume)).toBe(false);
    expect(hasAvailableDecants(perfume)).toBe(true);
    expect(hasRealAvailability(perfume)).toBe(true);
    expect(isVisibleInPublicCatalog(perfume)).toBe(true);
  });

  it('producto sin stock en ninguna presentación NO está disponible ni visible', () => {
    const perfume = makePerfume({ units: 0, decants5ml: 0, decants10ml: 0, decants30ml: 5 });
    // 30ml tiene stock 5 pero está deshabilitado -> no cuenta
    expect(getAvailableDecants(perfume)).toEqual([]);
    expect(hasRealAvailability(perfume)).toBe(false);
    expect(isVisibleInPublicCatalog(perfume)).toBe(false);

    // Documento con units ausente (undefined) NO se interpreta como 1
    const missingUnits = { ...perfume, units: undefined as unknown as number, hasDecants: false };
    expect(isSealedAvailable(missingUnits)).toBe(false);
    expect(isVisibleInPublicCatalog(missingUnits)).toBe(false);
  });

  it('filtra tamaños de decant agotados (0) y devuelve solo los disponibles', () => {
    const perfume = makePerfume({
      decant5mlEnabled: true,
      decants5ml: 4,
      decant10mlEnabled: true,
      decants10ml: 0,
      decant30mlEnabled: true,
      decants30ml: 2,
    });
    expect(getAvailableDecants(perfume).map((d) => d.size)).toEqual(['5ml', '30ml']);
  });

  it('respeta ocultamiento manual (hidden) independientemente del stock', () => {
    const hiddenWithStock = makePerfume({ units: 5, decants5ml: 4, hidden: true });
    expect(hasRealAvailability(hiddenWithStock)).toBe(true);
    expect(isVisibleInPublicCatalog(hiddenWithStock)).toBe(false);

    const unhiddenWithStock = makePerfume({ units: 5, decants5ml: 4, hidden: false });
    expect(isVisibleInPublicCatalog(unhiddenWithStock)).toBe(true);

    const unhiddenNoStock = makePerfume({ units: 0, decants5ml: 0, decants10ml: 0, hidden: false });
    expect(isVisibleInPublicCatalog(unhiddenNoStock)).toBe(false);
  });

  it('mantiene compatibilidad con documentos antiguos sin campo hidden ni flags por tamaño', () => {
    const legacyPerfume: Partial<InventoryItem> = {
      id: 'legacy-1',
      categoryType: 'Perfumes',
      units: 0,
      hasDecants: true,
      decants5ml: 2,
      decant5mlPrice: 40,
    };
    expect(isVisibleInPublicCatalog(legacyPerfume)).toBe(true);
    expect(getAvailableDecants(legacyPerfume).map((d) => d.size)).toEqual(['5ml']);
  });
});
