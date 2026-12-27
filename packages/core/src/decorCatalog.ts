import rawCatalog from './decorCatalog.json' with { type: 'json' };

export type DecorCategoryId = 'architecture' | 'seating' | 'tables' | 'beds' | 'storage' | 'shelves' | 'hearths' | 'lights' | 'kitchen' | 'wall' | 'floor' | 'altars' | 'arms' | 'doors' | 'dungeon' | 'stations' | 'signs' | 'plants' | 'outdoor' | 'people' | 'treasure' | 'clothing' | 'misc';
export interface DecorCategoryDef { id: DecorCategoryId; label: string; }
export interface DecorModelEntry { modelId: number; label: string; category: DecorCategoryId; tags: string; description: string; }
export interface DecorFlatEntry { archive: number; record: number; label: string; category: DecorCategoryId; tags: string; }

export const DECOR_CATEGORIES: readonly DecorCategoryDef[] = rawCatalog.categories as DecorCategoryDef[];
export const DECOR_CATALOG_MODELS: readonly DecorModelEntry[] = rawCatalog.models as DecorModelEntry[];
export const DECOR_CATALOG_FLATS: readonly DecorFlatEntry[] = rawCatalog.flats as DecorFlatEntry[];

const MODEL_META_BY_ID = new Map<number, DecorModelEntry>(DECOR_CATALOG_MODELS.map((e) => [e.modelId, e]));
const FLAT_META_BY_KEY = new Map<string, DecorFlatEntry>(DECOR_CATALOG_FLATS.map((e) => [`${e.archive}.${e.record}`, e]));

export const getDecorModelMeta = (modelId: number): DecorModelEntry | undefined => MODEL_META_BY_ID.get(Math.round(modelId));
export const getDecorFlatMeta = (archive: number, record: number): DecorFlatEntry | undefined => FLAT_META_BY_KEY.get(`${Math.round(archive)}.${Math.round(record)}`);

function filterDecor<T extends { label: string; category: DecorCategoryId; tags: string }>(
  items: readonly T[],
  keyOf: (e: T) => string | number,
  query = '',
  category?: DecorCategoryId | 'all',
): T[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const cat = category && category !== 'all' ? category : null;
  return items.filter((e) => {
    if (cat && e.category !== cat) return false;
    if (tokens.length === 0) return true;
    const hay = `${e.label} ${e.category} ${e.tags} ${keyOf(e)}`.toLowerCase();
    return tokens.every((tok) => hay.includes(tok));
  });
}

export const searchDecorModels = (query = '', category?: DecorCategoryId | 'all'): DecorModelEntry[] =>
  filterDecor(DECOR_CATALOG_MODELS, (e) => e.modelId, query, category);

export const searchDecorFlats = (query = '', category?: DecorCategoryId | 'all'): DecorFlatEntry[] =>
  filterDecor(DECOR_CATALOG_FLATS, (e) => `${e.archive}.${e.record}`, query, category);
