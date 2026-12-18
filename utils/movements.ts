import { DeliveryVariationType, InventoryItem, KardexLog } from '../types';
import { getLocalDateString } from './dateUtils';
import { normalizeText } from './textUtils';

export const MIN_ADJUST_DECREASE_REASON_LENGTH = 5;

export type MovementVariation = DeliveryVariationType | 'opened';

export type MovementCategory =
  | 'POS_SALE'
  | 'SALE_CANCEL'
  | 'ADMIN_ADJUST'
  | 'DELIVERY'
  | 'DELIVERY_VOID'
  | 'INITIAL'
  | 'EDIT'
  | 'OTHER';

export interface MovementFilterOptions {
  includeSaleCancels: boolean;
  direction: 'ALL' | 'ENTRADA' | 'SALIDA';
  searchTerm: string;
}

export const validateAdjustReason = (
  delta: number,
  reason: string
): { valid: true } | { valid: false; error: string } => {
  if (delta < 0) {
    const trimmed = (reason || '').trim();
    if (trimmed.length < MIN_ADJUST_DECREASE_REASON_LENGTH) {
      return {
        valid: false,
        error: `Al restar stock el motivo es obligatorio (mínimo ${MIN_ADJUST_DECREASE_REASON_LENGTH} caracteres).`,
      };
    }
  }
  return { valid: true };
};

export const classifyMovement = (
  log: Pick<KardexLog, 'source' | 'reason' | 'deliveryId'>
): MovementCategory => {
  const reason = (log.reason || '').trim();

  if (log.source === 'ADMIN_ADJUST') {
    return 'ADMIN_ADJUST';
  }
  if (log.source === 'DELIVERY' || Boolean(log.deliveryId)) {
    return reason.startsWith('Anulación entrega') ? 'DELIVERY_VOID' : 'DELIVERY';
  }

  if (reason === 'Venta POS' || reason.startsWith('Venta POS (')) {
    return 'POS_SALE';
  }
  if (reason === 'Anulación de Venta' || reason.startsWith('Anulación de Venta (')) {
    return 'SALE_CANCEL';
  }
  if (reason.startsWith('Anulación entrega ')) {
    return 'DELIVERY_VOID';
  }
  if (reason.startsWith('Entrega ')) {
    return 'DELIVERY';
  }
  if (reason === 'Inventario inicial') {
    return 'INITIAL';
  }
  if (reason === 'Ajuste por edición') {
    return 'EDIT';
  }
  if (reason === 'Ajuste manual' || reason.startsWith('Ajuste manual (')) {
    return 'ADMIN_ADJUST';
  }
  return 'OTHER';
};

export const getMovementCategoryLabel = (category: MovementCategory): string => {
  switch (category) {
    case 'ADMIN_ADJUST':
      return 'Ajuste';
    case 'DELIVERY':
      return 'Entrega';
    case 'DELIVERY_VOID':
      return 'Anul. entrega';
    case 'SALE_CANCEL':
      return 'Anul. venta';
    case 'INITIAL':
      return 'Inicial';
    case 'EDIT':
      return 'Edición';
    case 'POS_SALE':
      return 'Venta POS';
    default:
      return 'Movimiento';
  }
};

export const getMovementDirection = (
  log: Pick<KardexLog, 'type'>
): 'ENTRADA' | 'SALIDA' => {
  return log.type === 'SALIDA' ? 'SALIDA' : 'ENTRADA';
};

export const resolveMovementVariation = (
  log: Pick<KardexLog, 'variationType' | 'reason'>
): MovementVariation => {
  if (
    log.variationType === 'sealed' ||
    log.variationType === '5ml' ||
    log.variationType === '10ml' ||
    log.variationType === '30ml' ||
    log.variationType === 'opened'
  ) {
    return log.variationType;
  }

  const reason = log.reason || '';
  const match = reason.match(/\(Decant (5ml|10ml|30ml)\)/i);
  if (match) {
    return match[1].toLowerCase() as '5ml' | '10ml' | '30ml';
  }
  if (/botella abierta/i.test(reason)) {
    return 'opened';
  }
  return 'sealed';
};

