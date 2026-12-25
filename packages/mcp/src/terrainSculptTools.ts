import {
  applyTerrainBrush,
  createFlatTerrainData,
  decodeTerrainBlob,
  degToFileRot,
  encodeTerrainBlob,
  nodeGraph,
  sampleTerrainHeight,
  type DocNode,
  type StageLandConfig,
  type StageScene,
  type StageSplatEntry,
  type TerrainBlobData,
  type TerrainBrushMode,
} from '@astrolabe/core';
import {
  DEFAULT_SPLAT_PALETTE,
  NATURE_SCATTER_PRESETS,
  applyTerrainSplatBrush,
  generateScatterPlacements,
} from '@astrolabe/spatial';
import type { AuthoringToolHost } from './authoringToolHost.ts';
import {
  isPlainObject,
  requireEnum,
  requireFinite,
  requireInt,
  requireNonEmptyString,
  requireTuple,
} from './toolValidation.ts';

const TERRAIN_BRUSH_MODES = new Set<TerrainBrushMode>(['raise', 'lower', 'smooth', 'flatten']);
const NATURE_SCATTER_KINDS = new Set<'trees' | 'bushes' | 'rocks'>(['trees', 'bushes', 'rocks']);
const NATURE_SCATTER_LABELS: Record<'trees' | 'bushes' | 'rocks', string> = {
  trees: 'Tree',
  bushes: 'Bush',
  rocks: 'Rock',
};

interface ParsedTerrainStroke {
  mode: TerrainBrushMode;
  x: number;
  z: number;
  radiusM: number;
  strength: number;
  targetHeight?: number;
}

function parseTerrainStroke(raw: Record<string, unknown>, label: string): ParsedTerrainStroke {
  const mode = requireEnum<TerrainBrushMode>(raw.mode, TERRAIN_BRUSH_MODES, `${label}.mode`);
  const x = requireFinite(raw.x, `${label}.x`);
  const z = requireFinite(raw.z, `${label}.z`);
  const radiusM = requireFinite(raw.radiusM, `${label}.radiusM`, 0, true);
  const strength = requireFinite(raw.strength, `${label}.strength`, 0, true);
  const stroke: ParsedTerrainStroke = { mode, x, z, radiusM, strength };
  if (raw.targetHeight !== undefined) {
    stroke.targetHeight = requireFinite(raw.targetHeight, `${label}.targetHeight`);
  }
  return stroke;
}

interface ParsedSplatStroke {
  x: number;
  z: number;
  radiusM: number;
  splatIndex: number;
}

function defaultSplatPaletteEntries(): StageSplatEntry[] {
  if (DEFAULT_SPLAT_PALETTE.length > 0) {
    return DEFAULT_SPLAT_PALETTE.map((entry) => ({
      name: entry.name,
      dfTexture: [entry.dfTexture[0], entry.dfTexture[1]] as [number, number],
      tileMeters: entry.tileMeters,
    }));
  }
  return [{ name: 'Ground', tileMeters: 4 }];
}

function createDefaultLandState(
  stageId: string,
  args: Record<string, unknown>,
): { config: StageLandConfig; terrainData: TerrainBlobData } {
  const gridX = args.gridX !== undefined ? requireInt(args.gridX, 'gridX', 2) : 33;
  const gridZ = args.gridZ !== undefined ? requireInt(args.gridZ, 'gridZ', 2) : 33;
  const cellSize = args.cellSize !== undefined ? requireFinite(args.cellSize, 'cellSize', 0.25) : 2;
  const baseY = args.baseY !== undefined ? requireFinite(args.baseY, 'baseY') : 0;
  const initData = createFlatTerrainData(gridX, gridZ, cellSize, baseY);
  const origin: [number, number] = args.origin !== undefined
    ? (() => {
        const o = requireTuple(args.origin, 2, 'origin');
        return [o[0]!, o[1]!];
      })()
    : [
        -((initData.gridX - 1) * initData.cellSize) * 0.5,
        -((initData.gridZ - 1) * initData.cellSize) * 0.5,
      ];
  const config: StageLandConfig = {
    terrainFile: `terrain-${stageId}.alnd`,
    gridX: initData.gridX,
    gridZ: initData.gridZ,
    origin,
    cellSize: initData.cellSize,
    baseY: initData.baseY,
    splatPalette: defaultSplatPaletteEntries(),
  };
  return { config, terrainData: initData };
}

