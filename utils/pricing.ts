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

export {
  type DecantSize,
  type DecantCapableItem,
  isDecantSizeEnabled,
  getEnabledDecants,
  hasAnyEnabledDecant,
} from './decants';