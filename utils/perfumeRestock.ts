import { DecantCapableItem, getDecantConfig } from './decants';

export const sealedBottles = (product: DecantCapableItem): number => {
  const units = Number(product.units || 0);
  return getDecantConfig(product).hasAny ? Math.max(units - 1, 0) : units;
};

const rawDecantsStock = (product: DecantCapableItem): number =>
  Number(product.decants5ml || 0) +
  Number(product.decants10ml || 0) +
  Number(product.decants30ml || 0);

export const compareByRestock = (a: DecantCapableItem, b: DecantCapableItem): number => {
  const sealedDiff = sealedBottles(a) - sealedBottles(b);
  if (sealedDiff !== 0) {
    return sealedDiff;
  }

  const hasDecantsA = getDecantConfig(a).hasAny;
  const hasDecantsB = getDecantConfig(b).hasAny;
  if (hasDecantsA && hasDecantsB) {
    const decantsDiff = rawDecantsStock(a) - rawDecantsStock(b);
    if (decantsDiff !== 0) {
      return decantsDiff;
    }
  }

  return (a.name || '').localeCompare(b.name || '');
};
