import { PublicCatalogItem } from '../types';
import {
  isSealedAvailable,
  isVisibleInPublicCatalog,
} from './decants';
import { normalizeText } from './textUtils';

/**
 * Normalizes a brand label for case- and whitespace-insensitive matching
 * without mutating the underlying stored value.
 */
export const normalizeBrandKey = (brand?: string | null): string => {
  if (!brand) return '';
  return brand.trim().replace(/\s+/g, ' ').toLowerCase();
};

export const matchesFeaturedBrand = (
  productBrand?: string | null,
  featuredBrand?: string | null
): boolean => {
  const normalizedProduct = normalizeBrandKey(productBrand);
  const normalizedFeatured = normalizeBrandKey(featuredBrand);
  return normalizedFeatured.length > 0 && normalizedProduct === normalizedFeatured;
};

/**
 * Deduplicates catalog products strictly by their Firestore document ID (`id`),
 * preserving distinct documents even when name, brand, and capacity coincide.
 * Also enforces real availability via `isVisibleInPublicCatalog`.
 */
export const dedupeCatalogProductsById = <T extends Partial<PublicCatalogItem> & { id?: string }>(
  products: T[]
): T[] => {
  const seenIds = new Set<string>();
  const result: T[] = [];

  for (const product of products) {
    if (!product || !product.id) continue;
    if (seenIds.has(product.id)) continue;
    if (!isVisibleInPublicCatalog(product)) continue;
    seenIds.add(product.id);
    result.push(product);
  }

  return result;
};

/**
 * Multi-word tokenized search across name, brand, categoryType, category, and gender.
 * Normalizes accents, punctuation, casing, and extra whitespace without mutating originals.
 */
export const filterCatalogProductsByQuery = <T extends Partial<PublicCatalogItem>>(
  products: T[],
  searchQuery: string
): T[] => {
  const normalizedQuery = normalizeText(searchQuery);
  if (!normalizedQuery) return products;

  const tokens = normalizedQuery.split(' ').filter(Boolean);
  if (tokens.length === 0) return products;

  return products.filter((product) => {
    const haystack = normalizeText(
      [
        product.name,
        product.brand,
        product.categoryType,
        product.category,
        product.gender,
      ]
        .filter(Boolean)
        .join(' ')
    );

    return tokens.every((token) => haystack.includes(token));
  });
};

export type CartAvailabilityStatus =
  | 'available'
  | 'insufficient_stock'
  | 'out_of_stock';

export interface CartItemAvailability {
  status: CartAvailabilityStatus;
  availableSealed: number;
  canFulfillSealed: boolean;
}

export const evaluateCartItemAvailability = (
  liveProduct: Partial<PublicCatalogItem> | null | undefined,
  requestedQuantity: number
): CartItemAvailability => {
  if (!liveProduct || !isVisibleInPublicCatalog(liveProduct) || !isSealedAvailable(liveProduct)) {
    return {
      status: 'out_of_stock',
      availableSealed: 0,
      canFulfillSealed: false,
    };
  }

  const availableSealed = Number(liveProduct.units ?? 0);

  if (requestedQuantity > availableSealed) {
    return {
      status: 'insufficient_stock',
      availableSealed,
      canFulfillSealed: false,
    };
  }

  return {
    status: 'available',
    availableSealed,
    canFulfillSealed: true,
  };
};