/** The stage's land config and heights, or fresh flat land when the stage has none. */
function loadLandData(
  host: AuthoringToolHost,
  stage: StageScene,
  stageId: string,
  args: Record<string, unknown>,
): { config: StageLandConfig; terrainData: TerrainBlobData } {
  const ground = stage.environment.ground;
  if (ground.mode !== 'land') return createDefaultLandState(stageId, args);
  const { config, terrainBlobHash } = ground;
  if (!terrainBlobHash) return { config, terrainData: createFlatTerrainData(config.gridX, config.gridZ, config.cellSize, config.baseY) };
  const bytes = host.projectStore.blobs.get(terrainBlobHash);
  if (!bytes) throw new Error(`Terrain blob '${terrainBlobHash}' not found in BlobStore`);
  return { config, terrainData: decodeTerrainBlob(bytes) };
}

function resolveSplatIndex(
  rawIndex: unknown,
  rawName: unknown,
  stagePalette: readonly StageSplatEntry[],
  label: string,
): number {
  if (rawIndex !== undefined) {
    const idx = requireInt(rawIndex, `${label}.splatIndex`, 0);
    if (idx > 15) {
      throw new Error(`Invalid ${label}.splatIndex: expected integer in [0, 15]`);
    }
    return idx;
  }
  if (rawName !== undefined) {
    const target = requireNonEmptyString(rawName, `${label}.splatName`).toLowerCase();
    const stageIdx = stagePalette.findIndex((entry) => entry.name.toLowerCase() === target);
    if (stageIdx >= 0 && stageIdx <= 15) {
      return stageIdx;
    }
    const presetEntry = DEFAULT_SPLAT_PALETTE.find((entry) => entry.name.toLowerCase() === target);
    if (presetEntry && presetEntry.index >= 0 && presetEntry.index <= 15) {
      return presetEntry.index;
    }
    const known = [
      ...new Set([
        ...stagePalette.map((e) => e.name),
        ...DEFAULT_SPLAT_PALETTE.map((e) => e.name),
      ]),
    ];
    throw new Error(
      `Unknown ${label}.splatName '${String(rawName)}'${known.length ? `; expected one of ${known.join(', ')}` : ''}`,
    );
  }
  throw new Error(`Invalid ${label}: expected splatIndex (0..15) or splatName`);
}

function parseSplatStroke(
  raw: Record<string, unknown>,
  stagePalette: readonly StageSplatEntry[],
  fallbackIndex: unknown,
  fallbackName: unknown,
  label: string,
): ParsedSplatStroke {
  const x = requireFinite(raw.x, `${label}.x`);
  const z = requireFinite(raw.z, `${label}.z`);
  const radiusM = requireFinite(raw.radiusM, `${label}.radiusM`, 0, true);
  const splatIndex = resolveSplatIndex(
    raw.splatIndex !== undefined ? raw.splatIndex : fallbackIndex,
    raw.splatName !== undefined ? raw.splatName : fallbackName,
    stagePalette,
    label,
  );
  return { x, z, radiusM, splatIndex };
}

export const TERRAIN_SCULPT_TOOL_NAMES = new Set<string>([
  'sculpt_terrain',
  'list_terrain_splats',
  'paint_terrain_splat',
  'scatter_nature',
]);

