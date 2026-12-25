import { AUTHORING_SCHEMA_VERSION, type AstrolabeDocument, type AuthoringMode } from './schema.ts';
import { migrateDocumentToV4, type AstrolabeProjectV4 } from './schemaV4.ts';

export interface BlankDungeonOptions {
  title?: string;
  author?: string;
  description?: string;
  assetMode?: 'arena2' | 'fallback';
  authoringMode?: AuthoringMode;
}

let blankDocSeq = 0;

/** Creates a blank schema-v3 dungeon document with zero nodes on an empty grid. */
export function createBlankDungeonDocument(opts?: BlankDungeonOptions): AstrolabeDocument {
  const title = opts?.title?.trim() || 'Untitled Dungeon';
  return {
    schema: AUTHORING_SCHEMA_VERSION,
    id: `dungeon-${Date.now().toString(36)}-${++blankDocSeq}`,
    title,
    author: opts?.author?.trim() || 'Astrolabe Builder',
    description: opts?.description ?? '',
    assetMode: opts?.assetMode ?? 'arena2',
    authoringMode: opts?.authoringMode ?? 'dungeonAndScenario',
    stage: {
      name: title,
      regionIndex: 17,
      locationType: 3,
      dungeonType: 0,
      worldClimate: 231,
      pixelX: 418,
      pixelY: 292,
      discovered: true,
      entranceBlock: 'NBF00001.RDB',
      idRange: 0,
      dungeonNumber: 0,
    },
    nodes: {},
    rootOrder: [],
    children: {},
    blockSnapshots: {},
    assets: {},
  };
}

/** The same blank dungeon as a single-stage astrolabe-doc/4 project. */
export function createBlankProjectV4(opts?: BlankDungeonOptions): AstrolabeProjectV4 {
  return migrateDocumentToV4(createBlankDungeonDocument(opts));
}
