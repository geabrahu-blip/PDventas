import { describe, it, expect } from 'vitest';
import { getEffectiveOriginalPrice } from './pricing';

describe('getEffectiveOriginalPrice', () => {
  it('calculates +13% rounded with Math.round when originalPrice is undefined, null, empty, or 0', () => {
    expect(getEffectiveOriginalPrice(100, undefined)).toBe(113);
    expect(getEffectiveOriginalPrice(100, null)).toBe(113);
    expect(getEffectiveOriginalPrice(100, '')).toBe(113);
    expect(getEffectiveOriginalPrice(100, 0)).toBe(113);
    expect(getEffectiveOriginalPrice(150, undefined)).toBe(170); // 150 * 1.13 = 169.5 -> 170
    expect(getEffectiveOriginalPrice(85, 0)).toBe(96); // 85 * 1.13 = 96.05 -> 96
  });

  it('preserves manually entered positive originalPrice', () => {
    expect(getEffectiveOriginalPrice(100, 140)).toBe(140);
    expect(getEffectiveOriginalPrice(150, 200)).toBe(200);
    expect(getEffectiveOriginalPrice(100, 90)).toBe(90);
  });

  it('returns undefined when sellingPrice is missing or non-positive and no manual originalPrice exists', () => {
    expect(getEffectiveOriginalPrice(0, undefined)).toBeUndefined();
    expect(getEffectiveOriginalPrice(undefined, undefined)).toBeUndefined();
    expect(getEffectiveOriginalPrice(-10, 0)).toBeUndefined();
  });
});
