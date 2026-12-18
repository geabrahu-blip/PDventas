import { InventoryItem, Product } from '../types';
import { calculateDecantPrices } from './pricing';

export type DecantSize = '5ml' | '10ml' | '30ml';

export type DecantCapableItem = Partial<Pick<
  Product | InventoryItem,
  | 'categoryType'
  | 'hasDecants'
  | 'decant5mlEnabled'
  | 'decant10mlEnabled'
  | 'decant30mlEnabled'
  | 'decants5ml'
  | 'decant5mlPrice'
  | 'decants10ml'
  | 'decant10mlPrice'
  | 'decants30ml'
  | 'decant30mlPrice'
  | 'openedBottleMl'
  | 'sellingPrice'
  | 'units'
  | 'name'
  | 'hidden'
>>;

export interface DecantConfig {
  enabled5ml: boolean;
  enabled10ml: boolean;
  enabled30ml: boolean;
  hasAny: boolean;
  enabledCount: number;
  needsMigration: boolean;
}

/**
 * Resolves per-size decant flags with full backward compatibility:
 * - If any of decant5mlEnabled / decant10mlEnabled / decant30mlEnabled is explicitly a boolean,
 *   those explicit flags are used.
 * - Otherwise (legacy records), if hasDecants === true, 5ml is enabled by default while 10ml and 30ml are disabled.
 */
export const getDecantConfig = (item?: DecantCapableItem | null): DecantConfig => {
  if (!item) {
    return {
      enabled5ml: false,
      enabled10ml: false,
      enabled30ml: false,
      hasAny: false,
      enabledCount: 0,
      needsMigration: false,
    };
  }

  const hasExplicitFlags =
    typeof item.decant5mlEnabled === 'boolean' ||
    typeof item.decant10mlEnabled === 'boolean' ||
    typeof item.decant30mlEnabled === 'boolean';

  const hasAllExplicitFlags =
    typeof item.decant5mlEnabled === 'boolean' &&
    typeof item.decant10mlEnabled === 'boolean' &&
    typeof item.decant30mlEnabled === 'boolean';

  let enabled5ml = false;
  let enabled10ml = false;
  let enabled30ml = false;

  if (hasExplicitFlags) {
    enabled5ml = Boolean(item.decant5mlEnabled);
    enabled10ml = Boolean(item.decant10mlEnabled);
    enabled30ml = Boolean(item.decant30mlEnabled);
  } else if (item.hasDecants) {
    enabled5ml = true;
    enabled10ml = false;
    enabled30ml = false;
  }

  const enabledCount = Number(enabled5ml) + Number(enabled10ml) + Number(enabled30ml);
  const hasAny = enabledCount > 0;
  const isPerfume = item.categoryType === 'Perfumes';

  return {
    enabled5ml,
    enabled10ml,
    enabled30ml,
    hasAny,
    enabledCount,
    needsMigration: isPerfume && !hasAllExplicitFlags,
  };
};

export const isDecantSizeEnabled = (item: DecantCapableItem | null | undefined, size: DecantSize): boolean => {
  const cfg = getDecantConfig(item);
  if (size === '5ml') return cfg.enabled5ml;
  if (size === '10ml') return cfg.enabled10ml;
  return cfg.enabled30ml;
};

export const getDecantStockForSize = (item: DecantCapableItem | null | undefined, size: DecantSize): number => {
  if (!item) return 0;
  if (size === '5ml') return Number(item.decants5ml || 0);
  if (size === '10ml') return Number(item.decants10ml || 0);
  return Number(item.decants30ml || 0);
};

export interface DecantOption {
  size: DecantSize;
  stock: number;
  price: number;
}

export const getEnabledDecants = (item: DecantCapableItem | null | undefined): DecantOption[] => {
  if (!item || item.categoryType !== 'Perfumes') return [];
  const sizes: DecantSize[] = ['5ml', '10ml', '30ml'];
  return sizes
    .filter((size) => isDecantSizeEnabled(item, size))
    .map((size) => {
      if (size === '5ml') {
        return { size, stock: Number(item.decants5ml || 0), price: Number(item.decant5mlPrice || 0) };
      }
      if (size === '10ml') {
        return { size, stock: Number(item.decants10ml || 0), price: Number(item.decant10mlPrice || 0) };
      }
      return { size, stock: Number(item.decants30ml || 0), price: Number(item.decant30mlPrice || 0) };
    });
};

export const hasAnyEnabledDecant = (item: DecantCapableItem | null | undefined): boolean => {
  return getEnabledDecants(item).length > 0;
};

export const getAvailableDecants = (item: DecantCapableItem | null | undefined): DecantOption[] => {
  return getEnabledDecants(item).filter((d) => d.stock > 0);
};

