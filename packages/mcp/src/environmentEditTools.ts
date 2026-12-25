import {
  encodePoimBlob,
  type LiquidKind,
  type PoimMeshComponent,
  type StageAmbientZone,
  type StageLiquidPlane,
  type Vec3,
} from '@astrolabe/core';
import { extractGlbTextures, parseGlbToPoim, parseObjToPoim } from '@astrolabe/spatial';
import type { AuthoringToolHost } from './authoringToolHost.ts';
import {
  decodeBase64Bytes,
  optionalStringOrClear,
  parseFogOverride,
  parseMaterialOverrides,
  requireEnum,
  requireFinite,
  requireInt,
  requireNonEmptyString,
  requireTuple,
} from './toolValidation.ts';

const LIQUID_KINDS = new Set<LiquidKind>(['water', 'lava', 'acid', 'swamp']);
const DAMAGE_ELEMENTS = new Set<NonNullable<StageLiquidPlane['damageElement']>>([
  'fire',
  'poison',
  'shock',
  'magic',
  'physical',
]);
const POIM_PHYSICS_SHAPES = new Set<PoimMeshComponent['physicsShape']>(['prim', 'convex', 'box', 'none']);
const AMBIENT_ZONE_SHAPES = new Set<StageAmbientZone['shape']>(['box', 'sphere']);
const DEFAULT_LIQUID_COLORS: Record<LiquidKind, [number, number, number, number]> = {
  water: [0.12, 0.35, 0.62, 0.72],
  lava: [0.95, 0.32, 0.08, 0.92],
  acid: [0.35, 0.82, 0.16, 0.85],
  swamp: [0.22, 0.32, 0.18, 0.82],
};

export const ENVIRONMENT_EDIT_TOOL_NAMES = new Set<string>([
  'add_liquid_plane',
  'update_liquid_plane',
  'import_custom_mesh',
  'update_poim_mesh',
  'add_ambient_zone',
  'update_ambient_zone',
]);

