import { describe, it, expect } from 'vitest';
import {
  buildInventoryLookup,
  classifyMovement,
  dateStringToEndTimestamp,
  dateStringToStartTimestamp,
  filterMovements,
  formatMovementQuantity,
  formatMovementVariation,
  formatStockTransition,
  getDefaultSevenDayRange,
  getMovementDirection,
  isMovementQuantityUnavailable,
  resolveMovementProductName,
  resolveMovementVariation,
  validateAdjustReason,
} from './movements';
import type { InventoryItem, KardexLog } from '../types';

const makeInv = (overrides: Partial<InventoryItem> = {}): InventoryItem => ({
  id: 'inv-1',
  productId: 'prod-1',
  storeId: 'bodega',
  units: 10,
  name: 'Khamrah',
  brand: 'Lattafa',
  image: '',
  priceBs: 100,
  wholesalePrice: 120,
  sellingPrice: 250,
  ...overrides,
});

const makeLog = (overrides: Partial<KardexLog> = {}): KardexLog => ({
  id: 'k-1',
  productId: 'inv-1',
  quantity: 2,
  date: '2026-12-18',
  reason: 'Ajuste manual',
  timestamp: 1700000000000,
  type: 'ENTRADA',
  ...overrides,
});

describe('utils/movements', () => {
  it('valida motivo obligatorio (min 5) solo al restar stock', () => {
    expect(validateAdjustReason(5, '').valid).toBe(true);
    expect(validateAdjustReason(0, '').valid).toBe(true);
    expect(validateAdjustReason(-1, '  abc ').valid).toBe(false);
    expect(validateAdjustReason(-2, 'Frasco roto').valid).toBe(true);
  });

  it('clasifica movimientos nuevos y antiguos correctamente sin confundir POS', () => {
    expect(classifyMovement({ source: 'ADMIN_ADJUST', reason: 'Venta POS' })).toBe('ADMIN_ADJUST');
    expect(classifyMovement({ source: 'DELIVERY', reason: 'Entrega d1', deliveryId: 'd1' })).toBe('DELIVERY');
    expect(classifyMovement({ source: 'DELIVERY', reason: 'Anulación entrega d1: error', deliveryId: 'd1' })).toBe('DELIVERY_VOID');
    expect(classifyMovement({ reason: 'Venta POS' })).toBe('POS_SALE');
    expect(classifyMovement({ reason: 'Venta POS (Decant 5ml)' })).toBe('POS_SALE');
    expect(classifyMovement({ reason: 'Anulación de Venta' })).toBe('SALE_CANCEL');
    expect(classifyMovement({ reason: 'Anulación de Venta (Decant 10ml)' })).toBe('SALE_CANCEL');
    expect(classifyMovement({ reason: 'Entrega abc' })).toBe('DELIVERY');
    expect(classifyMovement({ reason: 'Anulación entrega abc: dup' })).toBe('DELIVERY_VOID');
    expect(classifyMovement({ reason: 'Inventario inicial' })).toBe('INITIAL');
    expect(classifyMovement({ reason: 'Ajuste por edición' })).toBe('EDIT');
    expect(classifyMovement({ reason: 'Ajuste manual' })).toBe('ADMIN_ADJUST');
    expect(classifyMovement({ reason: 'Merma por daño' })).toBe('OTHER');
  });

  it('usa type (no signo de quantity) y formatea cantidades y quantity 0 histórico', () => {
    const legacyEditSalida = makeLog({ type: 'SALIDA', quantity: 3, reason: 'Ajuste por edición' });
    expect(getMovementDirection(legacyEditSalida)).toBe('SALIDA');
    expect(formatMovementQuantity(legacyEditSalida)).toBe('-3');

    const entry = makeLog({ type: 'ENTRADA', quantity: 4 });
    expect(formatMovementQuantity(entry)).toBe('+4');

    const legacyDecantZero = makeLog({ type: 'ENTRADA', quantity: 0, reason: 'Anulación de Venta (Decant 5ml)' });
    expect(isMovementQuantityUnavailable(legacyDecantZero)).toBe(true);
    expect(formatMovementQuantity(legacyDecantZero)).toBe('No disponible');
  });

  it('identifica presentaciones desde variationType o reason legado', () => {
    expect(formatMovementVariation(resolveMovementVariation({ variationType: 'sealed', reason: '' }))).toBe('Sellado');
    expect(formatMovementVariation(resolveMovementVariation({ variationType: '5ml', reason: '' }))).toBe('Decant 5 ml');
    expect(formatMovementVariation(resolveMovementVariation({ reason: 'Ajuste manual (Decant 10ml)' }))).toBe('Decant 10 ml');
    expect(formatMovementVariation(resolveMovementVariation({ reason: 'Entrega x (Decant 30ml)' }))).toBe('Decant 30 ml');
    expect(formatMovementVariation(resolveMovementVariation({ reason: 'Anulación de Venta (Remate botella abierta legado)' }))).toBe('Botella abierta');
    expect(formatMovementVariation(resolveMovementVariation({ reason: 'Sin sufijo' }))).toBe('Sellado');
  });

  it('formatea transición de stock y resuelve nombre por productName, inventory.id y productId', () => {
    expect(formatStockTransition({ previousValue: 4, newValue: 2 })).toBe('4 → 2');
    expect(formatStockTransition({})).toBe('—');

    const lookup = buildInventoryLookup([
      makeInv({ id: 'inv-1', productId: 'prod-1', name: 'Khamrah' }),
      makeInv({ id: 'inv-2', productId: 'prod-2', name: 'Yara' }),
    ]);

    expect(resolveMovementProductName({ productId: 'inv-1' }, lookup)).toBe('Khamrah');
    expect(resolveMovementProductName({ productId: 'prod-2' }, lookup)).toBe('Yara');
    expect(resolveMovementProductName({ productId: 'missing', productName: 'Nombre Guardado' }, lookup)).toBe('Nombre Guardado');
    expect(resolveMovementProductName({ productId: 'missing' }, lookup)).toBe('Producto desconocido');
  });

  it('filtra excluyendo POS por defecto, anulaciones opcionales, dirección y búsqueda', () => {
    const lookup = buildInventoryLookup([makeInv({ id: 'inv-1', name: 'Khamrah', brand: 'Lattafa' })]);
    const logs: KardexLog[] = [
      makeLog({ id: 'pos', type: 'SALIDA', quantity: -1, reason: 'Venta POS' }),
      makeLog({ id: 'cancel', type: 'ENTRADA', quantity: 1, reason: 'Anulación de Venta' }),
      makeLog({ id: 'adj-in', type: 'ENTRADA', quantity: 5, reason: 'Ajuste manual', source: 'ADMIN_ADJUST' }),
      makeLog({ id: 'adj-out', type: 'SALIDA', quantity: -2, reason: 'Frasco roto', source: 'ADMIN_ADJUST' }),
    ];

    expect(
      filterMovements(logs, { includeSaleCancels: false, direction: 'ALL', searchTerm: '' }, lookup).map((l) => l.id)
    ).toEqual(['adj-in', 'adj-out']);

    expect(
      filterMovements(logs, { includeSaleCancels: true, direction: 'ALL', searchTerm: '' }, lookup).map((l) => l.id)
    ).toEqual(['cancel', 'adj-in', 'adj-out']);

    expect(
      filterMovements(logs, { includeSaleCancels: true, direction: 'SALIDA', searchTerm: 'roto' }, lookup).map((l) => l.id)
    ).toEqual(['adj-out']);
  });

  it('calcula rango de 7 días por defecto y timestamps locales', () => {
    const ref = new Date(2026, 11, 18, 15, 30);
    expect(getDefaultSevenDayRange(ref)).toEqual({
      startDate: '2026-12-12',
      endDate: '2026-12-18',
    });
    const startTs = dateStringToStartTimestamp('2026-12-12')!;
    const endTs = dateStringToEndTimestamp('2026-12-18')!;
    expect(new Date(startTs).getHours()).toBe(0);
    expect(new Date(endTs).getHours()).toBe(23);
    expect(endTs).toBeGreaterThan(startTs);
  });
});