export const isSealedAvailable = (item?: DecantCapableItem | null): boolean => {
  if (!item) return false;
  return Number(item.units ?? 0) > 0;
};

export const hasAvailableDecants = (item?: DecantCapableItem | null): boolean => {
  return getAvailableDecants(item).length > 0;
};

export const hasRealAvailability = (item?: DecantCapableItem | null): boolean => {
  return isSealedAvailable(item) || hasAvailableDecants(item);
};

export const isVisibleInPublicCatalog = (item?: DecantCapableItem | null): boolean => {
  if (!item || item.hidden === true) return false;
  return hasRealAvailability(item);
};

export const getTotalDecantsStock = (item?: DecantCapableItem | null): number => {
  if (!item) return 0;
  const cfg = getDecantConfig(item);
  return (
    (cfg.enabled5ml ? Number(item.decants5ml || 0) : 0) +
    (cfg.enabled10ml ? Number(item.decants10ml || 0) : 0) +
    (cfg.enabled30ml ? Number(item.decants30ml || 0) : 0)
  );
};

export const buildDecantSizeToggleUpdate = <T extends DecantCapableItem>(
  item: T,
  size: DecantSize,
  enabled: boolean
): Partial<T> => {
  const cfg = getDecantConfig(item);
  const next5ml = size === '5ml' ? enabled : cfg.enabled5ml;
  const next10ml = size === '10ml' ? enabled : cfg.enabled10ml;
  const next30ml = size === '30ml' ? enabled : cfg.enabled30ml;
  const hasAny = next5ml || next10ml || next30ml;

  const update: Partial<DecantCapableItem> = {
    decant5mlEnabled: next5ml,
    decant10mlEnabled: next10ml,
    decant30mlEnabled: next30ml,
    hasDecants: hasAny,
  };

  // Auto-fill calculated default price if enabling a size that has no price configured yet
  const sellingPrice = Number(item.sellingPrice || 0);
  if (enabled && sellingPrice > 0) {
    const prices = calculateDecantPrices(sellingPrice);
    if (size === '5ml' && !(item.decant5mlPrice && item.decant5mlPrice > 0)) {
      update.decant5mlPrice = prices['5ml'];
    }
    if (size === '10ml' && !(item.decant10mlPrice && item.decant10mlPrice > 0)) {
      update.decant10mlPrice = prices['10ml'];
    }
    if (size === '30ml' && !(item.decant30mlPrice && item.decant30mlPrice > 0)) {
      update.decant30mlPrice = prices['30ml'];
    }
  }

  return update as Partial<T>;
};

export const buildDecantMigrationPayload = <T extends DecantCapableItem>(item: T): Partial<T> => {
  const cfg = getDecantConfig(item);
  const update: Partial<DecantCapableItem> = {
    decant5mlEnabled: cfg.enabled5ml,
    decant10mlEnabled: cfg.enabled10ml,
    decant30mlEnabled: cfg.enabled30ml,
    hasDecants: cfg.hasAny,
  };

  // Keep 10ml and 30ml ready (with default prices calculated if missing) for perfumes with active decants
  const sellingPrice = Number(item.sellingPrice || 0);
  if (cfg.hasAny && sellingPrice > 0) {
    const prices = calculateDecantPrices(sellingPrice);
    if (!(item.decant5mlPrice && item.decant5mlPrice > 0)) {
      update.decant5mlPrice = prices['5ml'];
    }
    if (!(item.decant10mlPrice && item.decant10mlPrice > 0)) {
      update.decant10mlPrice = prices['10ml'];
    }
    if (!(item.decant30mlPrice && item.decant30mlPrice > 0)) {
      update.decant30mlPrice = prices['30ml'];
    }
  }

  return update as Partial<T>;
};

export const comparePerfumesByDecants = (
  a: InventoryItem,
  b: InventoryItem,
  direction: 'desc' | 'asc' = 'desc'
): number => {
  const multiplier = direction === 'desc' ? -1 : 1;

  const stockA = getTotalDecantsStock(a);
  const stockB = getTotalDecantsStock(b);
  if (stockA !== stockB) {
    return (stockA - stockB) * multiplier;
  }

  const countA = getDecantConfig(a).enabledCount;
  const countB = getDecantConfig(b).enabledCount;
  if (countA !== countB) {
    return (countA - countB) * multiplier;
  }

  const unitsA = Number(a.units || 0);
  const unitsB = Number(b.units || 0);
  if (unitsA !== unitsB) {
    return (unitsA - unitsB) * multiplier;
  }

  return (a.name || '').localeCompare(b.name || '');
};