export const formatMovementVariation = (variation: MovementVariation): string => {
  if (variation === 'sealed') return 'Sellado';
  if (variation === '5ml') return 'Decant 5 ml';
  if (variation === '10ml') return 'Decant 10 ml';
  if (variation === '30ml') return 'Decant 30 ml';
  return 'Botella abierta';
};

export const isMovementQuantityUnavailable = (
  log: Pick<KardexLog, 'quantity'>
): boolean => {
  return Number(log.quantity) === 0;
};

export const formatMovementQuantity = (
  log: Pick<KardexLog, 'quantity' | 'type'>
): string => {
  if (isMovementQuantityUnavailable(log)) {
    return 'No disponible';
  }
  const abs = Math.abs(Number(log.quantity));
  const direction = getMovementDirection(log);
  return direction === 'SALIDA' ? `-${abs}` : `+${abs}`;
};

export const formatStockTransition = (
  log: Pick<KardexLog, 'previousValue' | 'newValue'>
): string => {
  if (typeof log.previousValue === 'number' && typeof log.newValue === 'number') {
    return `${log.previousValue} → ${log.newValue}`;
  }
  return '—';
};

export const buildInventoryLookup = (
  inventory: InventoryItem[]
): Map<string, InventoryItem> => {
  const map = new Map<string, InventoryItem>();
  // First map by productId (used by legacy addProduct/updateProduct logs)
  for (const item of inventory) {
    if (item.productId && !map.has(item.productId)) {
      map.set(item.productId, item);
    }
  }
  // Then map by inventory.id (takes precedence)
  for (const item of inventory) {
    if (item.id) {
      map.set(item.id, item);
    }
  }
  return map;
};

export const resolveMovementProductName = (
  log: Pick<KardexLog, 'productId' | 'productName'>,
  lookup: Map<string, InventoryItem>
): string => {
  if (log.productName && log.productName.trim()) {
    return log.productName.trim();
  }
  return lookup.get(log.productId)?.name || 'Producto desconocido';
};

export const isNonPosMovement = (
  log: Pick<KardexLog, 'source' | 'reason' | 'deliveryId'>,
  includeSaleCancels: boolean = false
): boolean => {
  const category = classifyMovement(log);
  if (category === 'POS_SALE') return false;
  if (category === 'SALE_CANCEL' && !includeSaleCancels) return false;
  return true;
};

export const filterMovements = (
  logs: KardexLog[],
  options: MovementFilterOptions,
  lookup: Map<string, InventoryItem>
): KardexLog[] => {
  const normalizedSearch = normalizeText(options.searchTerm);
  const tokens = normalizedSearch ? normalizedSearch.split(' ').filter(Boolean) : [];

  return logs.filter((log) => {
    if (!isNonPosMovement(log, options.includeSaleCancels)) {
      return false;
    }

    if (options.direction !== 'ALL' && getMovementDirection(log) !== options.direction) {
      return false;
    }

    if (tokens.length > 0) {
      const invItem = lookup.get(log.productId);
      const productName = resolveMovementProductName(log, lookup);
      const haystack = normalizeText(
        `${productName} ${invItem?.brand || ''} ${invItem?.barcode || ''} ${log.reason || ''} ${log.userName || ''}`
      );
      if (!tokens.every((token) => haystack.includes(token))) {
        return false;
      }
    }

    return true;
  });
};

export const getDefaultSevenDayRange = (
  now: Date = new Date()
): { startDate: string; endDate: string } => {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const start = new Date(end);
  start.setDate(end.getDate() - 6);
  return {
    startDate: getLocalDateString(start),
    endDate: getLocalDateString(end),
  };
};

export const dateStringToStartTimestamp = (dateStr: string): number | undefined => {
  if (!dateStr) return undefined;
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return undefined;
  return new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0).getTime();
};

export const dateStringToEndTimestamp = (dateStr: string): number | undefined => {
  if (!dateStr) return undefined;
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return undefined;
  return new Date(parts[0], parts[1] - 1, parts[2], 23, 59, 59, 999).getTime();
};
