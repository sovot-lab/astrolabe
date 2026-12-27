import { describe, expect, it } from 'vitest';
import {
  DECOR_CATALOG_FLATS,
  DECOR_CATALOG_MODELS,
  DECOR_CATEGORIES,
  getDecorFlatMeta,
  getDecorModelMeta,
  searchDecorFlats,
  searchDecorModels,
} from '../src/index.ts';

describe('decorCatalog', () => {
  it('contains over 1,500 unique, categorized, plain-English decor entries', () => {
    expect(DECOR_CATALOG_MODELS.length + DECOR_CATALOG_FLATS.length).toBeGreaterThanOrEqual(1500);
    const validCats = new Set(DECOR_CATEGORIES.map((c) => c.id));
    const modelIds = new Set<number>();
    for (const m of DECOR_CATALOG_MODELS) {
      expect(modelIds.has(m.modelId), `duplicate modelId ${m.modelId}`).toBe(false);
      modelIds.add(m.modelId);
      expect(m.label.trim().length, `empty label for model ${m.modelId}`).toBeGreaterThan(0);
      expect(validCats.has(m.category), `invalid category ${m.category} for model ${m.modelId}`).toBe(true);
      expect(m.label).not.toMatch(/[\u2013\u2014!]/);
      expect(m.tags).not.toMatch(/[\u2013\u2014!]/);
    }

    const flatKeys = new Set<string>();
    for (const f of DECOR_CATALOG_FLATS) {
      const k = `${f.archive}.${f.record}`;
      expect(flatKeys.has(k), `duplicate flat ${k}`).toBe(false);
      flatKeys.add(k);
      expect(f.label.trim().length, `empty label for flat ${k}`).toBeGreaterThan(0);
      expect(validCats.has(f.category), `invalid category ${f.category} for flat ${k}`).toBe(true);
      expect(f.label).not.toMatch(/[\u2013\u2014!]/);
      expect(f.tags).not.toMatch(/[\u2013\u2014!]/);
    }
  });

  it('supports direct lookup and multi-token tag/category search', () => {
    expect(getDecorModelMeta(41118)?.label).toBe('Anvil');
    expect(getDecorFlatMeta(210, 5)?.label).toBe('Tall Candelabra');

    const woodChairs = searchDecorModels('chair wood');
    expect(woodChairs.length).toBeGreaterThan(0);
    expect(woodChairs.every((m) => `${m.label} ${m.category} ${m.tags} ${m.modelId}`.toLowerCase().includes('chair'))).toBe(true);

    const seating = searchDecorModels('', 'seating');
    expect(seating.length).toBeGreaterThan(0);
    expect(seating.every((m) => m.category === 'seating')).toBe(true);

    const lightCandles = searchDecorFlats('candle', 'lights');
    expect(lightCandles.length).toBeGreaterThan(0);
    expect(lightCandles.every((f) => f.category === 'lights')).toBe(true);
  });
});
