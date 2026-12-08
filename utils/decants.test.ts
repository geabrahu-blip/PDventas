import { describe, it, expect } from 'vitest';
import {
  getDecantConfig,
  getTotalDecantsStock,
  buildDecantSizeToggleUpdate,
  buildDecantMigrationPayload,
  comparePerfumesByDecants,
} from './decants';
import { InventoryItem } from '../types';

const makePerfume = (overrides: Partial<InventoryItem> = {}): InventoryItem => ({
  id: 'inv-1',
  productId: 'prod-1',
  storeId: 'bodega',
  units: 5,
  name: 'Perfume Test',
  categoryType: 'Perfumes',
  image: '',
  priceBs: 0,
  wholesalePrice: 0,
  sellingPrice: 500,
  ...overrides,
});

describe('decants helpers', () => {
  it('maintains backward compatibility: legacy hasDecants=true enables 5ml and disables 10ml/30ml', () => {
    const legacy = makePerfume({ hasDecants: true, decants5ml: 4 });
    const cfg = getDecantConfig(legacy);
    expect(cfg).toEqual({
      enabled5ml: true,
      enabled10ml: false,
      enabled30ml: false,
      hasAny: true,
      enabledCount: 1,
      needsMigration: true,
    });
  });

  it('respects explicit per-size booleans over legacy hasDecants', () => {
    const modern = makePerfume({
      hasDecants: true,
      decant5mlEnabled: false,
      decant10mlEnabled: true,
      decant30mlEnabled: true,
    });
    const cfg = getDecantConfig(modern);
    expect(cfg.enabled5ml).toBe(false);
    expect(cfg.enabled10ml).toBe(true);
    expect(cfg.enabled30ml).toBe(true);
    expect(cfg.enabledCount).toBe(2);
    expect(cfg.needsMigration).toBe(false);
  });

  it('toggles individual sizes without losing existing prices or stock and auto-fills missing prices', () => {
    const legacy = makePerfume({ hasDecants: true, decant5mlPrice: 45, sellingPrice: 500 });
    const patch = buildDecantSizeToggleUpdate(legacy, '10ml', true);
    expect(patch.decant5mlEnabled).toBe(true);
    expect(patch.decant10mlEnabled).toBe(true);
    expect(patch.decant30mlEnabled).toBe(false);
    expect(patch.hasDecants).toBe(true);
    expect(patch.decant10mlPrice).toBe(85); // 5ml=45 -> 10ml = 45*2 - 5 = 85
    expect(patch.decant5mlPrice).toBeUndefined(); // does not overwrite existing
  });

  it('builds migration payload preserving 5ml active and preparing 10ml/30ml prices', () => {
    const legacy = makePerfume({ hasDecants: true, decant5mlPrice: 50, sellingPrice: 500 });
    const payload = buildDecantMigrationPayload(legacy);
    expect(payload.decant5mlEnabled).toBe(true);
    expect(payload.decant10mlEnabled).toBe(false);
    expect(payload.decant30mlEnabled).toBe(false);
    expect(payload.hasDecants).toBe(true);
    expect(payload.decant5mlPrice).toBeUndefined(); // preserves existing 50
    expect(payload.decant10mlPrice).toBe(85);
    expect(payload.decant30mlPrice).toBe(250);
  });

  it('sorts perfumes with decants bidirectionally (desc and asc) by total decant stock, then enabled sizes, then bottle stock', () => {
    const highStock = makePerfume({
      id: '1',
      name: 'Alpha',
      decant5mlEnabled: true,
      decant10mlEnabled: true,
      decant30mlEnabled: false,
      decants5ml: 6,
      decants10ml: 4, // total 10
      units: 2,
    });
    const zeroStockMoreSizes = makePerfume({
      id: '2',
      name: 'Beta',
      decant5mlEnabled: true,
      decant10mlEnabled: true,
      decant30mlEnabled: true,
      decants5ml: 0,
      decants10ml: 0,
      decants30ml: 0, // total 0, 3 sizes
      units: 1,
    });
    const zeroStockFewerSizes = makePerfume({
      id: '3',
      name: 'Gamma',
      decant5mlEnabled: true,
      decant10mlEnabled: false,
      decant30mlEnabled: false,
      decants5ml: 0, // total 0, 1 size
      units: 10,
    });

    expect(getTotalDecantsStock(highStock)).toBe(10);

    const desc = [zeroStockFewerSizes, highStock, zeroStockMoreSizes].sort((a, b) =>
      comparePerfumesByDecants(a, b, 'desc')
    );
    expect(desc.map(p => p.id)).toEqual(['1', '2', '3']);

    const asc = [zeroStockFewerSizes, highStock, zeroStockMoreSizes].sort((a, b) =>
      comparePerfumesByDecants(a, b, 'asc')
    );
    expect(asc.map(p => p.id)).toEqual(['3', '2', '1']);
  });
});
