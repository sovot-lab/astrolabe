import {
  buildPrimMesh,
  canonicalJsonSha256,
  cloneClipboardIntoStage,
  createBlankDungeonDocument,
  degToFileRot,
  packAstrolabeProjectV4,
  serializeClipboardSubtrees,
  viewStage,
  type AuthoringMode,
  type DocNode,
  type EncounterComponent,
  type GridPlacementComponent,
  type StageLocation,
  type Vec3,
} from '@astrolabe/core';
import type { AuthoringToolHost } from './authoringToolHost.ts';
import { commitStagedBatch } from './batchCommit.ts';
import { ENCOUNTER_BEHAVIORS, patchGridCell } from './componentPatchers.ts';
import { LIVE_ONLY_TOOLS } from './toolPolicy.ts';
import { invalidToolArgs } from './mcpServer.ts';
import { applyClassicPinMode } from '@astrolabe/spatial';
import { ENVIRONMENT_EDIT_TOOL_NAMES, runEnvironmentEditTool } from './environmentEditTools.ts';
import { TERRAIN_SCULPT_TOOL_NAMES, runTerrainSculptTool } from './terrainSculptTools.ts';
import {
  HEX_COLOR_RE,
  isPlainObject,
  PIN_MODES,
  primFields,
  requireEnum,
  requireFinite,
  requireInt,
  requireIntIn,
  requireNodeIds,
  requireNonEmptyString,
} from './toolValidation.ts';

export const NODE_EDIT_TOOL_NAMES = new Set<string>([
  'add_prim',
  'edit_prim_shape',
  'patch_classic_pin',
  'apply_remediation',
  'link_nodes',
  'duplicate_node',
  'paint_prim_face',
  'pack_archive',
  'set_authoring_mode',
  'batch_transact',
  'set_document_metadata',
  'new_document',
  'update_stage_metadata',
  'copy_nodes_to_stage',
  'batch_update_nodes',
  'add_liquid_plane',
  'update_liquid_plane',
  'sculpt_terrain',
  'import_custom_mesh',
  'update_poim_mesh',
  'list_terrain_splats',
  'paint_terrain_splat',
  'scatter_nature',
  'add_ambient_zone',
  'update_ambient_zone',
]);

