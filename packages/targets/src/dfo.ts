import {
  assertNever,
  buildPrimMesh,
  hasNonYawRotation,
  nodeFileRotation,
  sanitizeDocument,
  triggerFootprintAreaM2,
  wrapFileUnits,
} from '@astrolabe/core';
import {
  buildLiveHandoffManifest,
  CLASSIC_DISCRETE_TRIGGER_M2,
  flattenDocumentInputs,
  flattenToYawFix,
  hasCustomEncounter,
  jsonFile,
  makeDiag,
  quantizeTriggerFix,
  slugify,
  stageToProjectDungeon,
  summarizeLedger,
} from './sharedPasses.ts';
import { StageLinkSidecar } from './stageLinks.ts';
import { allocateMeshId, compileProjectStages, RmbBlockExport, isProjectCompile, noteHiddenObjects, itemRuleExportFields, itemRuleLedgerNote } from './project/index.ts';
import type {
  CompiledOutputFile,
  CompileInput,
  CompileOptions,
  ConservationLedgerEntry,
  DiagnosticItem,
  TargetProfile,
} from './types.ts';
import { compileView, isProjectInput } from './compileInput.ts';

function fileUnitsToDeg(u: number): number {
  return Number(((-wrapFileUnits(u) * 360) / 2048).toFixed(2));
}

