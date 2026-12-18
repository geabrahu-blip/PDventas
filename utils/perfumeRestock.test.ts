import { describe, it, expect } from 'vitest';
import { sealedBottles, compareByRestock } from './perfumeRestock';

describe('sealedBottles', () => {
  it('devuelve 0 para perfume con decants y units = 1', () => {
    expect(sealedBottles({ units: 1, decant5mlEnabled: true })).toBe(0);
    expect(sealedBottles({ units: 1, hasDecants: true })).toBe(0);
  });

  it('devuelve units - 1 para perfume con decants y units = 3', () => {
    expect(sealedBottles({ units: 3, decant10mlEnabled: true })).toBe(2);
  });

  it('devuelve 0 (sin negativos) para perfume con decants y units = 0', () => {
    expect(sealedBottles({ units: 0, decant5mlEnabled: true })).toBe(0);
  });

  it('devuelve units completo para perfume sin decants', () => {
    expect(sealedBottles({ units: 4, hasDecants: false })).toBe(4);
    expect(sealedBottles({ units: 4 })).toBe(4);
  });
});

describe('compareByRestock', () => {
  it('ordena por menos sellados, luego menos decants (solo si ambos tienen), luego nombre', () => {
    const items = [
      { name: 'Zeta', units: 4, hasDecants: false }, // 4 sellados
      { name: 'Beta', units: 3, decant5mlEnabled: true, decants5ml: 4, decants10ml: 2, decants30ml: 1 }, // 2 sellados, 7 decants
      { name: 'Alfa', units: 3, decant5mlEnabled: true, decants5ml: 2, decants10ml: 1, decants30ml: 0 }, // 2 sellados, 3 decants
      { name: 'Delta', units: 3, decant5mlEnabled: true, decants5ml: 2, decants10ml: 1, decants30ml: 0 }, // 2 sellados, 3 decants (empate decants -> nombre)
      { name: 'Gamma', units: 1, decant5mlEnabled: true, decants5ml: 10 }, // 0 sellados
      { name: 'Omega', units: 1, decant5mlEnabled: true, decants5ml: 2 }, // 0 sellados, menos decants
    ];

    const sorted = [...items].sort(compareByRestock).map((i) => i.name);
    expect(sorted).toEqual(['Omega', 'Gamma', 'Alfa', 'Delta', 'Beta', 'Zeta']);
  });

  it('desempata por nombre cuando no ambos tienen decants habilitados', () => {
    const items = [
      { name: 'Creed', units: 3, decant5mlEnabled: true, decants5ml: 8 }, // 2 sellados
      { name: 'Aventus', units: 2, hasDecants: false, decants5ml: 99 }, // 2 sellados (decants inhabilitados)
    ];

    const sorted = [...items].sort(compareByRestock).map((i) => i.name);
    expect(sorted).toEqual(['Aventus', 'Creed']);
  });
});