/** Executes primitive editing, classic pin patching, batch, metadata, and v4 archive MCP tools. */
export async function runNodeEditTool(
  host: AuthoringToolHost,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  if (TERRAIN_SCULPT_TOOL_NAMES.has(name)) return runTerrainSculptTool(host, name, args);
  if (ENVIRONMENT_EDIT_TOOL_NAMES.has(name)) return runEnvironmentEditTool(host, name, args);
  switch (name) {
      case 'add_prim': {
        const fields = primFields(host, args);
        const shape = fields.shape ?? 'box';
        const size = fields.size ?? ([1.5, 2.0, 1.5] as [number, number, number]);
        const t = args.t !== undefined ? host.requireVec3(args.t, 't') : ([30, 0, 12] as [number, number, number]);
        const rDeg = args.rDeg !== undefined ? host.requireVec3(args.rDeg, 'rDeg') : ([0, 0, 0] as [number, number, number]);
        const parentId = typeof args.parentId === 'string' ? args.parentId : null;
        const id = host.nextId('agent-prim');
        host.projectStore.addNode({
          id,
          parentId,
          name: typeof args.name === 'string' ? args.name : `Agent ${shape}`,
          kind: 'prim',
          t,
          r: degToFileRot(rDeg),
          s: [1, 1, 1],
          components: [
            {
              kind: 'prim',
              shape,
              size,
              hollow: fields.hollow ?? 0,
              twist: fields.twist ?? 0,
              taper: fields.taper,
              textureArchive: 74,
              textureRecord: 1,
            },
          ],
        }, { origin: 'agent' });
        return { ok: true, nodeId: id };
      }
      case 'edit_prim_shape': {
        const nodeId = String(args.nodeId ?? '');
        const existing = host.getNode(nodeId);
        if (!existing.components.some((c) => c.kind === 'prim')) throw new Error(`Node '${nodeId}' does not have a prim component`);
        const fields = primFields(host, args);
        const nextComps = existing.components.map((c) => (c.kind === 'prim' ? { ...c, ...fields } : c));
        host.projectStore.updateNode(nodeId, { components: nextComps }, `Edit prim ${existing.name}`, { origin: 'agent' });
        return { ok: true, nodeId };
      }
      case 'patch_classic_pin': {
        const nodeId = String(args.nodeId ?? '');
        const existing = host.getNode(nodeId);
        const mode = requireEnum<'set' | 'hide' | 'detach' | 'adopt'>(args.mode ?? 'set', PIN_MODES, 'mode');
        if (args.fields !== undefined && !isPlainObject(args.fields)) throw new Error('Invalid fields: expected object');
        if (!existing.components.some((c) => c.kind === 'classicPin')) throw new Error(`Node '${nodeId}' does not have a classicPin component`);
        const pinned = applyClassicPinMode(existing, mode);
        const nextComps = pinned.components.map((c) =>
          c.kind === 'classicPin' && mode !== 'adopt' ? { ...c, fields: { ...c.fields, ...(args.fields as Record<string, unknown> | undefined) } } : c,
        );
        const moved = args.t !== undefined ? { t: host.requireVec3(args.t, 't') } : {};
        const { visible } = pinned;
        host.projectStore.updateNode(
          nodeId,
          { ...pinned, components: nextComps, ...moved },
          `ClassicPin ${mode}: ${existing.name}`,
          { origin: 'agent' },
        );
        return { ok: true, nodeId, mode, visible };
      }
      case 'apply_remediation': {
        const target = host.getTarget(args.target as string | undefined);
        const code = typeof args.code === 'string' ? args.code : undefined;
        const nodeId = typeof args.nodeId === 'string' ? args.nodeId : undefined;
        const res = await host.compileActive(target);
        const diag = res.diagnostics.find((d) => {
          if (!d.remediation) return false;
          if (code && d.code !== code) return false;
          if (nodeId && d.nodeId !== nodeId) return false;
          return true;
        });
        if (!diag || !diag.remediation) {
          return { ok: false, applied: false, message: 'No matching remediation available.' };
        }
        const fixed = diag.remediation.apply(host.projectStore.activeDoc);
        host.projectStore.transact(diag.remediation.label, (draft) => {
          draft.nodes = fixed.nodes;
          draft.rootOrder = fixed.rootOrder;
          draft.children = fixed.children;
          draft.stage = fixed.stage;
          draft.assetMode = fixed.assetMode;
          draft.blockSnapshots = fixed.blockSnapshots;
        }, { origin: 'agent' });
        return { ok: true, applied: true, label: diag.remediation.label };
      }
      case 'link_nodes': {
        const nodeIds = [...new Set(Array.isArray(args.nodeIds) ? args.nodeIds.map(String) : [])];
        const existing = nodeIds.filter((id) => Object.hasOwn(host.projectStore.activeDoc.nodes, id));
        const linkGroupId = host.projectStore.linkNodes(nodeIds, { origin: 'agent' });
        if (!linkGroupId) throw new Error('link_nodes requires at least 2 distinct existing nodeIds');
        return { ok: true, linkGroupId, count: existing.length, missing: nodeIds.filter((id) => !existing.includes(id)) };
      }
      case 'duplicate_node': {
        const nodeId = String(args.nodeId ?? '');
        const copyId = host.projectStore.duplicateNode(nodeId, { origin: 'agent' });
        if (!copyId) throw new Error(`Node '${nodeId}' not found`);
        return { ok: true, copyId };
      }
      case 'paint_prim_face': {
        const nodeId = String(args.nodeId ?? '');
        const node = host.getNode(nodeId);
        const faceIndex = typeof args.faceIndex === 'number' ? args.faceIndex : 0;
        const textureArchive = typeof args.textureArchive === 'number' ? args.textureArchive : 74;
        const textureRecord = typeof args.textureRecord === 'number' ? args.textureRecord : 0;
        if (
          !Number.isFinite(faceIndex) || faceIndex < 0 ||
          !Number.isFinite(textureArchive) || textureArchive < 0 || textureArchive > 510 ||
          !Number.isFinite(textureRecord) || textureRecord < 0 || textureRecord > 255
        ) {
          throw new Error('paint_prim_face requires valid non-negative faceIndex and texture indices');
        }
        const fIdx = Math.round(faceIndex);
        const arch = Math.round(textureArchive);
        const rec = Math.round(textureRecord);
        const primComp = node.components.find((c) => c.kind === 'prim');
        if (!primComp || primComp.kind !== 'prim') throw new Error(`Node '${nodeId}' does not have a prim component`);
        const maxFaces = buildPrimMesh(primComp).faces.length;
        if (fIdx >= maxFaces) {
          throw new Error(`paint_prim_face faceIndex ${fIdx} out of range (valid: 0..${Math.max(0, maxFaces - 1)})`);
        }
        const nextComps = node.components.map((c) => {
          if (c.kind !== 'prim') return c;
          return {
            ...c,
            faceTextures: { ...(c.faceTextures ?? {}), [fIdx]: [arch, rec] as [number, number] },
          };
        });
        host.projectStore.updateNode(nodeId, { components: nextComps }, `Paint face #${fIdx} on ${node.name}`, { origin: 'agent' });
        return { ok: true, nodeId, faceIndex: fIdx, texture: [arch, rec] };
      }
      case 'pack_archive': {
        const project = host.projectStore.snapshot;
        const bytes = await packAstrolabeProjectV4(project, host.projectStore.blobs);
        const sha256 = await canonicalJsonSha256(project);
        return {
          format: 'astrolabe-archive/1',
          schema: project.schema,
          stages: project.stageOrder.length,
          bytes: bytes.byteLength,
          sha256,
          base64Preview: Buffer.from(bytes).toString('base64').slice(0, 64),
        };
      }
      case 'set_authoring_mode': {
        const mode = String(args.mode ?? '');
        if (mode !== 'dungeonOnly' && mode !== 'dungeonAndScenario') {
          throw new Error(`Invalid authoringMode '${mode}'; expected dungeonOnly or dungeonAndScenario`);
        }
        host.projectStore.setAuthoringMode(mode as AuthoringMode, { origin: 'agent' });
        return { ok: true, authoringMode: mode };
      }
      case 'batch_transact': {
        if (!Array.isArray(args.operations) || args.operations.length === 0) {
          throw new Error('batch_transact requires a non-empty operations array');
        }
        const label =
          typeof args.label === 'string' && args.label.trim()
            ? args.label.trim()
            : `Batch transaction (${args.operations.length} ops)`;
        const startRevision = host.projectStore.version;
        const staged = host.createStagedEngine();
        const results: unknown[] = [];
        for (let i = 0; i < args.operations.length; i++) {
          const entry = args.operations[i];
          if (!entry || typeof entry !== 'object') {
            return { ok: false, error: 'INVALID_BATCH_OP', failedIndex: i, message: 'Batch entry must be an object.' };
          }
          const opTool = String((entry as { tool?: unknown }).tool ?? '');
          if (!opTool || opTool === 'batch_transact') {
            return {
              ok: false,
              error: 'INVALID_BATCH_OP',
              failedIndex: i,
              tool: opTool,
              message: 'Nested or empty batch_transact operations are not allowed.',
            };
          }
          if (LIVE_ONLY_TOOLS.has(opTool)) {
            return {
              ok: false,
              error: 'INVALID_BATCH_OP',
              failedIndex: i,
              tool: opTool,
              message: `${opTool} needs the live studio and cannot run inside batch_transact; call it on its own.`,
            };
          }
          const opArgs = ((entry as { args?: unknown }).args && typeof (entry as { args?: unknown }).args === 'object'
            ? (entry as { args: Record<string, unknown> }).args
            : {}) as Record<string, unknown>;
          if (opArgs.expectedRevision !== undefined) {
            return {
              ok: false,
              error: 'INVALID_BATCH_OP',
              failedIndex: i,
              tool: opTool,
              message: 'expectedRevision is not allowed on batch operations; set it on batch_transact itself.',
            };
          }
          try {
            const bad = invalidToolArgs(opTool, (entry as { args?: unknown }).args ?? {});
            if (bad) throw new Error(bad);
            const res = await staged.callTool(opTool, opArgs);
            if (res && typeof res === 'object' && (res as { ok?: unknown }).ok === false) {
              return {
                ok: false,
                error: 'BATCH_ROLLBACK',
                failedIndex: i,
                tool: opTool,
                reason: res,
                revision: host.projectStore.version,
              };
            }
            results.push(res);
          } catch (err) {
            return {
              ok: false,
              error: 'BATCH_ROLLBACK',
              failedIndex: i,
              tool: opTool,
              message: err instanceof Error ? err.message : String(err),
              revision: host.projectStore.version,
            };
          }
        }
        if (host.projectStore.version !== startRevision) {
          return {
            ok: false,
            error: 'REVISION_CONFLICT',
            expectedRevision: startRevision,
            currentRevision: host.projectStore.version,
            documentId: host.projectStore.activeDoc.id,
          };
        }
        if (staged.projectStore.snapshot.id !== host.projectStore.snapshot.id) host.projectStore.blobs.clear();
        for (const hash of staged.projectStore.blobs.keys()) {
          const bytes = staged.projectStore.blobs.get(hash);
          if (bytes) host.projectStore.blobs.putSyncHash(hash, bytes);
        }
        if (staged.savedKits && host.savedKits) {
          for (const [kitId, kit] of staged.savedKits) host.savedKits.set(kitId, kit);
        }
        commitStagedBatch(host.projectStore, staged.projectStore, label);
        host.syncStagedUid?.(staged);
        return { ok: true, label, applied: results.length, revision: host.projectStore.version, results };
      }
      case 'set_document_metadata': {
        host.projectStore.transact(
          'Update document metadata',
          (draft) => {
            if (typeof args.title === 'string' && args.title.trim()) {
              const nextTitle = args.title.trim();
              draft.title = nextTitle;
              if (host.projectStore.snapshot.stageOrder.length === 1) draft.stage = { ...draft.stage, name: nextTitle };
            }
            if (typeof args.description === 'string') draft.description = args.description;
            if (typeof args.author === 'string' && args.author.trim()) draft.author = args.author.trim();
          },
          { origin: 'agent' },
        );
        const doc = host.projectStore.activeDoc;
        return { ok: true, title: doc.title, author: doc.author, description: doc.description, revision: host.projectStore.version };
      }
      case 'new_document': {
        const assetMode =
          args.assetMode === 'fallback' || args.assetMode === 'arena2'
            ? args.assetMode
            : host.blocksBsa
              ? 'arena2'
              : 'fallback';
        const authoringMode =
          args.authoringMode === 'dungeonOnly' ? 'dungeonOnly' : 'dungeonAndScenario';
        const blank = createBlankDungeonDocument({
          title: typeof args.title === 'string' ? args.title : undefined,
          author: typeof args.author === 'string' ? args.author : undefined,
          description: typeof args.description === 'string' ? args.description : undefined,
          assetMode,
          authoringMode,
        });
        host.projectStore.blobs.clear();
        host.projectStore.replaceProject(blank, 'New blank dungeon', { origin: 'agent', assetMode });
        return {
          ok: true,
          id: blank.id,
          title: blank.title,
          assetMode: blank.assetMode,
          authoringMode: blank.authoringMode,
          nodeCount: 0,
          revision: host.projectStore.version,
        };
      }
      case 'update_stage_metadata': {
        const metaPatch: Partial<StageLocation> = {};
        if (args.name !== undefined) metaPatch.name = requireNonEmptyString(args.name, 'name');
        if (args.regionIndex !== undefined) metaPatch.regionIndex = requireIntIn(args.regionIndex, 'regionIndex', 0, 61);
        if (args.locationType !== undefined) metaPatch.locationType = requireInt(args.locationType, 'locationType', 0);
        if (args.dungeonType !== undefined) metaPatch.dungeonType = requireInt(args.dungeonType, 'dungeonType', 0);
        if (args.worldClimate !== undefined) metaPatch.worldClimate = requireInt(args.worldClimate, 'worldClimate', 0);
        if (args.pixelX !== undefined) metaPatch.pixelX = Math.min(999, requireInt(args.pixelX, 'pixelX', 0));
        if (args.pixelY !== undefined) metaPatch.pixelY = Math.min(499, requireInt(args.pixelY, 'pixelY', 0));
        if (args.discovered !== undefined) {
          if (typeof args.discovered !== 'boolean') throw new Error('Invalid discovered: expected boolean');
          metaPatch.discovered = args.discovered;
        }
        if (args.entranceBlock !== undefined) {
          if (typeof args.entranceBlock !== 'string') throw new Error('Invalid entranceBlock: expected string');
          metaPatch.entranceBlock = args.entranceBlock.trim().toUpperCase();
        }
        if (args.idRange !== undefined) metaPatch.idRange = requireInt(args.idRange, 'idRange', 0);
        if (args.dungeonNumber !== undefined) metaPatch.dungeonNumber = requireInt(args.dungeonNumber, 'dungeonNumber', 0);

        const stageId = args.stageId !== undefined
          ? requireNonEmptyString(args.stageId, 'stageId')
          : host.projectStore.currentStageId;
        const targetStage = host.projectStore.snapshot.stages[stageId];
        if (!targetStage) {
          throw new Error(`Stage '${stageId}' not found`);
        }

        if (args.gridCell !== undefined && args.cellNodeId === undefined) {
          throw new Error('gridCell patch requires cellNodeId');
        }
        let cellNodeId: string | undefined;
        let nextGridCell: GridPlacementComponent | undefined;
        let nextCellComponents: DocNode['components'] | undefined;
        let cellNodeName = '';
        if (args.cellNodeId !== undefined) {
          cellNodeId = requireNonEmptyString(args.cellNodeId, 'cellNodeId');
          if (!isPlainObject(args.gridCell)) {
            throw new Error('gridCell must be a plain object');
          }
          const cellNode = targetStage.nodes[cellNodeId];
          if (!cellNode) {
            throw new Error(`Cell node '${cellNodeId}' not found in stage '${stageId}'`);
          }
          const existingCell = cellNode.components.find((c) => c.kind === 'gridCell') as GridPlacementComponent | undefined;
          if (!existingCell) {
            throw new Error(`Node '${cellNodeId}' does not have a gridCell component`);
          }
          const { isStartingBlock, waterLevel, castleBlock, blockName } = args.gridCell;
          nextGridCell = patchGridCell(existingCell, { isStartingBlock, waterLevel, castleBlock, blockName });
          cellNodeName = cellNode.name;
          nextCellComponents = cellNode.components.map((c) => (c.kind === 'gridCell' ? nextGridCell! : c));
        }

        const hasMeta = Object.keys(metaPatch).length > 0;
        if (hasMeta && cellNodeId && nextCellComponents) {
          const id = cellNodeId;
          const components = nextCellComponents;
          host.projectStore.transactStage('Update stage metadata', (draft) => {
            draft.metadata = { ...draft.metadata, ...metaPatch };
            if (metaPatch.name) draft.name = metaPatch.name;
            draft.nodes[id] = { ...draft.nodes[id]!, components };
          }, { origin: 'agent', stageId });
        } else if (hasMeta) {
          host.projectStore.updateStageMetadata(metaPatch, { origin: 'agent', stageId });
        } else if (cellNodeId && nextCellComponents) {
          host.projectStore.updateNode(
            cellNodeId,
            { components: nextCellComponents },
            `Update gridCell on ${cellNodeName}`,
            { origin: 'agent', stageId },
          );
        }

        const updatedStage = host.projectStore.snapshot.stages[stageId]!;
        return {
          ok: true,
          stageId,
          metadata: updatedStage.metadata,
          ...(nextGridCell ? { cellNodeId, gridCell: nextGridCell } : {}),
          revision: host.projectStore.version,
        };
      }
      case 'copy_nodes_to_stage': {
        const nodeIds = requireNodeIds(args.nodeIds, 'nodeIds');
        const sourceStageId = args.sourceStageId !== undefined
          ? requireNonEmptyString(args.sourceStageId, 'sourceStageId')
          : host.projectStore.currentStageId;
        const targetStageId = args.targetStageId !== undefined
          ? requireNonEmptyString(args.targetStageId, 'targetStageId')
          : host.projectStore.currentStageId;
        const sourceStage = host.projectStore.snapshot.stages[sourceStageId];
        if (!sourceStage) throw new Error(`Source stage '${sourceStageId}' not found`);
        const targetStage = host.projectStore.snapshot.stages[targetStageId];
        if (!targetStage) throw new Error(`Target stage '${targetStageId}' not found`);

        let parentId: string | null = null;
        if (args.parentId !== undefined && args.parentId !== null) {
          const pId = requireNonEmptyString(args.parentId, 'parentId');
          if (!Object.hasOwn(targetStage.nodes, pId)) {
            throw new Error(`Parent node '${pId}' not found in target stage '${targetStageId}'`);
          }
          parentId = pId;
        }
        const offset = args.offset !== undefined ? host.requireVec3(args.offset, 'offset') : undefined;
        for (const id of nodeIds) {
          if (!Object.hasOwn(sourceStage.nodes, id)) {
            throw new Error(`Source node '${id}' not found in stage '${sourceStageId}'`);
          }
        }

        const sourceDoc = viewStage(host.projectStore.snapshot, sourceStageId, host.projectStore.assetMode);
        const payload = serializeClipboardSubtrees(sourceDoc, nodeIds, sourceStageId);
        const pastedRootIds = cloneClipboardIntoStage(host.projectStore, payload, {
          targetStageId,
          parentId,
          offset,
          origin: 'agent',
        });
        return {
          ok: true,
          pastedRootIds,
          targetStageId,
          sourceStageId,
          revision: host.projectStore.version,
        };
      }
      case 'batch_update_nodes': {
        const nodeIds = requireNodeIds(args.nodeIds, 'nodeIds');
        const deltaPosition = args.deltaPosition !== undefined ? host.requireVec3(args.deltaPosition, 'deltaPosition') : undefined;
        const scale = args.scale !== undefined ? host.requireVec3(args.scale, 'scale', true) : undefined;
        let visible: boolean | undefined;
        if (args.visible !== undefined) {
          if (typeof args.visible !== 'boolean') throw new Error('Invalid visible: expected boolean');
          visible = args.visible;
        }
        let locked: boolean | undefined;
        if (args.locked !== undefined) {
          if (typeof args.locked !== 'boolean') throw new Error('Invalid locked: expected boolean');
          locked = args.locked;
        }
        let textureArchive: number | undefined;
        if (args.textureArchive !== undefined) {
          textureArchive = requireInt(args.textureArchive, 'textureArchive', 0);
          if (textureArchive > 510) throw new Error('Invalid textureArchive: expected integer in [0, 510]');
        }
        let textureRecord: number | undefined;
        if (args.textureRecord !== undefined) {
          textureRecord = requireInt(args.textureRecord, 'textureRecord', 0);
          if (textureRecord > 255) throw new Error('Invalid textureRecord: expected integer in [0, 255]');
        }
        let lightRadius: number | undefined;
        if (args.lightRadius !== undefined) {
          lightRadius = Math.max(1, Math.min(36, requireFinite(args.lightRadius, 'lightRadius', 0, true)));
        }
        let lightColor: string | undefined;
        if (args.lightColor !== undefined) {
          if (typeof args.lightColor !== 'string' || !HEX_COLOR_RE.test(args.lightColor.trim())) {
            throw new Error(`Invalid lightColor '${String(args.lightColor)}'; expected hex string like #ffa84c`);
          }
          lightColor = args.lightColor.trim();
        }
        let encounterBehavior: NonNullable<EncounterComponent['behavior']> | undefined;
        if (args.encounterBehavior !== undefined) {
          encounterBehavior = requireEnum<NonNullable<EncounterComponent['behavior']>>(
            args.encounterBehavior,
            ENCOUNTER_BEHAVIORS,
            'encounterBehavior',
          );
        }
        let encounterLevelTier: number | undefined;
        if (args.encounterLevelTier !== undefined) {
          encounterLevelTier = requireInt(args.encounterLevelTier, 'encounterLevelTier', 1);
        }
        let soundRadius: number | undefined;
        if (args.soundRadius !== undefined) {
          soundRadius = Math.max(1, Math.min(120, requireFinite(args.soundRadius, 'soundRadius', 0, true)));
        }
        let soundVolume: number | undefined;
        if (args.soundVolume !== undefined) {
          soundVolume = Math.max(0, Math.min(1, requireFinite(args.soundVolume, 'soundVolume')));
        }

        const updatedCount = host.projectStore.batchUpdateNodes(
          nodeIds,
          (node) => {
            let changed = false;
            const next: DocNode = { ...node };
            if (deltaPosition && (deltaPosition[0] !== 0 || deltaPosition[1] !== 0 || deltaPosition[2] !== 0)) {
              next.t = [
                node.t[0] + deltaPosition[0],
                node.t[1] + deltaPosition[1],
                node.t[2] + deltaPosition[2],
              ] as Vec3;
              changed = true;
            }
            if (scale) {
              if (node.s[0] !== scale[0] || node.s[1] !== scale[1] || node.s[2] !== scale[2]) {
                next.s = [...scale] as Vec3;
                changed = true;
              }
            }
            if (visible !== undefined && node.visible !== visible) {
              next.visible = visible;
              changed = true;
            }
            if (locked !== undefined && node.locked !== locked) {
              next.locked = locked;
              changed = true;
            }
            const hasCompPatch =
              textureArchive !== undefined ||
              textureRecord !== undefined ||
              lightRadius !== undefined ||
              lightColor !== undefined ||
              encounterBehavior !== undefined ||
              encounterLevelTier !== undefined ||
              soundRadius !== undefined ||
              soundVolume !== undefined;
            if (hasCompPatch) {
              let compsChanged = false;
              const nextComps = node.components.map((comp) => {
                if (comp.kind === 'prim' || comp.kind === 'mesh' || comp.kind === 'flat') {
                  const nextArch = textureArchive !== undefined ? textureArchive : comp.textureArchive;
                  const nextRec = textureRecord !== undefined ? textureRecord : comp.textureRecord;
                  if (nextArch !== comp.textureArchive || nextRec !== comp.textureRecord) {
                    compsChanged = true;
                    return { ...comp, textureArchive: nextArch, textureRecord: nextRec };
                  }
                  return comp;
                }
                if (comp.kind === 'light') {
                  const nextRad = lightRadius !== undefined ? lightRadius : comp.radius;
                  const nextCol = lightColor !== undefined ? lightColor : comp.color;
                  if (nextRad !== comp.radius || nextCol !== comp.color) {
                    compsChanged = true;
                    return { ...comp, radius: nextRad, color: nextCol };
                  }
                  return comp;
                }
                if (comp.kind === 'encounter') {
                  const nextBeh = encounterBehavior !== undefined ? encounterBehavior : comp.behavior;
                  const nextTier = encounterLevelTier !== undefined ? encounterLevelTier : comp.levelTier;
                  if (nextBeh !== comp.behavior || nextTier !== comp.levelTier) {
                    compsChanged = true;
                    return { ...comp, behavior: nextBeh, levelTier: nextTier };
                  }
                  return comp;
                }
                if (comp.kind === 'ambientSound') {
                  const nextRad = soundRadius !== undefined ? soundRadius : comp.radius;
                  const nextVol = soundVolume !== undefined ? soundVolume : comp.volume;
                  if (nextRad !== comp.radius || nextVol !== comp.volume) {
                    compsChanged = true;
                    return { ...comp, radius: nextRad, volume: nextVol };
                  }
                  return comp;
                }
                return comp;
              });
              if (compsChanged) {
                next.components = nextComps;
                changed = true;
              }
            }
            return changed ? next : node;
          },
          `Batch update ${nodeIds.length} nodes`,
          { origin: 'agent' },
        );
        return { ok: true, updatedCount, revision: host.projectStore.version };
      }
    default:
      throw new Error(`Unknown node edit tool '${name}'`);
  }
}