/** Executes liquid plane, custom POIM mesh, and ambient zone MCP tools. */
export async function runEnvironmentEditTool(
  host: AuthoringToolHost,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (name) {
      case 'add_liquid_plane': {
        const stageId = args.stageId !== undefined
          ? requireNonEmptyString(args.stageId, 'stageId')
          : host.projectStore.currentStageId;
        if (!host.projectStore.snapshot.stages[stageId]) {
          throw new Error(`Stage '${stageId}' not found`);
        }
        const kind = requireEnum<LiquidKind>(args.kind, LIQUID_KINDS, 'kind');
        const position = args.position !== undefined ? host.requireVec3(args.position, 'position') : ([0, -0.5, 0] as Vec3);
        const sizeArr = args.size !== undefined ? requireTuple(args.size, 2, 'size', { positive: true }) : [12, 12];
        const depth = args.depth !== undefined ? requireFinite(args.depth, 'depth', 0, true) : 2;
        if (args.swimmable !== undefined && typeof args.swimmable !== 'boolean') {
          throw new Error('Invalid swimmable: expected boolean');
        }
        const swimmable = args.swimmable !== undefined ? args.swimmable : (kind === 'water' || kind === 'swamp');
        const defaultDamage = kind === 'lava' ? 15 : kind === 'acid' ? 8 : 0;
        const damagePerSec = args.damagePerSec !== undefined
          ? requireFinite(args.damagePerSec, 'damagePerSec', 0)
          : defaultDamage;
        let damageElement: StageLiquidPlane['damageElement'] | undefined;
        if (args.damageElement !== undefined && args.damageElement !== null) {
          damageElement = requireEnum<NonNullable<StageLiquidPlane['damageElement']>>(
            args.damageElement,
            DAMAGE_ELEMENTS,
            'damageElement',
          );
        } else if (kind === 'lava') {
          damageElement = 'fire';
        } else if (kind === 'acid') {
          damageElement = 'poison';
        }
        const colorArr = args.color !== undefined
          ? requireTuple(args.color, 4, 'color', { min: 0, max: 1 })
          : DEFAULT_LIQUID_COLORS[kind];
        const name = args.name !== undefined ? requireNonEmptyString(args.name, 'name') : undefined;
        const key = host.projectStore.allocId(`liquid-${kind}`);

        const liquid: StageLiquidPlane = {
          key,
          ...(name ? { name } : {}),
          kind,
          t: position,
          size: [sizeArr[0]!, sizeArr[1]!],
          depth,
          color: [colorArr[0]!, colorArr[1]!, colorArr[2]!, colorArr[3]!],
          ...(damagePerSec > 0 ? { damagePerSec } : {}),
          ...(damageElement ? { damageElement } : {}),
          swimmable,
        };

        host.projectStore.transactStage(`Add ${kind} liquid plane`, (draft) => {
          draft.environment.liquids = [...draft.environment.liquids, liquid];
        }, { stageId, origin: 'agent' });

        const count = host.projectStore.snapshot.stages[stageId]!.environment.liquids.length;
        return { ok: true, key, count, revision: host.projectStore.version };
      }
      case 'update_liquid_plane': {
        const stageId = args.stageId !== undefined
          ? requireNonEmptyString(args.stageId, 'stageId')
          : host.projectStore.currentStageId;
        const targetStage = host.projectStore.snapshot.stages[stageId];
        if (!targetStage) {
          throw new Error(`Stage '${stageId}' not found`);
        }
        const key = requireNonEmptyString(args.key, 'key');
        const existingIdx = targetStage.environment.liquids.findIndex((l) => l.key === key);
        if (existingIdx < 0) {
          throw new Error(`Liquid plane '${key}' not found in stage '${stageId}'`);
        }
        if (args.remove === true) {
          host.projectStore.transactStage(`Remove liquid plane ${key}`, (draft) => {
            draft.environment.liquids = draft.environment.liquids.filter((l) => l.key !== key);
          }, { stageId, origin: 'agent' });
          const count = host.projectStore.snapshot.stages[stageId]!.environment.liquids.length;
          return { ok: true, key, removed: true, count, revision: host.projectStore.version };
        }
        if (args.remove !== undefined && typeof args.remove !== 'boolean') {
          throw new Error('Invalid remove: expected boolean');
        }

        const existing = targetStage.environment.liquids[existingIdx]!;
        const next: StageLiquidPlane = { ...existing };
        if (args.kind !== undefined) {
          next.kind = requireEnum<LiquidKind>(args.kind, LIQUID_KINDS, 'kind');
        }
        if (args.name !== undefined) {
          next.name = optionalStringOrClear(args.name, 'name');
        }
        if (args.position !== undefined) {
          next.t = host.requireVec3(args.position, 'position');
        }
        if (args.size !== undefined) {
          const s = requireTuple(args.size, 2, 'size', { positive: true });
          next.size = [s[0]!, s[1]!];
        }
        if (args.depth !== undefined) {
          next.depth = requireFinite(args.depth, 'depth', 0, true);
        }
        if (args.swimmable !== undefined) {
          if (typeof args.swimmable !== 'boolean') throw new Error('Invalid swimmable: expected boolean');
          next.swimmable = args.swimmable;
        }
        if (args.damagePerSec !== undefined) {
          next.damagePerSec = args.damagePerSec === null ? undefined : requireFinite(args.damagePerSec, 'damagePerSec', 0);
        }
        if (args.damageElement !== undefined) {
          next.damageElement = args.damageElement === null
            ? undefined
            : requireEnum<NonNullable<StageLiquidPlane['damageElement']>>(args.damageElement, DAMAGE_ELEMENTS, 'damageElement');
        }
        if (args.color !== undefined) {
          const c = requireTuple(args.color, 4, 'color', { min: 0, max: 1 });
          next.color = [c[0]!, c[1]!, c[2]!, c[3]!];
        }
        if (args.fogColor !== undefined) {
          next.fogColor = args.fogColor === null ? undefined : host.requireVec3(args.fogColor, 'fogColor');
        }
        if (args.fogDensity !== undefined) {
          next.fogDensity = args.fogDensity === null ? undefined : requireFinite(args.fogDensity, 'fogDensity', 0);
        }
        if (args.flowUv !== undefined) {
          if (args.flowUv === null) {
            next.flowUv = undefined;
          } else {
            const uv = requireTuple(args.flowUv, 2, 'flowUv');
            next.flowUv = [uv[0]!, uv[1]!];
          }
        }

        host.projectStore.transactStage(`Update liquid plane ${key}`, (draft) => {
          draft.environment.liquids = draft.environment.liquids.map((l) => (l.key === key ? next : l));
        }, { stageId, origin: 'agent' });

        const count = host.projectStore.snapshot.stages[stageId]!.environment.liquids.length;
        return { ok: true, key, liquid: next, count, revision: host.projectStore.version };
      }
      case 'import_custom_mesh': {
        const format = requireEnum<'obj' | 'glb'>(args.format, new Set(['obj', 'glb']), 'format');
        if (typeof args.data !== 'string' || !args.data.trim()) {
          throw new Error('Invalid data: expected non-empty string');
        }
        const name = requireNonEmptyString(args.name, 'name');
        const position = args.position !== undefined ? host.requireVec3(args.position, 'position') : ([0, 0, 0] as Vec3);
        const physicsShape = args.physicsShape !== undefined
          ? requireEnum<PoimMeshComponent['physicsShape']>(args.physicsShape, POIM_PHYSICS_SHAPES, 'physicsShape')
          : 'convex';
        if (args.doubleSided !== undefined && typeof args.doubleSided !== 'boolean') {
          throw new Error('Invalid doubleSided: expected boolean');
        }
        const parentId = args.parentId !== undefined && args.parentId !== null
          ? requireNonEmptyString(args.parentId, 'parentId')
          : null;
        if (parentId && !Object.hasOwn(host.projectStore.activeDoc.nodes, parentId)) {
          throw new Error(`Parent node '${parentId}' not found`);
        }

        const glbBytes = format === 'glb' ? decodeBase64Bytes(args.data) : null;
        const mesh = format === 'obj'
          ? parseObjToPoim(args.data, name)
          : parseGlbToPoim(glbBytes!, name);
        const encoded = encodePoimBlob(mesh);
        const assetHash = await host.projectStore.blobs.put(encoded);

        let extractedTextures = 0;
        let materialOverrides: PoimMeshComponent['materialOverrides'];
        if (glbBytes) {
          const extracted = extractGlbTextures(glbBytes);
          extractedTextures = extracted.length;
          if (extracted.length > 0) {
            materialOverrides = {};
            for (const tex of extracted) {
              const hash = await host.projectStore.blobs.put(tex.bytes);
              materialOverrides[tex.materialIndex] = { textureSha: hash };
            }
          }
        }

        const nodeId = host.nextId('poim');
        const comp: PoimMeshComponent = {
          kind: 'poimMesh',
          assetHash,
          physicsShape,
          ...(args.doubleSided !== undefined ? { doubleSided: args.doubleSided } : {}),
          ...(materialOverrides ? { materialOverrides } : {}),
        };

        host.projectStore.addNode({
          id: nodeId,
          parentId,
          name,
          kind: 'poim',
          t: position,
          r: [0, 0, 0],
          s: [1, 1, 1],
          components: [comp],
        }, { origin: 'agent' });

        return {
          ok: true,
          nodeId,
          assetHash,
          vertexCount: mesh.positions.length / 3,
          triangleCount: mesh.indices.length / 3,
          ...(format === 'glb' ? { extractedTextures } : {}),
          revision: host.projectStore.version,
        };
      }
      case 'update_poim_mesh': {
        const nodeId = requireNonEmptyString(args.nodeId, 'nodeId');
        const existing = host.getNode(nodeId);
        let updated = false;
        let nextComp: PoimMeshComponent | undefined;
        const nextComps = existing.components.map((c) => {
          if (updated || c.kind !== 'poimMesh') return c;
          updated = true;
          const patched: PoimMeshComponent = { ...c };
          if (args.physicsShape !== undefined) {
            patched.physicsShape = requireEnum<PoimMeshComponent['physicsShape']>(
              args.physicsShape,
              POIM_PHYSICS_SHAPES,
              'physicsShape',
            );
          }
          if (args.doubleSided !== undefined) {
            if (typeof args.doubleSided !== 'boolean') {
              throw new Error('Invalid doubleSided: expected boolean');
            }
            patched.doubleSided = args.doubleSided;
          }
          if (args.hiddenFaces !== undefined) {
            if (args.hiddenFaces === null) {
              patched.hiddenFaces = undefined;
            } else if (!Array.isArray(args.hiddenFaces)) {
              throw new Error('Invalid hiddenFaces: expected array of non-negative integers or null');
            } else {
              const seen = new Set<number>();
              const faces: number[] = [];
              for (let i = 0; i < args.hiddenFaces.length; i++) {
                const f = requireInt(args.hiddenFaces[i], `hiddenFaces[${i}]`, 0);
                if (!seen.has(f)) {
                  seen.add(f);
                  faces.push(f);
                }
              }
              patched.hiddenFaces = faces;
            }
          }
          if (args.materialOverrides !== undefined) {
            patched.materialOverrides = args.materialOverrides === null
              ? undefined
              : parseMaterialOverrides(args.materialOverrides);
          }
          nextComp = patched;
          return patched;
        });
        if (!updated || !nextComp) {
          throw new Error(`Node '${nodeId}' does not have a poimMesh component`);
        }
        host.projectStore.updateNode(
          nodeId,
          { components: nextComps },
          `Update poimMesh on ${existing.name}`,
          { origin: 'agent' },
        );
        return {
          ok: true,
          nodeId,
          component: nextComp,
          revision: host.projectStore.version,
        };
      }
      case 'add_ambient_zone': {
        const stageId = args.stageId !== undefined
          ? requireNonEmptyString(args.stageId, 'stageId')
          : host.projectStore.currentStageId;
        const targetStage = host.projectStore.snapshot.stages[stageId];
        if (!targetStage) {
          throw new Error(`Stage '${stageId}' not found`);
        }
        const shape = requireEnum<StageAmbientZone['shape']>(args.shape, AMBIENT_ZONE_SHAPES, 'shape');
        const center = host.requireVec3(args.center, 'center');
        const existingZones = targetStage.environment.atmosphere.ambientZones ?? [];
        const key = args.key !== undefined
          ? requireNonEmptyString(args.key, 'key')
          : host.projectStore.allocId(`ambient-${shape}`);
        if (existingZones.some((z) => z.key === key)) {
          throw new Error(`Ambient zone '${key}' already exists in stage '${stageId}'`);
        }
        let halfExtents: Vec3 | undefined;
        if (args.halfExtents !== undefined) {
          halfExtents = host.requireVec3(args.halfExtents, 'halfExtents', true);
        } else if (shape === 'box') {
          halfExtents = [8, 4, 8];
        }
        let radius: number | undefined;
        if (args.radius !== undefined) {
          radius = requireFinite(args.radius, 'radius', 0, true);
        } else if (shape === 'sphere') {
          radius = 8;
        }
        const falloffMeters = args.falloffMeters !== undefined
          ? requireFinite(args.falloffMeters, 'falloffMeters', 0)
          : undefined;
        const ambientSound = args.ambientSound !== undefined
          ? requireNonEmptyString(args.ambientSound, 'ambientSound')
          : undefined;
        const musicTrack = args.musicTrack !== undefined
          ? requireNonEmptyString(args.musicTrack, 'musicTrack')
          : undefined;
        const fogOverride = args.fogOverride !== undefined && args.fogOverride !== null
          ? parseFogOverride(args.fogOverride, 'fogOverride')
          : undefined;

        const zone: StageAmbientZone = {
          key,
          shape,
          center,
          ...(halfExtents !== undefined ? { halfExtents } : {}),
          ...(radius !== undefined ? { radius } : {}),
          ...(falloffMeters !== undefined ? { falloffMeters } : {}),
          ...(ambientSound !== undefined ? { ambientSound } : {}),
          ...(musicTrack !== undefined ? { musicTrack } : {}),
          ...(fogOverride !== undefined ? { fogOverride } : {}),
        };

        host.projectStore.transactStage(`Add ambient zone ${key}`, (draft) => {
          const prev = draft.environment.atmosphere.ambientZones ?? [];
          draft.environment.atmosphere.ambientZones = [...prev, zone];
        }, { stageId, origin: 'agent' });

        const count = (host.projectStore.snapshot.stages[stageId]!.environment.atmosphere.ambientZones ?? []).length;
        return { ok: true, key, count, revision: host.projectStore.version };
      }
      case 'update_ambient_zone': {
        const stageId = args.stageId !== undefined
          ? requireNonEmptyString(args.stageId, 'stageId')
          : host.projectStore.currentStageId;
        const targetStage = host.projectStore.snapshot.stages[stageId];
        if (!targetStage) {
          throw new Error(`Stage '${stageId}' not found`);
        }
        const key = requireNonEmptyString(args.key, 'key');
        const existingZones = targetStage.environment.atmosphere.ambientZones ?? [];
        const existingIdx = existingZones.findIndex((z) => z.key === key);
        if (existingIdx < 0) {
          throw new Error(`Ambient zone '${key}' not found in stage '${stageId}'`);
        }
        if (args.remove === true) {
          host.projectStore.transactStage(`Remove ambient zone ${key}`, (draft) => {
            draft.environment.atmosphere.ambientZones = (draft.environment.atmosphere.ambientZones ?? []).filter(
              (z) => z.key !== key,
            );
          }, { stageId, origin: 'agent' });
          const count = (host.projectStore.snapshot.stages[stageId]!.environment.atmosphere.ambientZones ?? []).length;
          return { ok: true, key, removed: true, count, revision: host.projectStore.version };
        }
        if (args.remove !== undefined && typeof args.remove !== 'boolean') {
          throw new Error('Invalid remove: expected boolean');
        }

        const existing = existingZones[existingIdx]!;
        const next: StageAmbientZone = { ...existing };
        if (args.shape !== undefined) {
          next.shape = requireEnum<StageAmbientZone['shape']>(args.shape, AMBIENT_ZONE_SHAPES, 'shape');
        }
        if (args.center !== undefined) {
          next.center = host.requireVec3(args.center, 'center');
        }
        if (args.halfExtents !== undefined) {
          next.halfExtents = args.halfExtents === null
            ? undefined
            : host.requireVec3(args.halfExtents, 'halfExtents', true);
        }
        if (args.radius !== undefined) {
          next.radius = args.radius === null
            ? undefined
            : requireFinite(args.radius, 'radius', 0, true);
        }
        if (args.falloffMeters !== undefined) {
          next.falloffMeters = args.falloffMeters === null
            ? undefined
            : requireFinite(args.falloffMeters, 'falloffMeters', 0);
        }
        if (args.ambientSound !== undefined) {
          next.ambientSound = optionalStringOrClear(args.ambientSound, 'ambientSound');
        }
        if (args.musicTrack !== undefined) {
          next.musicTrack = optionalStringOrClear(args.musicTrack, 'musicTrack');
        }
        if (args.fogOverride !== undefined) {
          next.fogOverride = args.fogOverride === null
            ? undefined
            : parseFogOverride(args.fogOverride, 'fogOverride');
        }

        host.projectStore.transactStage(`Update ambient zone ${key}`, (draft) => {
          draft.environment.atmosphere.ambientZones = (draft.environment.atmosphere.ambientZones ?? []).map((z) =>
            z.key === key ? next : z,
          );
        }, { stageId, origin: 'agent' });

        const count = (host.projectStore.snapshot.stages[stageId]!.environment.atmosphere.ambientZones ?? []).length;
        return { ok: true, key, zone: next, count, revision: host.projectStore.version };
      }
    default:
      throw new Error(`Unknown environment edit tool '${name}'`);
  }
}
