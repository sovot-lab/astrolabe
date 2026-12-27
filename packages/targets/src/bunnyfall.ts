import { assertNever, sanitizeDocument, triggerFootprintAreaM2, type DocNode } from '@astrolabe/core';
import { bunnyfallModelJson } from './classic/modelExport.ts';
import { locationFileName, locationJson } from './classic/locationExport.ts';
import { makeBlockPatch } from './classic/worldDataPatch.ts';
import { rdbBlockToJson } from './classic/dfuJson.ts';
import { BUNNYFALL_CUSTOM_MODEL_BASE_ID, BUNNYFALL_IDS_PER_RANGE } from './classic/classicTypes.ts';
import {
  buildCellEditStates,
  ClassicLowering,
  modelObject,
  type CellEditState,
} from './classicLowering.ts';
import { emptyRdbBlock } from './project/emptyRdbBlock.ts';
import {
  buildLiveHandoffManifest,
  CLASSIC_DISCRETE_TRIGGER_M2,
  clampRdbDuration,
  clampRdbMagnitude,
  EXIT_DOOR_MODEL_ID,
  flattenDocumentInputs,
  hasCustomEncounter,
  jsonFile,
  makeDiag,
  primToCustomMeshData,
  quantizeTriggerFix,
  snapshotToRdbBlockData,
  stageToProjectDungeon,
  summarizeLedger,
  toCustomMeshData,
} from './sharedPasses.ts';
import { StageLinkSidecar } from './stageLinks.ts';
import type {
  CompiledOutputFile,
  CompileInput,
  CompileOptions,
  ConservationLedgerEntry,
  DiagnosticItem,
  TargetProfile,
} from './types.ts';
import { addOrphanCell, boundDungeonNumber, collectCustomCells, compileProjectStages, ExteriorMeshRmbGrid, RmbBlockExport, freeCustomName, gatedSummary, gateEmittedBlocks, isProjectCompile, noteDroppedQrc, noteHiddenObjects, noteLostLoot, itemRuleExportFields, itemRuleLedgerNote, scaleMeshPoints, resolvePrimaryCustomBlock, settleFallbackBlock, settleOrphans } from './project/index.ts';
import { compileView, isProjectInput } from './compileInput.ts';
import { exportTag } from './project/exportIdentity.ts';
import { foeOffsets } from './project/foeMarkers.ts';
import { applyCellFlags } from './project/cellFlags.ts';

function isInteractiveDoorNode(node: DocNode): boolean {
  if (!node.components.some((c) => c.kind === 'actionLink')) return false;
  return (
    typeof node.meta?.keyId === 'string' ||
    node.meta?.door === true ||
    node.components.some((c) => c.kind === 'actionLink' && (c.actionFlag === 0x01 || c.actionFlag === 0x08))
  );
}

