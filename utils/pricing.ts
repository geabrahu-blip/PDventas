export const AUTO_ORIGINAL_PRICE_MARKUP = 1.13;

/**
 * Returns the effective "precio antes" (original price) for frontend display without mutating stored data.
 * - Preserves any manually configured positive originalPrice.
 * - When originalPrice is empty, null, undefined, or <= 0, calculates sellingPrice * 1.13
 *   rounded cleanly to the nearest integer (Math.round) to match integer Bs. store pricing.
 */
export const getEffectiveOriginalPrice = (
  sellingPrice?: number | null,
  originalPrice?: number | string | null
): number | undefined => {
  if (originalPrice !== null && originalPrice !== undefined && originalPrice !== '') {
    const manualOriginal = Number(originalPrice);
    if (!Number.isNaN(manualOriginal) && manualOriginal > 0) {
      return manualOriginal;
    }
  }

  const currentPrice = Number(sellingPrice);
  if (!sellingPrice || Number.isNaN(currentPrice) || currentPrice <= 0) {
    return undefined;
  }

  return Math.round(Number((currentPrice * AUTO_ORIGINAL_PRICE_MARKUP).toFixed(6)));
};

export const calculateDecantPrices = (retailPrice: number) => {
  // 5ml: <= 450 -> 40. Increment by 5 for every 100 above 450.
  let price5ml = 40;
  if (retailPrice > 450) {
    const increments = Math.floor((retailPrice - 450.01) / 100) + 1;
    price5ml = 40 + increments * 5;
  }

  // 10ml: (5ml_price * 2) - 5
  const price10ml = price5ml * 2 - 5;

  // 30ml: (10ml_price * 3) - 5
  const price30ml = price10ml * 3 - 5;

  return {
    '5ml': price5ml,
    '10ml': price10ml,
    '30ml': price30ml,
  };
};

export type DecantSize = '5ml' | '10ml' | '30ml';

export interface DecantCapableItem {
  categoryType?: string;
  hasDecants?: boolean;
  decant5mlEnabled?: boolean;
  decants5ml?: number;
  decant5mlPrice?: number;
  decant10mlEnabled?: boolean;
  decants10ml?: number;
  decant10mlPrice?: number;
  decant30mlEnabled?: boolean;
  decants30ml?: number;
  decant30mlPrice?: number;
}

/**
 * Determines whether a specific decant size is enabled for a perfume.
 * - Returns false when hasDecants is falsy.
 * - Uses the explicit per-size boolean when present.
 * - For legacy Firestore documents where hasDecants === true and no per-size flag exists,
 *   treats the size as enabled if it has stock > 0 or price > 0 (or defaults 5ml to true).
 */
export const isDecantSizeEnabled = (
  item: DecantCapableItem | null | undefined,
  size: DecantSize
): boolean => {
  if (!item || !item.hasDecants) return false;

  if (size === '5ml') {
    if (typeof item.decant5mlEnabled === 'boolean') return item.decant5mlEnabled;
    return true;
  }
  if (size === '10ml') {
    if (typeof item.decant10mlEnabled === 'boolean') return item.decant10mlEnabled;
    return (item.decants10ml || 0) > 0 || (item.decant10mlPrice || 0) > 0;
  }
  if (typeof item.decant30mlEnabled === 'boolean') return item.decant30mlEnabled;
  return (item.decants30ml || 0) > 0 || (item.decant30mlPrice || 0) > 0;
};

export const getEnabledDecants = (item: DecantCapableItem | null | undefined) => {
  if (!item || item.categoryType !== 'Perfumes' || !item.hasDecants) return [];

  const sizes: DecantSize[] = ['5ml', '10ml', '30ml'];
  return sizes
    .filter((size) => isDecantSizeEnabled(item, size))
    .map((size) => {
      if (size === '5ml') {
        return { size, stock: item.decants5ml || 0, price: item.decant5mlPrice || 0 };
      }
      if (size === '10ml') {
        return { size, stock: item.decants10ml || 0, price: item.decant10mlPrice || 0 };
      }
      return { size, stock: item.decants30ml || 0, price: item.decant30mlPrice || 0 };
    });
};

export const hasAnyEnabledDecant = (item: DecantCapableItem | null | undefined): boolean => {
  return getEnabledDecants(item).length > 0;
};