/** Executes terrain sculpting, splat painting, and nature scatter MCP tools. */
export async function runTerrainSculptTool(
  host: AuthoringToolHost,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (name) {
      case 'sculpt_terrain': {
        const stageId = args.stageId !== undefined
          ? requireNonEmptyString(args.stageId, 'stageId')
          : host.projectStore.currentStageId;
        const targetStage = host.projectStore.snapshot.stages[stageId];
        if (!targetStage) {
          throw new Error(`Stage '${stageId}' not found`);
        }

        let strokes: ParsedTerrainStroke[];
        if (args.strokes !== undefined) {
          if (!Array.isArray(args.strokes) || args.strokes.length === 0) {
            throw new Error('Invalid strokes: expected non-empty array');
          }
          strokes = args.strokes.map((entry, idx) => {
            if (!isPlainObject(entry)) {
              throw new Error(`Invalid strokes[${idx}]: expected object`);
            }
            return parseTerrainStroke(entry, `strokes[${idx}]`);
          });
        } else {
          strokes = [parseTerrainStroke(args, 'sculpt_terrain')];
        }

        const { config, terrainData: loaded } = loadLandData(host, targetStage, stageId, args);
        let terrainData = loaded;

        let modifiedCells = 0;
        let current = terrainData;
        for (const stroke of strokes) {
          const res = applyTerrainBrush(current, stroke.x, stroke.z, config.origin, {
            mode: stroke.mode,
            radiusM: stroke.radiusM,
            strength: stroke.strength,
            targetHeight: stroke.targetHeight,
          });
          current = res.data;
          modifiedCells += res.modifiedCells;
        }

        const encoded = encodeTerrainBlob(current);
        const terrainBlobHash = await host.projectStore.blobs.put(encoded);
        const lastStroke = strokes[strokes.length - 1]!;
        const sampleHeight = sampleTerrainHeight(current, lastStroke.x, lastStroke.z, config.origin);

        host.projectStore.transactStage(`Sculpt terrain (${strokes.length} stroke${strokes.length === 1 ? '' : 's'})`, (draft) => {
          draft.environment.ground = {
            mode: 'land',
            config,
            terrainBlobHash,
          };
        }, { stageId, origin: 'agent' });

        return {
          ok: true,
          terrainBlobHash,
          modifiedCells,
          sampleHeight,
          revision: host.projectStore.version,
        };
      }
      case 'list_terrain_splats': {
        const stageId = args.stageId !== undefined
          ? requireNonEmptyString(args.stageId, 'stageId')
          : host.projectStore.currentStageId;
        const targetStage = host.projectStore.snapshot.stages[stageId];
        if (!targetStage) {
          throw new Error(`Stage '${stageId}' not found`);
        }
        const ground = targetStage.environment.ground;
        const isLand = ground.mode === 'land';
        const splatPalette = ground.mode === 'land' && ground.config.splatPalette.length > 0
          ? ground.config.splatPalette
          : DEFAULT_SPLAT_PALETTE;
        return {
          ok: true,
          stageId,
          isLand,
          splatPalette,
          natureScatterPresets: NATURE_SCATTER_PRESETS,
        };
      }
      case 'paint_terrain_splat': {
        const stageId = args.stageId !== undefined
          ? requireNonEmptyString(args.stageId, 'stageId')
          : host.projectStore.currentStageId;
        const targetStage = host.projectStore.snapshot.stages[stageId];
        if (!targetStage) {
          throw new Error(`Stage '${stageId}' not found`);
        }

        const { config, terrainData: loaded } = loadLandData(host, targetStage, stageId, args);
        let terrainData = loaded;

        let strokes: ParsedSplatStroke[];
        if (args.strokes !== undefined) {
          if (!Array.isArray(args.strokes) || args.strokes.length === 0) {
            throw new Error('Invalid strokes: expected non-empty array');
          }
          strokes = args.strokes.map((entry, idx) => {
            if (!isPlainObject(entry)) {
              throw new Error(`Invalid strokes[${idx}]: expected object`);
            }
            return parseSplatStroke(entry, config.splatPalette, args.splatIndex, args.splatName, `strokes[${idx}]`);
          });
        } else {
          strokes = [parseSplatStroke(args, config.splatPalette, undefined, undefined, 'paint_terrain_splat')];
        }

        let modifiedCells = 0;
        let current = terrainData;
        for (const stroke of strokes) {
          const res = applyTerrainSplatBrush(current, stroke.x, stroke.z, config.origin, {
            splatIndex: stroke.splatIndex,
            radiusM: stroke.radiusM,
          });
          current = res.data;
          modifiedCells += res.modifiedCells;
        }

        const encoded = encodeTerrainBlob(current);
        const terrainBlobHash = await host.projectStore.blobs.put(encoded);
        const lastStroke = strokes[strokes.length - 1]!;

        host.projectStore.transactStage(`Paint terrain splat (${strokes.length} stroke${strokes.length === 1 ? '' : 's'})`, (draft) => {
          draft.environment.ground = {
            mode: 'land',
            config,
            terrainBlobHash,
          };
        }, { stageId, origin: 'agent' });

        return {
          ok: true,
          terrainBlobHash,
          splatIndex: lastStroke.splatIndex,
          modifiedCells,
          revision: host.projectStore.version,
        };
      }
      case 'scatter_nature': {
        const stageId = args.stageId !== undefined
          ? requireNonEmptyString(args.stageId, 'stageId')
          : host.projectStore.currentStageId;
        const targetStage = host.projectStore.snapshot.stages[stageId];
        if (!targetStage) {
          throw new Error(`Stage '${stageId}' not found`);
        }

        const preset = requireEnum<'trees' | 'bushes' | 'rocks'>(args.preset, NATURE_SCATTER_KINDS, 'preset');
        const x = requireFinite(args.x, 'x');
        const z = requireFinite(args.z, 'z');
        const radiusM = requireFinite(args.radiusM, 'radiusM', 0, true);
        const count = requireInt(args.count, 'count', 1);
        if (count > 500) {
          throw new Error('Invalid count: expected integer <= 500');
        }
        const minSpacingM = args.minSpacingM !== undefined
          ? requireFinite(args.minSpacingM, 'minSpacingM', 0, true)
          : undefined;
        const seed = args.seed !== undefined ? requireInt(args.seed, 'seed') : undefined;
        let textureArchive: number | undefined;
        if (args.textureArchive !== undefined) {
          textureArchive = requireInt(args.textureArchive, 'textureArchive', 0);
          if (textureArchive > 510) {
            throw new Error('Invalid textureArchive: expected integer in [0, 510]');
          }
        }
        let textureRecords: number[] | undefined;
        if (args.textureRecords !== undefined) {
          if (!Array.isArray(args.textureRecords) || args.textureRecords.length === 0) {
            throw new Error('Invalid textureRecords: expected non-empty array of integers in [0, 255]');
          }
          textureRecords = args.textureRecords.map((entry, idx) => {
            const rec = requireInt(entry, `textureRecords[${idx}]`, 0);
            if (rec > 255) {
              throw new Error(`Invalid textureRecords[${idx}]: expected integer in [0, 255]`);
            }
            return rec;
          });
        }
        const parentId = args.parentId !== undefined && args.parentId !== null
          ? requireNonEmptyString(args.parentId, 'parentId')
          : null;
        if (parentId && !Object.hasOwn(targetStage.nodes, parentId)) {
          throw new Error(`Parent node '${parentId}' not found in stage '${stageId}'`);
        }
        const groupName = args.groupName !== undefined
          ? requireNonEmptyString(args.groupName, 'groupName')
          : 'Nature Scatter';

        const needsLandInit = targetStage.environment.ground.mode !== 'land';
        const { config, terrainData } = loadLandData(host, targetStage, stageId, args);

        const terrainBlobHash = needsLandInit
          ? await host.projectStore.blobs.put(encodeTerrainBlob(terrainData))
          : undefined;

        const placements = generateScatterPlacements(terrainData, config.origin, x, z, {
          preset,
          radiusM,
          count,
          ...(minSpacingM !== undefined ? { minSpacingM } : {}),
          ...(seed !== undefined ? { seed } : {}),
          ...(textureArchive !== undefined ? { textureArchive } : {}),
          ...(textureRecords !== undefined ? { textureRecords } : {}),
        });

        const groupId = host.projectStore.allocId('nature-scatter');
        const createdNodeIds: string[] = [];
        const label = NATURE_SCATTER_LABELS[preset];
        const nodesToAdd: DocNode[] = [
          {
            id: groupId,
            parentId,
            name: groupName,
            kind: 'room',
            t: [0, 0, 0],
            r: [0, 0, 0],
            s: [1, 1, 1],
            components: [],
          },
        ];

        for (let i = 0; i < placements.length; i++) {
          const p = placements[i]!;
          const childId = host.projectStore.allocId(`scatter-${preset}`);
          createdNodeIds.push(childId);
          nodesToAdd.push({
            id: childId,
            parentId: groupId,
            name: `${label} ${i + 1}`,
            kind: 'flat',
            t: [p.position[0], p.position[1], p.position[2]],
            r: degToFileRot([0, p.yawDeg, 0]),
            s: [p.scale, p.scale, p.scale],
            components: [
              {
                kind: 'flat',
                textureArchive: p.textureArchive,
                textureRecord: p.textureRecord,
              },
            ],
          });
        }

        host.projectStore.transactStage(`Scatter nature (${preset}, ${createdNodeIds.length})`, (draft) => {
          if (needsLandInit && terrainBlobHash) {
            draft.environment.ground = {
              mode: 'land',
              config,
              terrainBlobHash,
            };
          }
          for (const node of nodesToAdd) {
            nodeGraph.addNode(draft, node);
          }
        }, { stageId, origin: 'agent' });

        return {
          ok: true,
          groupId,
          createdNodeIds,
          revision: host.projectStore.version,
        };
      }
    default:
      throw new Error(`Unknown terrain sculpt tool '${name}'`);
  }
}
