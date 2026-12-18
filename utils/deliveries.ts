import { DeliveryItem, DeliveryVariationType, InventoryItem } from '../types';
import { DecantCapableItem, getDecantConfig, isDecantSizeEnabled } from './decants';

export type StockField = 'units' | 'decants5ml' | 'decants10ml' | 'decants30ml';

export const VALID_DELIVERY_VARIATIONS: readonly DeliveryVariationType[] = [
  'sealed',
  '5ml',
  '10ml',
  '30ml',
] as const;

export const MIN_VOID_REASON_LENGTH = 5;

export const getStockFieldForVariation = (variationType: DeliveryVariationType): StockField => {
  if (variationType === '5ml') return 'decants5ml';
  if (variationType === '10ml') return 'decants10ml';
  if (variationType === '30ml') return 'decants30ml';
  return 'units';
};

export const getVariationLabel = (variationType: DeliveryVariationType): string => {
  if (variationType === 'sealed') return 'Sellado';
  return `Decant ${variationType}`;
};

export const getProductStockForVariation = (
  product: Pick<InventoryItem, 'units' | 'decants5ml' | 'decants10ml' | 'decants30ml'>,
  variationType: DeliveryVariationType
): number => {
  const field = getStockFieldForVariation(variationType);
  return Number(product[field] || 0);
};

export const getAvailableVariationsForProduct = (
  product?: DecantCapableItem | null
): DeliveryVariationType[] => {
  const variations: DeliveryVariationType[] = ['sealed'];
  if (!product || product.categoryType !== 'Perfumes') {
    return variations;
  }
  const cfg = getDecantConfig(product);
  if (cfg.enabled5ml) variations.push('5ml');
  if (cfg.enabled10ml) variations.push('10ml');
  if (cfg.enabled30ml) variations.push('30ml');
  return variations;
};

export const validateDeliveryItemQuantity = (quantity: number): boolean => {
  return typeof quantity === 'number' && Number.isInteger(quantity) && quantity > 0;
};

export const validateDeliveryItemAgainstProduct = (
  item: Pick<DeliveryItem, 'productId' | 'variationType' | 'quantity'>,
  product: Pick<InventoryItem, 'name' | 'categoryType' | 'hasDecants' | 'decant5mlEnabled' | 'decant10mlEnabled' | 'decant30mlEnabled'>
): { valid: true } | { valid: false; error: string } => {
  if (!validateDeliveryItemQuantity(item.quantity)) {
    return {
      valid: false,
      error: `La cantidad para "${product.name}" debe ser un entero mayor a 0.`,
    };
  }

  if (!VALID_DELIVERY_VARIATIONS.includes(item.variationType)) {
    return {
      valid: false,
      error: `Tipo de variación inválido "${String(item.variationType)}" para "${product.name}".`,
    };
  }

  if (item.variationType !== 'sealed') {
    if (product.categoryType !== 'Perfumes') {
      return {
        valid: false,
        error: `Solo se aceptan decants en perfumes ("${product.name}" es ${product.categoryType || 'otro tipo'}).`,
      };
    }
    if (!isDecantSizeEnabled(product, item.variationType)) {
      return {
        valid: false,
        error: `El perfume "${product.name}" no tiene habilitado el decant de ${item.variationType}.`,
      };
    }
  }

  return { valid: true };
};

export const aggregateDeliveryItems = (items: DeliveryItem[]): DeliveryItem[] => {
  const map = new Map<string, DeliveryItem>();

  for (const item of items) {
    if (!item.productId) {
      throw new Error('Todos los ítems de la entrega deben tener un producto válido.');
    }
    if (!validateDeliveryItemQuantity(item.quantity)) {
      throw new Error(`La cantidad para "${item.name || item.productId}" debe ser un entero mayor a 0.`);
    }
    if (!VALID_DELIVERY_VARIATIONS.includes(item.variationType)) {
      throw new Error(`Tipo de variación inválido para "${item.name || item.productId}".`);
    }

    const key = `${item.productId}::${item.variationType}`;
    const existing = map.get(key);
    if (existing) {
      existing.quantity += item.quantity;
    } else {
      map.set(key, {
        productId: item.productId,
        name: item.name,
        categoryType: item.categoryType || '',
        variationType: item.variationType,
        quantity: item.quantity,
      });
    }
  }

  return Array.from(map.values());
};

export const validateVoidReason = (
  reason: string
): { valid: true; trimmed: string } | { valid: false; trimmed: string; error: string } => {
  const trimmed = (reason || '').trim();
  if (trimmed.length < MIN_VOID_REASON_LENGTH) {
    return {
      valid: false,
      trimmed,
      error: `El motivo de anulación es obligatorio (mínimo ${MIN_VOID_REASON_LENGTH} caracteres).`,
    };
  }
  return { valid: true, trimmed };
};

export const applyDeliveryToInventoryItems = (
  inventory: InventoryItem[],
  items: Pick<DeliveryItem, 'productId' | 'variationType' | 'quantity'>[],
  direction: 'add' | 'subtract'
): InventoryItem[] => {
  const sign = direction === 'add' ? 1 : -1;
  const invById = new Map<string, InventoryItem>();
  for (const item of inventory) {
    invById.set(item.id, item);
  }

  const updated = new Map<string, InventoryItem>();

  for (const entry of items) {
    const base = updated.get(entry.productId) || invById.get(entry.productId);
    if (!base) continue;

    const field = getStockFieldForVariation(entry.variationType);
    const current = Number(base[field] || 0);
    const next = Math.max(0, current + sign * entry.quantity);

    updated.set(entry.productId, {
      ...base,
      [field]: next,
    });
  }

  return Array.from(updated.values());
};

export const toDateTimeLocalValue = (date: Date = new Date()): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day}T${hours}:${minutes}`;
};