export const dfoTarget: TargetProfile = {
  id: 'dfo',
  label: 'Daggerfall Online (DFO v1)',
  shortLabel: 'DFO',
  summary: 'dfo-world/1 scene manifest, single-axis yaw-constrained entities, quantized triggers, and baked prim meshes.',
  capabilityMatrix: {
    gridCell: 'native',
    classicPin: 'adapted',
    archRef: 'native',
    mesh: 'native',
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
    scenarioBeat: 'native',
    waypointPath: 'adapted',
    scriptRule: 'adapted',
    ambientSound: 'adapted',
  },
  async compile(input: CompileInput, options?: CompileOptions) {
    if (isProjectCompile(input, options)) return compileProjectStages('dfo', input, options, (i, o) => dfoTarget.compile(i, o));
    const doc = sanitizeDocument(compileView(input, options));
    const inputs = flattenDocumentInputs(doc);
    const ledger: ConservationLedgerEntry[] = [];
    const diagnostics: DiagnosticItem[] = [];
    const files: CompiledOutputFile[] = [];

    const entities: Array<Record<string, unknown>> = [];
    const gridCells: Array<Record<string, unknown>> = [];
    const triggers: Array<Record<string, unknown>> = [];
    const actions: Array<Record<string, unknown>> = [];
    const encounters: Array<Record<string, unknown>> = [];
    const lootItems: Array<Record<string, unknown>> = [];
    const beats: Array<Record<string, unknown>> = [];
    const customMeshes: Array<Record<string, unknown>> = [];
    const patches: Array<Record<string, unknown>> = [];
    const waypoints: Array<Record<string, unknown>> = [];
    const scriptRules: Array<Record<string, unknown>> = [];
    const ambientSounds: Array<Record<string, unknown>> = [];
    const npcs: Array<Record<string, unknown>> = [];
    const srcProject = isProjectInput(input) ? input : options?.project;
    const srcStageId = options?.stageId ?? srcProject?.entryStageId;
    const stageLiquids = srcProject && srcStageId ? (srcProject.stages[srcStageId]?.environment.liquids ?? []) : [];
    const stageRoads = srcProject && srcStageId ? (srcProject.stages[srcStageId]?.environment.roads ?? []) : [];
    const stageAmbientZones = srcProject && srcStageId ? (srcProject.stages[srcStageId]?.environment.atmosphere.ambientZones ?? []) : [];
    const stageLinks = new StageLinkSidecar('dfo/stage-links.json', 'DFO', 'DFO', true);
    const rmbBlocks = new RmbBlockExport({ doc, project: srcProject, stageId: srcStageId, options, code: 'DFO', dir: 'dfo/WorldData/', ledger, diagnostics });
    const dungeonOnly = doc.authoringMode === 'dungeonOnly';

    for (const { node, componentIndex, component } of inputs) {
      if (component?.kind === 'rmbBlockRef' && rmbBlocks.lower(node, componentIndex, component)) continue;
      if (!component) {
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: 'node-empty', disposition: 'adapted', reason: 'Editor grouping is not written to any DFO file.', outputPaths: [] });
        continue;
      }

      const rot = nodeFileRotation(node);
      const yawDeg = fileUnitsToDeg(rot[1]);
      const tilted = hasNonYawRotation(rot);

      switch (component.kind) {
      case 'gridCell': {
        gridCells.push({ nodeId: node.id, name: node.name, x: component.x, z: component.z, isStartingBlock: component.isStartingBlock, blockName: component.blockName, waterLevel: component.waterLevel ?? 10000, castleBlock: Boolean(component.castleBlock) });
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: 'native', reason: `Grid cell (${component.x}, ${component.z}) emitted in dfo/location.json.`, outputPaths: ['dfo/location.json'] });
        break;
      }
      case 'classicPin': {
        patches.push({ blockName: component.blockName, bsaIndex: component.bsaIndex, rootIndex: component.rootIndex, objectIndex: component.objectIndex, mode: component.mode, fields: component.fields ?? {}, ...(component.rmbPath ? { rmbPath: component.rmbPath } : {}) });
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: 'adapted', reason: `Classic override adapted to dfo/classic-overrides.json.`, outputPaths: ['dfo/classic-overrides.json'] });
        break;
      }
      case 'prim':
      case 'mesh': {
        if (tilted) {
          diagnostics.push(makeDiag('warn', node, componentIndex, 'unsupported', 'DFO_SINGLE_AXIS_YAW_ONLY', `DFO v1 supports single-axis Y yaw only; '${node.name}' loses X/Z pitch & roll unless flattened or kept custom.`, flattenToYawFix(node.id)));
        }
        const mesh = component.kind === 'prim' ? buildPrimMesh(component) : component;
        const cleanFaces = mesh.faces.map((f) => ({
          ...f,
          texture: [
            Math.max(0, Math.min(510, Math.round(Number.isFinite(f.texture[0]) ? f.texture[0] : 120))),
            Math.max(0, Math.min(255, Math.round(Number.isFinite(f.texture[1]) ? f.texture[1] : 0))),
          ] as [number, number],
        }));
        const meshId = allocateMeshId(customMeshes, `${slugify(node.name)}-${slugify(node.id)}-${componentIndex}`, `${node.id}:${componentIndex}`);
        customMeshes.push({ id: meshId, vertexCount: mesh.points.length, faceCount: cleanFaces.length, points: mesh.points, faces: cleanFaces });
        entities.push({ id: node.id, kind: 'customMesh', meshId, position: node.t, scale: node.s, yawDeg, clampedPitchRoll: tilted });
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: tilted ? 'unsupported' : component.kind === 'mesh' ? 'native' : 'adapted', reason: tilted ? `Non-yaw tilt [${rot.join(', ')}] flattened to yaw ${yawDeg}deg for DFO v1.` : `Baked to dfo/meshes.json (${meshId}) with yaw ${yawDeg}deg.`, outputPaths: ['dfo/entities.json', 'dfo/meshes.json'] });
        break;
      }
      case 'archRef': {
        if (tilted) {
          diagnostics.push(makeDiag('warn', node, componentIndex, 'unsupported', 'DFO_SINGLE_AXIS_YAW_ONLY', `ARCH3D #${component.modelId} '${node.name}' rotated off Y axis; DFO v1 clamps to yaw ${yawDeg}deg.`, flattenToYawFix(node.id)));
        }
        entities.push({ id: node.id, kind: 'archRef', modelId: component.modelId, position: node.t, scale: node.s, yawDeg });
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: tilted ? 'unsupported' : 'native', reason: tilted ? `3-axis rotation unsupported on DFO v1; yaw ${yawDeg}deg kept.` : `Placed ARCH3D #${component.modelId} at yaw ${yawDeg}deg.`, outputPaths: ['dfo/entities.json'] });
        break;
      }
      case 'light': {
        entities.push({ id: node.id, kind: 'light', position: node.t, radius: component.radius, color: component.color ?? '#ffc870' });
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: 'native', reason: `Light radius ${component.radius} m emitted in dfo/entities.json.`, outputPaths: ['dfo/entities.json'] });
        break;
      }
      case 'flat':
      case 'spawn':
      case 'exit': {
        const hasNpc = component.kind === 'flat' && Boolean(component.npcProfile);
        if (component.kind === 'flat' && component.npcProfile) {
          npcs.push({ nodeId: node.id, position: node.t, textureArchive: component.textureArchive, textureRecord: component.textureRecord, name: component.npcProfile.name, lines: component.npcProfile.lines, routeNodeId: component.npcProfile.routeNodeId ?? null, conditionalLines: component.npcProfile.conditionalLines ?? [], ...(component.npcProfile.dialogueNodes?.length ? { dialogueNodes: component.npcProfile.dialogueNodes } : {}) });
        }
        entities.push({ id: node.id, kind: component.kind, position: node.t, yawDeg, data: component });
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: hasNpc ? 'adapted' : 'native', runtimeRequired: hasNpc || undefined, reason: hasNpc ? `flat NPC '${component.npcProfile!.name}' serialized into dfo/entities.json and dfo/scripts.json.` : `${component.kind} marker serialized into dfo/entities.json.`, outputPaths: hasNpc ? ['dfo/entities.json', 'dfo/scripts.json'] : ['dfo/entities.json'] });
        break;
      }
      case 'trigger': {
        const areaFromM2 = Number(triggerFootprintAreaM2(component).toFixed(2));
        const areaToM2 = CLASSIC_DISCRETE_TRIGGER_M2;
        triggers.push({ id: node.id, position: node.t, quantizedFootprintM2: areaToM2, authoredFootprintM2: areaFromM2, action: component.action });
        if (Math.abs(areaFromM2 - areaToM2) > 0.05) {
          diagnostics.push(makeDiag('warn', node, componentIndex, 'adapted', 'TRIGGER_FOOTPRINT_QUANTIZED', `Continuous ${areaFromM2.toFixed(2)} m2 trigger snaps to ${areaToM2.toFixed(2)} m2 DFO grid cell.`, quantizeTriggerFix(node.id, componentIndex)));
        }
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: 'adapted', reason: `Trigger snapped to DFO cell footprint (${areaFromM2.toFixed(2)} -> ${areaToM2.toFixed(2)} m2).`, outputPaths: ['dfo/triggers.json'], areaFromM2, areaToM2 });
        break;
      }
      case 'doorSocket': {
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: 'adapted', reason: `Socket ${component.edge}#${component.slot} is editor snapping data and is not written to any DFO file.`, outputPaths: [] });
        break;
      }
      case 'actionLink': {
        actions.push({ sourceNodeId: node.id, targetNodeId: component.targetNodeId ?? null, triggerFlag: component.triggerFlag, actionFlag: component.actionFlag, axis: component.axis, duration: component.duration, magnitude: component.magnitude, lockLevel: component.lockLevel ?? 0 });
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: 'native', reason: `Action chain lowered to dfo/actions.json.`, outputPaths: ['dfo/actions.json'] });
        break;
      }
      case 'encounter': {
        const hasCustom = hasCustomEncounter(component);
        encounters.push({ nodeId: node.id, position: node.t, enemyId: component.enemyId, enemyName: component.displayName ?? component.enemyName, count: component.count, levelTier: component.levelTier, respawn: Boolean(component.respawn), hp: component.hp ?? null, damageMin: component.damageMin ?? null, damageMax: component.damageMax ?? null, speed: component.speed ?? null, behavior: component.behavior ?? 'guard', aggroRadius: component.aggroRadius ?? null, dropsGold: component.dropsGold ?? null, patrolPathId: component.patrolPathId ?? null, dropsKeyId: component.dropsKeyId ?? null, customTags: component.customTags ?? [] });
        if (hasCustom) {
          diagnostics.push(makeDiag('info', node, componentIndex, 'adapted', 'DFO_CUSTOM_MONSTER_METADATA', `Custom monster overrides on '${component.displayName ?? component.enemyName}' saved in dfo/scenario.json (classic RDB carries base mobile ID #${component.enemyId}).`));
        }
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: hasCustom ? 'adapted' : 'native', runtimeRequired: hasCustom || undefined, reason: `Encounter '${component.displayName ?? component.enemyName}' emitted in dfo/scenario.json.`, outputPaths: ['dfo/scenario.json'] });
        break;
      }
      case 'loot': {
        lootItems.push({ nodeId: node.id, position: node.t, containerName: component.containerName, lootTable: component.lootTable, lockLevel: component.lockLevel ?? 0, keyId: component.keyId ?? null, grantsKeyId: component.grantsKeyId ?? null });
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: 'native', reason: `Loot '${component.containerName}' emitted in dfo/scenario.json.`, outputPaths: ['dfo/scenario.json'] });
        break;
      }
      case 'scenarioBeat': {
        if (dungeonOnly) {
          ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: 'adapted', reason: `Scenario beat #${component.order} skipped in Dungeon Only mode.`, outputPaths: [] });
        } else {
          beats.push({ nodeId: node.id, beatKind: component.beatKind, order: component.order, title: component.title, text: component.text, requiredKeyId: component.requiredKeyId ?? null, targetNodeId: component.targetNodeId ?? null });
          ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: 'native', reason: `Scenario beat #${component.order} emitted in dfo/scenario.json.`, outputPaths: ['dfo/scenario.json'] });
        }
        break;
      }
      case 'waypointPath': {
        waypoints.push({ nodeId: node.id, name: node.name, points: component.points, loop: component.loop, waitSec: component.waitSec, speed: component.speed });
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: 'adapted', runtimeRequired: true, reason: `Waypoint patrol (${component.points.length} points) adapted to dfo/scripts.json.`, outputPaths: ['dfo/scripts.json'] });
        break;
      }
      case 'scriptRule': {
        scriptRules.push({ nodeId: node.id, name: node.name, triggerEvent: component.triggerEvent, sourceNodeId: component.sourceNodeId ?? null, conditionKeyId: component.conditionKeyId ?? null, ...(typeof component.delaySec === 'number' && Number.isFinite(component.delaySec) && component.delaySec > 0 ? { delaySec: component.delaySec } : {}), ...itemRuleExportFields(component), targetScript: component.targetScripts?.dfo ?? null });
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: 'adapted', runtimeRequired: true, reason: `Script rule (${component.triggerEvent}) adapted to dfo/scripts.json.${itemRuleLedgerNote(component, false)}`, outputPaths: ['dfo/scripts.json'] });
        break;
      }
      case 'ambientSound': {
        ambientSounds.push({ nodeId: node.id, name: node.name, soundIndex: component.soundIndex, soundName: component.soundName ?? null, radius: component.radius, volume: component.volume, loop: component.loop, position: node.t });
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: 'adapted', runtimeRequired: true, reason: `Ambient sound emitter (#${component.soundIndex}) adapted to dfo/scripts.json.`, outputPaths: ['dfo/scripts.json'] });
        break;
      }
      case 'rmbBlockRef':
      case 'portalLink':
      case 'poimMesh':
        stageLinks.lower(node, componentIndex, component, ledger, diagnostics);
        break;
      default:
        assertNever(component, 'component kind');
      }
    }

    if (!options?.stageLoop) noteHiddenObjects(Object.values(doc.nodes), diagnostics);
    beats.sort((a, b) => Number(a.order) - Number(b.order));

    const projectDungeon = stageToProjectDungeon(doc);
    const locationDoc = {
      format: 'dfo-world/1',
      id: doc.id,
      name: doc.stage.name,
      regionIndex: doc.stage.regionIndex,
      worldClimate: doc.stage.worldClimate,
      entrance: projectDungeon.entrance,
      cells: gridCells,
      ...(doc.stage.textureTable?.length ? { textureTable: doc.stage.textureTable } : {}),
    };
    const manifestDoc = {
      format: 'dfo-world/1',
      authoringMode: doc.authoringMode ?? 'dungeonAndScenario',
      title: doc.title,
      author: doc.author,
      yawOnlyRotation: true,
      entityCount: entities.length,
      triggerCount: triggers.length,
      actionCount: actions.length,
      encounterCount: encounters.length,
      lootCount: lootItems.length,
      beatCount: beats.length,
      waypointCount: waypoints.length,
      scriptRuleCount: scriptRules.length,
      npcCount: npcs.length,
      liquidCount: stageLiquids.length,
      ambientZoneCount: stageAmbientZones.length,
      ...(doc.qrcOverride?.trim() ? { qrcOverride: doc.qrcOverride } : {}),
    };

    files.push(jsonFile('dfo/manifest.json', manifestDoc));
    files.push(jsonFile('dfo/location.json', locationDoc));
    files.push(jsonFile('dfo/entities.json', entities));
    files.push(jsonFile('dfo/meshes.json', customMeshes));
    files.push(jsonFile('dfo/triggers.json', triggers));
    files.push(jsonFile('dfo/actions.json', actions));
    files.push(jsonFile('dfo/scenario.json', { encounters, loot: lootItems, beats }));
    if (waypoints.length > 0 || scriptRules.length > 0 || ambientSounds.length > 0 || npcs.length > 0 || stageLiquids.length > 0 || stageRoads.length > 0 || stageAmbientZones.length > 0) {
      files.push(jsonFile('dfo/scripts.json', {
        waypoints,
        scriptRules,
        ...(ambientSounds.length > 0 ? { ambientSounds } : {}),
        ...(npcs.length > 0 ? { npcs } : {}),
        ...(stageLiquids.length > 0 ? { liquids: stageLiquids } : {}),
        ...(stageRoads.length > 0 ? { roads: stageRoads } : {}),
        ...(stageAmbientZones.length > 0 ? { ambientZones: stageAmbientZones } : {}),
      }));
    }
    files.push(jsonFile('dfo/classic-overrides.json', patches));
    files.push(...rmbBlocks.files());
    const stageLinksFile = stageLinks.file();
    if (stageLinksFile) files.push(stageLinksFile);
    files.push(await buildLiveHandoffManifest('dfo', doc, files));

    return {
      target: 'dfo',
      label: dfoTarget.label,
      files,
      diagnostics,
      ledger,
      summary: summarizeLedger(inputs, ledger),
      manifest: manifestDoc,
    };
  },
};