export const bunnyfallTarget: TargetProfile = {
  id: 'bunnyfall',
  label: 'Bunnyfall (Main)',
  shortLabel: 'Bunnyfall',
  summary: 'WorldData/*.json, WorldDataPatches/dfe-worlddata-patch/1, and Models/7xxxxxx.json targeting Bunnyfall main.',
  capabilityMatrix: {
    gridCell: 'native',
    classicPin: 'native',
    archRef: 'native',
    mesh: 'adapted',
    prim: 'adapted',
    light: 'native',
    flat: 'native',
    trigger: 'adapted',
    spawn: 'native',
    exit: 'native',
    doorSocket: 'adapted',
    actionLink: 'native',
    encounter: 'native',
    loot: 'native',
    scenarioBeat: 'adapted',
    waypointPath: 'adapted',
    scriptRule: 'adapted',
    ambientSound: 'adapted',
  },
  async compile(input: CompileInput, options?: CompileOptions) {
    if (isProjectCompile(input, options)) return compileProjectStages('bunnyfall', input, options, (i, o) => bunnyfallTarget.compile(i, o));
    const doc = sanitizeDocument(compileView(input, options));
    const versionGate = options?.versionGate ?? 'main';
    const inputs = flattenDocumentInputs(doc);
    const ledger: ConservationLedgerEntry[] = [];
    const diagnostics: DiagnosticItem[] = [];
    const files: CompiledOutputFile[] = [];

    if (versionGate === 'main') {
      diagnostics.push(
        makeDiag(
          'info',
          { id: '__gate__', parentId: null, name: doc.title, kind: 'stage', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], components: [] },
          -1,
          'adapted',
          'BF_MAIN_GATE',
          'Bunnyfall main profile active: .bfdungeon, .bfscenario, and dungeon-live streams remain gated behind fix/* branches.',
        ),
      );
    }

    noteDroppedQrc(doc, 'BF_QRC_NOT_EXPORTED', 'Bunnyfall has no QRC quest output; the DFU target writes it in Dungeon and Scenario mode.', diagnostics);

    const tag = exportTag(doc, options?.stageId ?? (isProjectInput(input) ? input : options?.project)?.entryStageId ?? 'stage-main');
    const { cells, overrides, pins } = buildCellEditStates(doc, inputs, diagnostics, options?.blocksBsa, true, tag);
    const { customCells, customOverrides } = collectCustomCells(inputs, overrides, emptyRdbBlock, freeCustomName(inputs), (b) => `WorldData/${b}.json`);
    const customBlock = resolvePrimaryCustomBlock(customCells, 'NBF00001.RDB', emptyRdbBlock);
    const customBlockPath = 'WorldData/NBF00001.RDB.json';
    const projectDungeon = stageToProjectDungeon(doc, customOverrides);
    boundDungeonNumber(projectDungeon, diagnostics);
    addOrphanCell(cells, customCells.size);
    const idRange = options?.idRange ?? doc.stage.idRange ?? 0;
    const referenced = new Set(projectDungeon.cells.map((c) => c.blockName));
    const locFilePath = `WorldData/${locationFileName(projectDungeon, idRange)}`;
    const cellOutPath = (cell: CellEditState): string =>
      !cell.forkedBlockName ? locFilePath : cell.fromJson ? `WorldData/${cell.forkedBlockName}.json` : `WorldDataPatches/${cell.forkedBlockName}.patch.json`;

    const modelIdBase = BUNNYFALL_CUSTOM_MODEL_BASE_ID + idRange * BUNNYFALL_IDS_PER_RANGE;
    const actionModelId = modelIdBase + 98;
    const triggerModelId = modelIdBase + 99;
    let nextModelId = modelIdBase + 1;
    const scenarioEncounters: Array<Record<string, unknown>> = [];
    const scenarioLoot: Array<Record<string, unknown>> = [];
    const scenarioBeats: Array<Record<string, unknown>> = [];
    const customMonsters: Array<Record<string, unknown>> = [];
    const waypointPaths: Array<Record<string, unknown>> = [];
    const scriptRules: Array<Record<string, unknown>> = [];
    const ambientSounds: Array<Record<string, unknown>> = [];
    const npcExtras: Array<Record<string, unknown>> = [];
    const triggerExtras: Array<Record<string, unknown>> = [];
    const portalExtras: Array<Record<string, unknown>> = [];
    const doorExtras: Array<Record<string, unknown>> = [];
    const exteriorLights: Array<Record<string, unknown>> = [];
    const spawnMap: Record<string, [number, number, number]> = {};
    const passThroughModelIds: number[] = [];
    let startingSpawn: [number, number, number] | null = null;
    const rmbRefs: Array<{ blockName: string; gridX: number; gridZ: number }> = [];
    const srcProject = isProjectInput(input) ? input : options?.project;
    const srcStageId = options?.stageId ?? srcProject?.entryStageId;
    const srcStage = srcProject && srcStageId ? srcProject.stages[srcStageId] : undefined;
    const hasGridCells = inputs.some((i) => i.component?.kind === 'gridCell');
    const isCustomExterior = (srcStage?.kind === 'outdoor_parcel' || srcStage?.kind === 'interior_shell')
      && !hasGridCells
      && !inputs.some((i) => i.component?.kind === 'rmbBlockRef')
      && inputs.some((i) => i.component?.kind === 'mesh' || i.component?.kind === 'prim' || i.component?.kind === 'archRef');
    const rmbPrefix = /^[A-Z0-9]{4}/i.test(doc.stage.entranceBlock ?? '')
      ? doc.stage.entranceBlock.slice(0, 4).toUpperCase()
      : doc.stage.name.slice(0, 4);
    const exteriorRmb = isCustomExterior
      ? new ExteriorMeshRmbGrid(rmbPrefix, srcStage?.environment.ground, options?.getBlob)
      : null;
    const stageRoads = srcStage?.environment.roads ?? [];
    const stageLiquids = srcStage?.environment.liquids ?? [];
    const stageAmbientZones = srcStage?.environment.atmosphere.ambientZones ?? [];
    const stageLinks = new StageLinkSidecar('Astrolabe/stage-links.json', 'Bunnyfall', 'BUNNYFALL', false);
    const rmbBlocks = new RmbBlockExport({ doc, project: srcProject, stageId: srcStageId, options, code: 'BUNNYFALL', dir: 'WorldData/', ledger, diagnostics });
    const dungeonOnly = doc.authoringMode === 'dungeonOnly';

    const lowering = new ClassicLowering({ doc, cells, customCells, pins, customBlock, customBlockPath, cellOutPath, scalePath: 'Astrolabe/dungeon-runtime.json', scaleVerb: 'exported to', ledger, diagnostics });
    const { scaleOverrides } = lowering;

    const pushDoorExtra = (node: DocNode, modelId: number): void => {
      doorExtras.push({
        nodeId: node.id,
        name: node.name,
        modelId,
        position: node.t,
        keyId: typeof node.meta?.keyId === 'string' ? node.meta.keyId : null,
        ...(node.meta?.switchOnly ? { switchOnly: true } : {}),
      });
    };

    const pushNpcExtra = (node: (typeof inputs)[number]['node'], component: (typeof inputs)[number]['component']): boolean => {
      if (component?.kind !== 'flat') return false;
      const np = component.npcProfile;
      const hasNpcExtras = Boolean(
        np && (
          np.conditionalLines?.length ||
          np.dialogueNodes?.length ||
          np.shopProfile ||
          np.routeNodeId ||
          np.heightM !== undefined ||
          np.yawDeg !== undefined
        ),
      );
      if (hasNpcExtras && np) {
        npcExtras.push({
          nodeId: node.id,
          name: np.name,
          lines: np.lines,
          dialogueNodes: np.dialogueNodes ?? [],
          conditionalLines: np.conditionalLines ?? [],
          routeNodeId: np.routeNodeId ?? null,
          heightM: np.heightM ?? null,
          yawDeg: np.yawDeg ?? null,
          position: node.t,
          ...(np.shopProfile ? { shopProfile: np.shopProfile } : {}),
        });
      }
      return hasNpcExtras;
    };

    for (const { node, componentIndex, component } of inputs) {
      if (component?.kind === 'rmbBlockRef') {
        rmbRefs.push({ blockName: component.blockName, gridX: component.gridX, gridZ: component.gridZ });
      }
      if (rmbBlocks.lower(node, componentIndex, component)) {
        pushNpcExtra(node, component);
        continue;
      }
      if (!component) {
        ledger.push({
          nodeId: node.id, nodeName: node.name, componentIndex, componentKind: 'node-empty',
          disposition: 'adapted',
          reason: 'Editor grouping is not written to any Bunnyfall file.',
          outputPaths: [],
        });
        continue;
      }

      const adoptedPin = node.components.find((c) => c.kind === 'classicPin' && c.rootIndex >= 0);
      if (
        adoptedPin?.kind === 'classicPin' &&
        pins.covers(node, component.kind) &&
        !(component.kind === 'flat' && pins.hasNpcEdit(node))
      ) {
        lowering.adoptedPin({ node, componentIndex, component }, adoptedPin.blockName, `Classic ${adoptedPin.blockName} object + scale override exported to Astrolabe/dungeon-runtime.json.`);
        continue;
      }

      switch (component.kind) {
      case 'gridCell': {
        const effectiveName = customOverrides.get(node.id) ?? component.blockName;
        ledger.push({
          nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
          disposition: 'native',
          reason: `Grid cell (${component.x}, ${component.z}) emitted as '${effectiveName}' in Dungeon.Blocks.`,
          outputPaths: [locFilePath],
        });
        break;
      }
      case 'classicPin':
        lowering.classicPin({ node, componentIndex, component }, {
          code: 'BUNNYFALL_MISSING_BLOCK_SNAPSHOT',
          missing: `${component.blockName} has no block snapshot in this project, so its classic override is not exported. Reload the block from ARENA2 to restore it.`,
          native: () => `ClassicPin ${component.mode} recorded against ${component.blockName}.`,
          skipped: `ClassicPin skipped because no block snapshot is loaded for ${component.blockName}.`,
        });
        break;
      case 'prim':
      case 'mesh': {
        while (nextModelId === actionModelId || nextModelId === triggerModelId) nextModelId++;
        const id = nextModelId++;
        const { mesh: meshData, skewed } = component.kind === 'prim' ? primToCustomMeshData(component) : toCustomMeshData(component.points, component.faces);
        if (skewed) {
          diagnostics.push(makeDiag('warn', node, componentIndex, 'adapted', 'BF_FACE_UV_SKEW', `'${node.name}' has a face with uneven texture scale and a rotation that is not a quarter turn; the exported texture is not sheared to match.`));
        }
        const modelPath = `Models/${id}.json`;
        files.push(jsonFile(modelPath, bunnyfallModelJson(scaleMeshPoints(meshData, node.s), id, node.name)));
        if (node.meta?.passThrough) passThroughModelIds.push(id);
        if (isInteractiveDoorNode(node)) pushDoorExtra(node, id);
        if (exteriorRmb) {
          const rmbPath = exteriorRmb.addModel(id, node.t, node.r);
          ledger.push({
            nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
            disposition: 'adapted', reason: `Baked exterior geometry to bunnyfall-dungeon-model/1 (#${id}) placed in ${rmbPath}.`,
            outputPaths: [modelPath, rmbPath],
          });
          break;
        }
        const tgt = lowering.resolve(node);
        const slot = lowering.claimSlot({ node, componentIndex, component }, tgt, id, 'CUS', `'${node.name}' (#${id})`, [modelPath]);
        if (slot < 0) continue;
        lowering.append(tgt, node, modelObject(node, tgt.localT, slot, { nextObjectOffset: 0 }));
        lowering.row({ node, componentIndex, component }, 'adapted', `Baked geometry to bunnyfall-dungeon-model/1 (#${id}) placed in ${tgt.outPath}.`, [modelPath, tgt.outPath]);
        break;
      }
      case 'archRef':
        if (exteriorRmb) {
          const rmbPath = exteriorRmb.addModel(component.modelId, node.t, node.r);
          const isDoor = isInteractiveDoorNode(node);
          if (isDoor) pushDoorExtra(node, component.modelId);
          ledger.push({
            nodeId: node.id,
            nodeName: node.name,
            componentIndex,
            componentKind: component.kind,
            disposition: 'native',
            runtimeRequired: isDoor || undefined,
            reason: `Placed native ARCH3D #${component.modelId} in ${rmbPath}${isDoor ? ' + Astrolabe/dungeon-runtime.json door metadata' : ''}.`,
            outputPaths: isDoor ? [rmbPath, 'Astrolabe/dungeon-runtime.json'] : [rmbPath],
          });
          break;
        }
        lowering.archRef({ node, componentIndex, component }, 0, {
          scaledReason: (outPath) => `Placed ARCH3D #${component.modelId} in ${outPath} + scale override in Astrolabe/dungeon-runtime.json.`,
          nativeReason: (outPath) => `Placed native ARCH3D #${component.modelId} reference in ${outPath}.`,
        });
        break;
      case 'light':
        if (exteriorRmb) {
          exteriorLights.push({
            nodeId: node.id,
            name: node.name,
            position: node.t,
            radius: component.radius,
            color: component.color ?? '#ffaa55',
          });
          ledger.push({
            nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
            disposition: 'adapted', runtimeRequired: true,
            reason: `Exterior light radius ${component.radius} m exported to Astrolabe/dungeon-runtime.json.`,
            outputPaths: ['Astrolabe/dungeon-runtime.json'],
          });
          break;
        }
        lowering.light({ node, componentIndex, component }, (radius, outPath) => `Light radius ${component.radius} m emitted as native LightResource (${radius} classic units) in ${outPath}.`);
        break;
      case 'flat': {
        const profile = component.npcProfile;
        if (exteriorRmb) {
          const rmbPath = exteriorRmb.addFlat(node, component);
          const hasNpcExtras = pushNpcExtra(node, component);
          ledger.push({
            nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
            disposition: hasNpcExtras ? 'adapted' : 'native',
            runtimeRequired: hasNpcExtras || undefined,
            reason: profile ? `Exterior NPC flat ('${profile.name}') placed in ${rmbPath}${hasNpcExtras ? ' + Astrolabe/dungeon-runtime.json extras' : ''}.` : `Exterior flat ${component.textureArchive}.${component.textureRecord} placed in ${rmbPath}.`,
            outputPaths: hasNpcExtras ? [rmbPath, 'Astrolabe/dungeon-runtime.json'] : [rmbPath],
          });
          break;
        }
        const tgt = lowering.flat({ node, componentIndex, component }, profile ? { Name: profile.name, Lines: profile.lines, ...(profile.dialogueNodes?.length ? { DialogueNodes: profile.dialogueNodes } : {}) } : undefined);
        const hasNpcExtras = pushNpcExtra(node, component);
        ledger.push({
          nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
          disposition: hasNpcExtras ? 'adapted' : 'native',
          runtimeRequired: hasNpcExtras || undefined,
          reason: profile ? `NPC billboard + BunnyfallPerson ('${profile.name}') emitted${hasNpcExtras ? ' + Astrolabe/dungeon-runtime.json extras' : ''}.` : `Billboard flat ${component.textureArchive}.${component.textureRecord} emitted.`,
          outputPaths: hasNpcExtras ? [tgt.outPath, 'Astrolabe/dungeon-runtime.json'] : [tgt.outPath],
        });
        break;
      }
      case 'spawn':
        if (component.tag) spawnMap[component.tag] = [node.t[0], node.t[1], node.t[2]];
        if (component.isStarting) startingSpawn = [node.t[0], node.t[1], node.t[2]];
        if (exteriorRmb) {
          ledger.push({
            nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
            disposition: 'adapted', runtimeRequired: true,
            reason: 'Exterior spawn marker exported to Astrolabe/dungeon-runtime.json.',
            outputPaths: ['Astrolabe/dungeon-runtime.json'],
          });
          break;
        }
        lowering.spawn({ node, componentIndex, component }, () => 'Spawn marker emitted as 199.10 START_MARKER.');
        break;
      case 'exit':
        if (exteriorRmb) {
          ledger.push({
            nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
            disposition: 'adapted', runtimeRequired: true,
            reason: 'Exterior exit marker noted in Astrolabe/dungeon-runtime.json.',
            outputPaths: ['Astrolabe/dungeon-runtime.json'],
          });
          break;
        }
        lowering.exit({ node, componentIndex, component }, () => `Exit door emitted as classic ARCH3D #${EXIT_DOOR_MODEL_ID} (EXT).`);
        break;
      case 'trigger': {
        const hasTrigMeta = Boolean(component.action.kind || component.action.targetNodeId || component.action.message);
        if (hasTrigMeta) {
          triggerExtras.push({
            nodeId: node.id,
            name: node.name,
            position: node.t,
            shape: component.shape,
            halfExtents: component.halfExtents,
            radius: component.radius,
            action: component.action,
          });
        }
        if (exteriorRmb) {
          ledger.push({
            nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
            disposition: 'adapted', runtimeRequired: true,
            reason: 'Exterior trigger exported to Astrolabe/dungeon-runtime.json.',
            outputPaths: ['Astrolabe/dungeon-runtime.json'],
          });
          break;
        }
        const areaFromM2 = Number(triggerFootprintAreaM2(component).toFixed(2));
        const areaToM2 = CLASSIC_DISCRETE_TRIGGER_M2;
        const tgt = lowering.resolve(node);
        const slot = lowering.claimSlot({ node, componentIndex, component }, tgt, triggerModelId, 'TRG', `trigger '${node.name}'`);
        if (slot < 0) continue;
        const [ux, uy, uz] = tgt.localT;
        lowering.append(tgt, node, {
          x: ux, y: uy, z: uz, type: 'Model',
          model: {
            xRotation: 0, yRotation: 0, zRotation: 0, modelIndex: slot, triggerFlagStartingLock: component.action.flags ?? 1, soundIndex: 0, actionOffset: 1,
            action: { position: 1, axis: component.action.axis ?? 1, duration: clampRdbDuration(component.action.duration ?? 10), magnitude: clampRdbMagnitude(component.action.magnitude ?? 40), nextObjectOffset: -1, flags: component.action.flags ?? 1, previousObjectOffset: -1, nextObjectIndex: -1 },
          },
        });
        if (Math.abs(areaFromM2 - areaToM2) > 0.05) {
          diagnostics.push(makeDiag('warn', node, componentIndex, 'adapted', 'TRIGGER_FOOTPRINT_QUANTIZED', `Continuous trigger volume (${areaFromM2.toFixed(2)} m2) quantizes to ${areaToM2.toFixed(2)} m2 on classic block grid.`, quantizeTriggerFix(node.id, componentIndex)));
        }
        ledger.push({
          nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
          disposition: 'adapted', runtimeRequired: hasTrigMeta || undefined,
          reason: `Trigger adapted to RDB ActionResource (${areaToM2.toFixed(2)} -> ${areaFromM2.toFixed(2)} m2 footprint delta)${hasTrigMeta ? ' + Astrolabe/dungeon-runtime.json' : ''}.`,
          outputPaths: hasTrigMeta ? [tgt.outPath, 'Astrolabe/dungeon-runtime.json'] : [tgt.outPath], areaFromM2, areaToM2,
        });
        break;
      }
      case 'doorSocket': {
        ledger.push({
          nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
          disposition: 'adapted', reason: `Doorway socket ${component.edge}#${component.slot} verified for block boundary adjacency.`, outputPaths: [locFilePath],
        });
        break;
      }
      case 'actionLink': {
        if (exteriorRmb) {
          ledger.push({
            nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
            disposition: 'adapted', runtimeRequired: true,
            reason: `Exterior door action (${component.label ?? node.name}) exported to Astrolabe/dungeon-runtime.json.`,
            outputPaths: ['Astrolabe/dungeon-runtime.json'],
          });
          break;
        }
        const item = { node, componentIndex, component };
        lowering.actionLink(
          item,
          (tgt) => {
            const slot = lowering.claimSlot(item, tgt, actionModelId, 'ACT', `actionLink '${node.name}'`);
            return slot < 0 ? null : modelObject(node, tgt.localT, slot, { nextObjectOffset: -1, soundIndex: component.soundIndex ?? 0 });
          },
          () => `Action chain (flag 0x${component.actionFlag.toString(16)}) -> ${component.targetNodeId ?? 'self'} lowered to ActionResource.`,
        );
        break;
      }
      case 'encounter': {
        const encEntry = {
          nodeId: node.id, enemyId: component.enemyId, enemyName: component.displayName ?? component.enemyName,
          count: component.count, levelTier: component.levelTier, respawn: Boolean(component.respawn),
          hp: component.hp ?? null, damageMin: component.damageMin ?? null, damageMax: component.damageMax ?? null,
          speed: component.speed ?? null, behavior: component.behavior ?? 'guard',
          aggroRadius: component.aggroRadius ?? null, dropsGold: component.dropsGold ?? null,
          dropsKeyId: component.dropsKeyId ?? null, patrolPathId: component.patrolPathId ?? null,
          customTags: component.customTags ?? [], position: node.t,
        };
        scenarioEncounters.push(encEntry);
        const hasCustom = hasCustomEncounter(component);
        if (exteriorRmb) {
          customMonsters.push(encEntry);
          ledger.push({
            nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
            disposition: 'adapted', runtimeRequired: true,
            reason: `Exterior encounter '${component.displayName ?? component.enemyName}' (#${component.enemyId}) exported to Astrolabe/dungeon-runtime.json and WorldData/scenario.json.`,
            outputPaths: dungeonOnly ? ['Astrolabe/dungeon-runtime.json'] : ['Astrolabe/dungeon-runtime.json', 'WorldData/scenario.json'],
          });
          break;
        }
        const offsets = foeOffsets(node, componentIndex, component.count, diagnostics);
        const tgt = lowering.encounter({ node, componentIndex, component }, offsets);
        if (hasCustom) customMonsters.push(encEntry);
        const paths = dungeonOnly ? (hasCustom ? [tgt.outPath, 'Astrolabe/dungeon-runtime.json'] : [tgt.outPath]) : [tgt.outPath, 'WorldData/scenario.json'];
        ledger.push({
          nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
          disposition: hasCustom || dungeonOnly ? 'adapted' : 'native',
          runtimeRequired: hasCustom || undefined,
          reason: `Encounter '${component.displayName ?? component.enemyName}' (#${component.enemyId}) emitted as ${offsets.length} 199.16 flat(s)${hasCustom ? ' with custom runtime stats' : ''}.${dungeonOnly && !hasCustom ? ` Not exported in Dungeon Only mode: level tier ${component.levelTier}.` : ''}`,
          outputPaths: paths,
        });
        break;
      }
      case 'loot': {
        scenarioLoot.push({
          nodeId: node.id, containerName: component.containerName, lootTable: component.lootTable,
          lockLevel: component.lockLevel ?? 0, keyId: component.keyId ?? null, grantsKeyId: component.grantsKeyId ?? null,
          ...(component.grantsItem ? { grantsItem: component.grantsItem } : {}),
          ...(typeof component.grantsGold === 'number' && component.grantsGold > 0 ? { grantsGold: component.grantsGold } : {}),
          position: node.t,
        });
        if (exteriorRmb) {
          ledger.push({
            nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
            disposition: 'adapted', runtimeRequired: true,
            reason: `Exterior loot '${component.containerName}' exported to WorldData/scenario.json.`,
            outputPaths: dungeonOnly ? [] : ['WorldData/scenario.json'],
          });
          break;
        }
        const isFixed = component.lootTable === 'key' || component.lootTable === 'artifact';
        const arch = isFixed ? 216 : 199;
        const rec = isFixed ? 0 : 19;
        const tgt = lowering.loot({ node, componentIndex, component }, arch, rec);
        const lost = noteLostLoot(node, componentIndex, component, { table: dungeonOnly, keys: dungeonOnly }, diagnostics);
        ledger.push({
          nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
          disposition: lost ? 'adapted' : 'native',
          runtimeRequired: !dungeonOnly ? true : undefined,
          reason: `Loot '${component.containerName}' (${component.lootTable}) emitted as ${arch}.${rec} treasure flat${dungeonOnly ? '' : ' and WorldData/scenario.json'}.${lost}`,
          outputPaths: !dungeonOnly ? [tgt.outPath, 'WorldData/scenario.json'] : [tgt.outPath],
        });
        break;
      }
      case 'scenarioBeat': {
        if (dungeonOnly) {
          ledger.push({
            nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
            disposition: 'adapted', reason: `Scenario beat #${component.order} ('${component.title}') skipped in Dungeon Only mode.`, outputPaths: [],
          });
        } else {
          scenarioBeats.push({
            nodeId: node.id, beatKind: component.beatKind, order: component.order, title: component.title, text: component.text,
            requiredKeyId: component.requiredKeyId ?? null, targetNodeId: component.targetNodeId ?? null,
            ...(component.questId ? { questId: component.questId } : {}),
            ...(component.questTitle ? { questTitle: component.questTitle } : {}),
          });
          ledger.push({
            nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
            disposition: 'adapted', runtimeRequired: true, reason: `Scenario beat #${component.order} ('${component.title}') emitted in WorldData/scenario.json.`, outputPaths: ['WorldData/scenario.json'],
          });
        }
        break;
      }
      case 'waypointPath': {
        waypointPaths.push({ nodeId: node.id, name: node.name, points: component.points, loop: component.loop, waitSec: component.waitSec, speed: component.speed });
        ledger.push({
          nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
          disposition: 'adapted', runtimeRequired: true, reason: `Waypoint patrol path (${component.points.length} points, ${component.loop ? 'loop' : 'ping-pong'}) exported to Astrolabe/dungeon-runtime.json.`,
          outputPaths: ['Astrolabe/dungeon-runtime.json'],
        });
        break;
      }
      case 'scriptRule': {
        scriptRules.push({ nodeId: node.id, name: node.name, triggerEvent: component.triggerEvent, sourceNodeId: component.sourceNodeId ?? null, conditionKeyId: component.conditionKeyId ?? null, ...(typeof component.delaySec === 'number' && Number.isFinite(component.delaySec) && component.delaySec > 0 ? { delaySec: component.delaySec } : {}), ...itemRuleExportFields(component), targetScript: component.targetScripts?.bunnyfall ?? null });
        ledger.push({
          nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
          disposition: 'adapted', runtimeRequired: true, reason: `Script rule (${component.triggerEvent}, ${component.actions.length} action(s)) exported to Astrolabe/dungeon-runtime.json.${itemRuleLedgerNote(component, false)}`,
          outputPaths: ['Astrolabe/dungeon-runtime.json'],
        });
        break;
      }
      case 'ambientSound': {
        ambientSounds.push({ nodeId: node.id, name: node.name, soundIndex: component.soundIndex, soundName: component.soundName ?? null, radius: component.radius, volume: component.volume, loop: component.loop, position: node.t });
        ledger.push({
          nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
          disposition: 'adapted', runtimeRequired: true, reason: `Ambient sound emitter (#${component.soundIndex}) exported to Astrolabe/dungeon-runtime.json.`,
          outputPaths: ['Astrolabe/dungeon-runtime.json'],
        });
        break;
      }
      case 'rmbBlockRef':
        stageLinks.lower(node, componentIndex, component, ledger, diagnostics);
        break;
      case 'portalLink':
        portalExtras.push({
          nodeId: node.id,
          name: node.name,
          position: node.t,
          targetStageId: component.targetStageId,
          targetSpawnTag: component.targetSpawnTag ?? null,
          portalKind: component.portalKind,
          lockKeyId: component.lockKeyId ?? null,
        });
        stageLinks.lower(node, componentIndex, component, ledger, diagnostics);
        break;
      case 'poimMesh':
        stageLinks.lower(node, componentIndex, component, ledger, diagnostics);
        break;
      default:
        assertNever(component, 'component kind');
      }
    }

    if (!options?.stageLoop) noteHiddenObjects(Object.values(doc.nodes), diagnostics);
    applyCellFlags(doc, cells, customCells, diagnostics);

    const crossBlockActionLinks = lowering.linkActions('Astrolabe/dungeon-runtime.json');

    let exteriorBlocks: { width: number; height: number; blockNames: string[] } | undefined;
    if (exteriorRmb) {
      exteriorBlocks = exteriorRmb.exteriorBlocks();
      files.push(...exteriorRmb.files());
    } else if (rmbRefs.length > 0) {
      const minX = Math.min(...rmbRefs.map((r) => r.gridX));
      const maxX = Math.max(...rmbRefs.map((r) => r.gridX));
      const minZ = Math.min(...rmbRefs.map((r) => r.gridZ));
      const maxZ = Math.max(...rmbRefs.map((r) => r.gridZ));
      const width = maxX - minX + 1;
      const height = maxZ - minZ + 1;
      const blockNames = Array.from({ length: width * height }, () => '');
      for (const r of rmbRefs) {
        blockNames[(r.gridZ - minZ) * width + (r.gridX - minX)] = r.blockName;
      }
      exteriorBlocks = { width, height, blockNames };
    }
    files.push(jsonFile(locFilePath, locationJson(projectDungeon, doc.stage.worldClimate, idRange, exteriorBlocks)));

    if (!dungeonOnly && (scenarioEncounters.length > 0 || scenarioLoot.length > 0 || scenarioBeats.length > 0)) {
      scenarioBeats.sort((a, b) => Number(a.order) - Number(b.order));
      files.push(jsonFile('WorldData/scenario.json', { format: 'bunnyfall-scenario/1', stageName: doc.stage.name, encounters: scenarioEncounters, loot: scenarioLoot, beats: scenarioBeats }));
    }

    const merchants = npcExtras.filter((n) => Boolean(n.shopProfile));
    const claimedInteractIds = new Set<string>([
      ...doorExtras.map((d) => String(d.nodeId)),
      ...scenarioLoot.map((l) => String(l.nodeId)),
      ...npcExtras.map((n) => String(n.nodeId)),
      ...portalExtras.map((p) => String(p.nodeId)),
    ]);
    const switches: Array<Record<string, unknown>> = [];
    const seenSwitches = new Set<string>();
    for (const rule of scriptRules) {
      if (rule.triggerEvent !== 'onInteract' || typeof rule.sourceNodeId !== 'string') continue;
      const srcId = rule.sourceNodeId;
      if (seenSwitches.has(srcId) || claimedInteractIds.has(srcId)) continue;
      const srcNode = doc.nodes[srcId];
      if (!srcNode) continue;
      seenSwitches.add(srcId);
      switches.push({
        nodeId: srcId,
        name: srcNode.name,
        position: srcNode.t,
        label: typeof srcNode.meta?.switchLabel === 'string' ? srcNode.meta.switchLabel : `Use ${srcNode.name}`,
      });
    }
    const hasSpawns = Object.keys(spawnMap).length > 0;
    if (customMonsters.length > 0 || waypointPaths.length > 0 || scriptRules.length > 0 || ambientSounds.length > 0 || crossBlockActionLinks.length > 0 || scaleOverrides.length > 0 || npcExtras.length > 0 || triggerExtras.length > 0 || portalExtras.length > 0 || doorExtras.length > 0 || switches.length > 0 || exteriorLights.length > 0 || passThroughModelIds.length > 0 || startingSpawn !== null || hasSpawns || stageRoads.length > 0 || stageLiquids.length > 0 || stageAmbientZones.length > 0) {
      files.push(jsonFile('Astrolabe/dungeon-runtime.json', {
        format: 'astrolabe-runtime/1',
        stageName: doc.stage.name,
        authoringMode: doc.authoringMode ?? 'dungeonAndScenario',
        customMonsters, waypointPaths, scriptRules, ambientSounds, crossBlockActionLinks, scaleOverrides,
        ...(startingSpawn ? { startingSpawn } : {}),
        ...(hasSpawns ? { spawns: spawnMap } : {}),
        ...(npcExtras.length > 0 ? { npcs: npcExtras } : {}),
        ...(merchants.length > 0 ? { merchants } : {}),
        ...(triggerExtras.length > 0 ? { triggers: triggerExtras } : {}),
        ...(portalExtras.length > 0 ? { portals: portalExtras } : {}),
        ...(doorExtras.length > 0 ? { doors: doorExtras } : {}),
        ...(switches.length > 0 ? { switches } : {}),
        ...(exteriorLights.length > 0 ? { lights: exteriorLights } : {}),
        ...(passThroughModelIds.length > 0 ? { passThroughModelIds } : {}),
        ...(stageRoads.length > 0 ? { roads: stageRoads } : {}),
        ...(stageLiquids.length > 0 ? { liquids: stageLiquids } : {}),
        ...(stageAmbientZones.length > 0 ? { ambientZones: stageAmbientZones } : {}),
      }));
    }

    const patchPaths: string[] = [];
    for (const cell of cells.values()) {
      if (!cell.mutated || !cell.forkedBlockName) continue;
      if (cell.fromJson) {
        files.push(jsonFile(cellOutPath(cell), rdbBlockToJson(snapshotToRdbBlockData(cell.edited), cell.forkedBlockName, cell.bsaIndex, cell.bsaPosition)));
        continue;
      }
      const baseJson = rdbBlockToJson(snapshotToRdbBlockData(cell.base), cell.originalBlockName, cell.bsaIndex, cell.bsaPosition);
      const editedJson = rdbBlockToJson(snapshotToRdbBlockData(cell.edited), cell.forkedBlockName, cell.bsaIndex, cell.bsaPosition);
      const patch = await makeBlockPatch(baseJson, editedJson, `${cell.forkedBlockName}.json`, cell.bsaIndex);
      const patchPath = `WorldDataPatches/${cell.forkedBlockName}.patch.json`;
      files.push(jsonFile(patchPath, patch));
      patchPaths.push(patchPath);
    }

    settleOrphans(cells, cellOutPath, ledger, diagnostics);
    const emittedCustomPaths = new Set<string>();
    for (const cell of customCells.values()) {
      if (!emittedCustomPaths.has(cell.outPath)) {
        emittedCustomPaths.add(cell.outPath);
        files.push(jsonFile(cell.outPath, rdbBlockToJson(cell.block, cell.blockName)));
      }
    }
    if (!emittedCustomPaths.has(customBlockPath) && settleFallbackBlock(customBlock, customBlockPath, referenced.has('NBF00001.RDB'), ledger, diagnostics)) {
      files.push(jsonFile(customBlockPath, rdbBlockToJson(customBlock, 'NBF00001.RDB')));
    }
    files.push(...rmbBlocks.files());
    const stageLinksFile = stageLinks.file();
    if (stageLinksFile) files.push(stageLinksFile);
    files.push(await buildLiveHandoffManifest('bunnyfall', doc, files));

    return {
      target: 'bunnyfall',
      label: bunnyfallTarget.label,
      files,
      diagnostics,
      ledger,
      summary: gatedSummary(summarizeLedger(inputs, ledger), gateEmittedBlocks(files, referenced, diagnostics)),
      manifest: { target: 'bunnyfall', versionGate, locationFile: locFilePath, patchCount: patchPaths.length },
    };
  },
};
