import { describe, it, expect } from 'vitest';
import {
  dedupeCatalogProductsById,
  evaluateCartItemAvailability,
  filterCatalogProductsByQuery,
  matchesFeaturedBrand,
  normalizeBrandKey,
} from './catalogFilters';
import type { PublicCatalogItem } from '../types';

const makeItem = (overrides: Partial<PublicCatalogItem> = {}): PublicCatalogItem => ({
  id: 'doc-1',
  productId: 'prod-1',
  storeId: 'bodega',
  units: 2,
  name: 'Gel Limpiador',
  brand: 'CeraVe',
  category: 'Limpieza Facial',
  gender: 'Unisex',
  capacity: '236 ml',
  categoryType: 'Skincare',
  image: 'https://example.com/img.webp',
  sellingPrice: 150,
  ...overrides,
});

describe('catalogFilters — visibilidad, marcas, búsqueda y deduplicación', () => {
  it('stock 0 oculto (incluso con decants); stock 1, 2 y 10 visibles', () => {
    const items: PublicCatalogItem[] = [
      makeItem({ id: 'stock-0', units: 0 }),
      makeItem({ id: 'stock-1', units: 1 }),
      makeItem({ id: 'stock-2', units: 2 }),
      makeItem({ id: 'stock-10', units: 10 }),
      makeItem({
        id: 'decant-only',
        units: 0,
        categoryType: 'Perfumes',
        hasDecants: true,
        decant5mlEnabled: true,
        decants5ml: 3,
        decant5mlPrice: 40,
      }),
    ];

    const visible = dedupeCatalogProductsById(items);
    expect(visible.map((p) => p.id)).toEqual(['stock-1', 'stock-2', 'stock-10']);
  });

  it('normaliza marcas destacadas con espacios iniciales/finales y mayúsculas', () => {
    expect(normalizeBrandKey('  cerave  ')).toBe('cerave');
    expect(matchesFeaturedBrand('cerave ', 'cerave')).toBe(true);
    expect(matchesFeaturedBrand('  dr althea ', 'dr althea')).toBe(true);
    expect(matchesFeaturedBrand('medicube ', 'medicube')).toBe(true);
    expect(matchesFeaturedBrand('Isdin ', 'isdin')).toBe(true);
    expect(matchesFeaturedBrand('sesderma ', 'sesderma')).toBe(true);
    expect(matchesFeaturedBrand('Dr   Althea', 'dr althea')).toBe(true);
    expect(matchesFeaturedBrand('eucerin', 'isdin')).toBe(false);
  });

  it('búsqueda por varias palabras incluye name, brand, categoryType, category y gender ignorando acentos', () => {
    const items = [
      makeItem({
        id: '1',
        name: 'Gel Imperfecciones',
        brand: 'cerave ',
        categoryType: 'Skincare',
        category: 'Antiacné',
        gender: 'Unisex',
      }),
      makeItem({
        id: '2',
        name: 'Fusion Water Magic Color',
        brand: 'Isdin ',
        categoryType: 'Skincare',
        category: 'Protector Solar',
        gender: 'Mujer',
      }),
      makeItem({
        id: '3',
        name: 'Khamrah',
        brand: 'Lattafa',
        categoryType: 'Perfumes',
        category: 'EDP',
        gender: 'Varón',
      }),
    ];

    expect(filterCatalogProductsByQuery(items, 'cerave gel').map((p) => p.id)).toEqual(['1']);
    expect(filterCatalogProductsByQuery(items, 'antiacne cerave').map((p) => p.id)).toEqual(['1']);
    expect(filterCatalogProductsByQuery(items, 'isdin protector mujer').map((p) => p.id)).toEqual(['2']);
    expect(filterCatalogProductsByQuery(items, 'lattafa edp varon').map((p) => p.id)).toEqual(['3']);
    expect(filterCatalogProductsByQuery(items, 'perfumes khamrah').map((p) => p.id)).toEqual(['3']);
  });

  it('deduplica únicamente por id y preserva documentos distintos con igual nombre, marca y capacidad', () => {
    const prodA = makeItem({
      id: 'id-a',
      name: 'Glutathione Niacinamide',
      brand: 'aplb ',
      capacity: '40 ml ',
      units: 3,
      sellingPrice: 250,
    });
    const prodB = makeItem({
      id: 'id-b',
      name: 'Glutathione Niacinamide',
      brand: 'aplb ',
      capacity: '40 ml ',
      units: 2,
      sellingPrice: 230,
    });

    const deduped = dedupeCatalogProductsById([prodA, prodB, prodA]);
    expect(deduped).toHaveLength(2);
    expect(deduped.map((p) => p.id)).toEqual(['id-a', 'id-b']);
    expect(deduped.map((p) => p.sellingPrice)).toEqual([250, 230]);
  });

  it('evalúa disponibilidad del carrito en transiciones 2->1, 1->0, 0->1 y perfume solo decants como agotado', () => {
    // 2 -> 1 con cantidad 1 sigue disponible
    expect(evaluateCartItemAvailability(makeItem({ units: 1 }), 1).status).toBe('available');
    // 2 -> 1 con cantidad 2 es insuficiente
    const insuff = evaluateCartItemAvailability(makeItem({ units: 1 }), 2);
    expect(insuff.status).toBe('insufficient_stock');
    expect(insuff.canFulfillSealed).toBe(false);
    expect(insuff.availableSealed).toBe(1);
    // 1 -> 0 (ausente o units 0) es agotado
    expect(evaluateCartItemAvailability(null, 1).status).toBe('out_of_stock');
    expect(evaluateCartItemAvailability(makeItem({ units: 0 }), 1).status).toBe('out_of_stock');
    // Perfume con units=0 aunque tenga decants es agotado para catálogo público
    const decantOnly = evaluateCartItemAvailability(
      makeItem({
        units: 0,
        categoryType: 'Perfumes',
        hasDecants: true,
        decant5mlEnabled: true,
        decants5ml: 2,
        decant5mlPrice: 40,
      }),
      1
    );
    expect(decantOnly.status).toBe('out_of_stock');
    expect(decantOnly.canFulfillSealed).toBe(false);
  });
});
