import {
  assertNever,
  listAllNodes,
  sanitizeDocument,
  UNITS_PER_METRE,
} from '@astrolabe/core';
import { locationJson } from './classic/locationExport.ts';
import { rdbBlockToJson } from './classic/dfuJson.ts';
import {
  buildCellEditStates,
  ClassicLowering,
  hasNonUnitScale,
  modelObject,
  type CellEditState,
} from './classicLowering.ts';
import { emptyRdbBlock } from './project/emptyRdbBlock.ts';
import {
  buildLiveHandoffManifest,
  buildObjFromMeshNodes,
  EXIT_DOOR_MODEL_ID,
  flattenDocumentInputs,
  hasCustomEncounter,
  jsonFile,
  makeDiag,
  replacePrimWithArchRefFix,
  slugify,
  snapshotToRdbBlockData,
  stageToProjectDungeon,
  summarizeLedger,
  textFile,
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
import { compileView, isProjectInput } from './compileInput.ts';
import { dfuLocationIdentity, exportTag } from './project/exportIdentity.ts';
import { applyCellFlags } from './project/cellFlags.ts';
import { generateDfuQrcQuest } from './qrc/generate.ts';
import { validateDfuQrcSource } from './qrc/validate.ts';
import { firesOnFlat, hiddenActionFlat, needsWalkModel } from './project/actionFlat.ts';
import { foeOffsets } from './project/foeMarkers.ts';
import { itemRuleExportFields, itemRuleLedgerNote, withSpawnEnemyIds } from './project/itemRules.ts';
import { actionLinkBinding, boundAmbientZones, addOrphanCell, companionBindings, companionReferences, companionTrigger, DFU_STANDALONE_ACTION, boundDungeonNumber, boundLiquids, collectCustomCells, compileProjectStages, RmbBlockExport, gatedSummary, gateEmittedBlocks, isClassicBlockName, isProjectCompile, noteDroppedQrc, noteHiddenObjects, noteLostLoot, ensureQuestMarker, hasQuestContent, placeTableRow, questSite, type QuestSite, resolvePrimaryCustomBlock, settleFallbackBlock, settleOrphans, sidecarBinding } from './project/index.ts';

function stripNonDfuKeys<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => stripNonDfuKeys(item)) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === 'EditorDungeon' || k === 'BunnyfallPerson') continue;
      out[k] = stripNonDfuKeys(v);
    }
    return out as T;
  }
  return value;
}

const OTHER_SITE = 'This hand-written quest does not take place in the exported dungeon. To use it, declare the place as';
const QUEST_SITE = 'The DFU quest takes place in this dungeon and needs the AstrolabeRuntime companion mod, which tells DFU where the dungeon is.';

export const dfuTarget: TargetProfile = {
  id: 'dfu',
  label: 'Daggerfall Unity (Vanilla)',
  shortLabel: 'DFU',
  summary: 'Loose WorldData/*.json (strict DFU allowlist) + local-space OBJ handoff; custom prim/mesh require ARCH3D swap or fork targets.',
  capabilityMatrix: {
    gridCell: 'native',
    classicPin: 'native',
    archRef: 'native',
    mesh: 'unsupported',
    prim: 'unsupported',
    light: 'native',
    flat: 'adapted',
    trigger: 'adapted',
    spawn: 'native',
    exit: 'native',
    doorSocket: 'adapted',
    actionLink: 'native',
    encounter: 'native',
    loot: 'adapted',
    scenarioBeat: 'adapted',
    waypointPath: 'adapted',
    scriptRule: 'adapted',
    ambientSound: 'adapted',
  },
  async compile(input: CompileInput, options?: CompileOptions) {
    if (isProjectCompile(input, options)) return compileProjectStages('dfu', input, options, (i, o) => dfuTarget.compile(i, o));
    const doc = sanitizeDocument(compileView(input, options));
    const inputs = flattenDocumentInputs(doc);
    const ledger: ConservationLedgerEntry[] = [];
    const diagnostics: DiagnosticItem[] = [];
    const files: CompiledOutputFile[] = [];

    const stageId = options?.stageId ?? (isProjectInput(input) ? input : options?.project)?.entryStageId ?? 'stage-main';
    const tag = exportTag(doc, stageId);
    const { cells, overrides, pins } = buildCellEditStates(doc, inputs, diagnostics, options?.blocksBsa, false, tag, true);
    const { customCells, customOverrides } = collectCustomCells(inputs, overrides, emptyRdbBlock, (_raw, n) => `NDFU${tag}${String(n).padStart(4, '0')}.RDB`, (b) => `WorldData/${b}.json`);
    const bind = (node: (typeof inputs)[number]['node'], visual?: Parameters<typeof sidecarBinding>[3]) => sidecarBinding(doc, node, customOverrides, visual);
    const customBlockName = `NDFU${tag}0001.RDB`;
    const customBlockPath = `WorldData/${customBlockName}.json`;
    const dfuBlock = resolvePrimaryCustomBlock(customCells, customBlockName, emptyRdbBlock);
    const locPath = `WorldData/locationnew-dfu-${slugify(doc.stage.name)}-${doc.stage.regionIndex}.json`;
    const cellOutPath = (cell: CellEditState): string => (cell.forkedBlockName ? `WorldData/${cell.forkedBlockName}.json` : locPath);
    const projectDungeon = stageToProjectDungeon(doc, customOverrides);
    if (!projectDungeon.entrance.toUpperCase().endsWith('.RMB')) projectDungeon.entrance = 'GRVEAL00.RMB';
    boundDungeonNumber(projectDungeon, diagnostics);
    dfuLocationIdentity(doc, stageId, projectDungeon, diagnostics);
    const noCells = cells.size === 0 && customCells.size === 0;
    addOrphanCell(cells, customCells.size);
    const dfuName = (raw: string) => (noCells && !isClassicBlockName(raw) ? customBlockName : raw);
    projectDungeon.cells = projectDungeon.cells.map((c) => ({ ...c, blockName: dfuName(c.blockName) }));
    const companionRefs = companionReferences(doc);
    const referenced = new Set(projectDungeon.cells.map((c) => c.blockName));
    const customGeoNodes = listAllNodes(doc).filter((n) => n.components.some((c) => c.kind === 'prim' || c.kind === 'mesh'));
    const objPath = `Handoff/meshes/${slugify(doc.stage.name)}.obj`;
    if (customGeoNodes.length > 0) files.push(textFile(objPath, buildObjFromMeshNodes(customGeoNodes, doc, (n, ci, fi) => diagnostics.push(makeDiag('warn', n, ci, 'adapted', 'HANDOFF_BAD_FACE_INDEX', `Face ${fi} of '${n.name}' names a vertex that does not exist and is left out of the OBJ handoff.`))), 'model/obj'));

    const dfuQuestLines: string[] = [];
    const dfuCustomEncounters: Array<Record<string, unknown>> = [];
    const dfuPatrols: Array<Record<string, unknown>> = [];
    const dfuScriptRules: Array<Record<string, unknown>> = [];
    const dfuAmbientSounds: Array<Record<string, unknown>> = [];
    const dfuNpcs: Array<Record<string, unknown>> = [];
    const dfuTriggers: Array<Record<string, unknown>> = [];
    const srcProject = isProjectInput(input) ? input : options?.project;
    const srcStageId = options?.stageId ?? srcProject?.entryStageId;
    const stageLiquids = srcProject && srcStageId ? (srcProject.stages[srcStageId]?.environment.liquids ?? []) : [];
    const stageRoads = srcProject && srcStageId ? (srcProject.stages[srcStageId]?.environment.roads ?? []) : [];
    const stageAmbientZones = srcProject && srcStageId ? (srcProject.stages[srcStageId]?.environment.atmosphere.ambientZones ?? []) : [];
    const stageLinks = new StageLinkSidecar('AstrolabeScripts/stage-links.json', 'DFU', 'DFU', false);
    const rmbBlocks = new RmbBlockExport({ doc, project: srcProject, stageId: srcStageId, options, code: 'DFU', dir: 'WorldData/', ledger, diagnostics });
    const dungeonOnly = doc.authoringMode === 'dungeonOnly';
    const wantsQuest = !dungeonOnly && hasQuestContent(doc, companionRefs);
    // The companion counts kills of the authored foes for the quest, so it needs data for each encounter.
    if (wantsQuest) for (const n of listAllNodes(doc)) if (n.components.some((c) => c.kind === 'encounter')) companionRefs.add(n.id);
    const lowering = new ClassicLowering({ doc, cells, customCells, pins, customBlock: dfuBlock, customBlockPath, cellOutPath, scalePath: 'AstrolabeScripts/scale-overrides.json', scaleVerb: 'written to', ledger, diagnostics });
    const { scaleOverrides } = lowering;

    for (const { node, componentIndex, component } of inputs) {
      if (rmbBlocks.lower(node, componentIndex, component)) continue;
      if (!component) {
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: 'node-empty', disposition: 'adapted', reason: 'Editor grouping is not written to any DFU file.', outputPaths: [] });
        continue;
      }

      const adoptedPin = node.components.find((c) => c.kind === 'classicPin' && c.rootIndex >= 0);
      if (
        adoptedPin?.kind === 'classicPin' &&
        pins.covers(node, component.kind) &&
        !(component.kind === 'flat' && pins.hasNpcEdit(node))
      ) {
        lowering.adoptedPin({ node, componentIndex, component }, adoptedPin.blockName, `Classic ${adoptedPin.blockName} scale override exported to AstrolabeScripts/scale-overrides.json.`);
        continue;
      }

      switch (component.kind) {
      case 'gridCell': {
        const effectiveName = dfuName(customOverrides.get(node.id) ?? component.blockName);
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: 'native', reason: `Grid cell (${component.x}, ${component.z}) emitted as '${effectiveName}' in vanilla DFU location JSON.`, outputPaths: [locPath] });
        break;
      }
      case 'classicPin':
        lowering.classicPin({ node, componentIndex, component }, {
          code: 'DFU_MISSING_BLOCK_SNAPSHOT',
          missing: `${component.blockName} is preview-only for DFU export until its classic block source is loaded from ARENA2.`,
          native: (outPath) => `Classic override serialized against ${outPath}.`,
          skipped: `ClassicPin skipped because no blockSnapshot was attached for ${component.blockName}.`,
        });
        break;
      case 'prim':
      case 'mesh': {
        diagnostics.push(makeDiag('warn', node, componentIndex, 'unsupported', 'DFU_CUSTOM_MESH_UNSUPPORTED', `Custom geometry '${node.name}' is unsupported on strict vanilla DFU; swap for ARCH3D or compile to a fork target. Local OBJ exported to ${objPath}.`, component.kind === 'prim' ? replacePrimWithArchRefFix(node.id, componentIndex, 41100) : undefined));
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: 'unsupported', reason: `Strict vanilla DFU omits custom ${component.kind}; swap for ARCH3D or use a fork target.`, outputPaths: [objPath] });
        break;
      }
      case 'archRef': {
        const separate = hasNonUnitScale(node.s) && component.description !== 'DOR';
        lowering.archRef({ node, componentIndex, component }, separate ? DFU_STANDALONE_ACTION : 0, {
          scaledReason: (outPath) => `ARCH3D #${component.modelId} in ${outPath} + scale override in AstrolabeScripts/scale-overrides.json.`,
          nativeReason: (outPath) => `Native DFU ARCH3D #${component.modelId} placed with 3-axis rotation in ${outPath}.`,
        });
        break;
      }
      case 'light':
        lowering.light({ node, componentIndex, component }, (radius, outPath) => `Light radius ${component.radius} m emitted to DFU LightResource as ${radius} classic units in ${outPath}.`);
        break;
      case 'flat': {
        const tgt = lowering.flat({ node, componentIndex, component });
        if (component.npcProfile) {
          dfuNpcs.push({ nodeId: node.id, ...bind(node, { textureArchive: component.textureArchive, textureRecord: component.textureRecord }), ...component.npcProfile });
          diagnostics.push(makeDiag('info', node, componentIndex, 'adapted', 'DFU_NPC_PROFILE_IN_HANDOFF', `Custom NPC lines for '${component.npcProfile.name}' placed in AstrolabeScripts/npcs.json and Handoff/astrolabe-live.json.`));
        }
        ledger.push({
          nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
          disposition: component.npcProfile ? 'adapted' : 'native', runtimeRequired: component.npcProfile ? true : undefined,
          reason: component.npcProfile ? 'Vanilla billboard emitted; dialogue exported to AstrolabeScripts/npcs.json.' : `Flat ${component.textureArchive}.${component.textureRecord} emitted in ${tgt.outPath}.`,
          outputPaths: component.npcProfile ? [tgt.outPath, 'AstrolabeScripts/npcs.json'] : [tgt.outPath],
        });
        break;
      }
      case 'spawn':
        lowering.spawn({ node, componentIndex, component }, (outPath) => `199.10 START_MARKER written to ${outPath}.`);
        break;
      case 'exit':
        lowering.exit({ node, componentIndex, component }, (outPath) => `Classic ARCH3D #${EXIT_DOOR_MODEL_ID} exit door written to ${outPath}.`);
        break;
      case 'trigger': {
        dfuTriggers.push({ nodeId: node.id, ...bind(node), ...companionTrigger(doc, node, component) });
        diagnostics.push(makeDiag('warn', node, componentIndex, 'adapted', 'TRIGGER_NOT_PLACED', `DFU has no invisible walk-in trigger, so '${node.name}' fires only with the AstrolabeRuntime companion mod, which reads AstrolabeScripts/triggers.json.`));
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: 'adapted', runtimeRequired: true, reason: 'Not placed in the DFU block; the AstrolabeRuntime companion mod fires it from AstrolabeScripts/triggers.json.', outputPaths: ['AstrolabeScripts/triggers.json'] });
        break;
      }
      case 'doorSocket': {
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: 'adapted', reason: `Doorway socket ${component.edge}#${component.slot} mapped to adjacent DFU block placement.`, outputPaths: [locPath] });
        break;
      }
      case 'actionLink': {
        const item = { node, componentIndex, component };
        let visibleDoor = false;
        lowering.actionLink(
          item,
          (tgt) => {
            if (needsWalkModel(component.triggerFlag)) {
              const slot = lowering.claimSlot(item, tgt, 72100, 'ACT', `actionLink '${node.name}'`);
              if (slot < 0) return null;
              visibleDoor = true;
              diagnostics.push(makeDiag('warn', node, componentIndex, 'adapted', 'ACTION_VISIBLE_DOOR', `Walk trigger on '${node.name}' needs a solid model in DFU, so a visible brick door (ARCH3D #72100) is placed. Put the action link on a model to choose what is seen.`));
              return modelObject(node, tgt.localT, slot, { nextObjectOffset: -1, soundIndex: component.soundIndex ?? 0 });
            }
            if (!firesOnFlat(component.triggerFlag)) {
              diagnostics.push(makeDiag('warn', node, componentIndex, 'adapted', 'ACTION_TRIGGER_NEEDS_MODEL', `Trigger type ${component.triggerFlag} on '${node.name}' does not fire on an invisible marker; it runs only when another action starts it. Put the action link on a model to keep this trigger type.`));
            }
            const [x, y, z] = tgt.localT;
            return { x, y, z, type: 'Flat', flat: hiddenActionFlat(component) };
          },
          (obj) => (visibleDoor ? 'Action chain lowered to a visible ARCH3D #72100 brick door, which the walk trigger needs.' : obj.model ? 'Action chain lowered cleanly to vanilla DFU ActionResource.' : 'Action chain lowered to a hidden DFU action flat.'),
        );
        break;
      }
      case 'encounter': {
        const offsets = foeOffsets(node, componentIndex, component.count, diagnostics);
        const tgt = lowering.encounter({ node, componentIndex, component }, offsets);
        const hasCustom = hasCustomEncounter(component) || companionRefs.has(node.id);
        if (hasCustom) {
          dfuCustomEncounters.push({ nodeId: node.id, ...bind(node, { textureArchive: 199, textureRecord: 16 }), enemyId: component.enemyId, displayName: component.displayName ?? component.enemyName, count: component.count, foePositions: offsets.map(([dx, dz]) => [node.t[0] + dx / UNITS_PER_METRE, node.t[1], node.t[2] + dz / UNITS_PER_METRE]), levelTier: component.levelTier, respawn: Boolean(component.respawn), hp: component.hp ?? null, damageMin: component.damageMin ?? null, damageMax: component.damageMax ?? null, speed: component.speed ?? null, behavior: component.behavior ?? 'guard', aggroRadius: component.aggroRadius ?? null, dropsGold: component.dropsGold ?? null, dropsKeyId: component.dropsKeyId ?? null, patrolPathId: component.patrolPathId ?? null, customTags: component.customTags ?? [] });
        }
        ledger.push({
          nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
          disposition: hasCustom ? 'adapted' : 'native', runtimeRequired: hasCustom || undefined,
          reason: `Encounter '${component.displayName ?? component.enemyName}' (#${component.enemyId}) lowered to ${offsets.length} vanilla DFU 199.16 monster flat(s)${hasCustom ? ' + AstrolabeScripts/custom-encounters.json' : ''}.`,
          outputPaths: hasCustom ? [tgt.outPath, 'AstrolabeScripts/custom-encounters.json'] : [tgt.outPath],
        });
        break;
      }
      case 'loot': {
        const isFixed = component.lootTable === 'key' || component.lootTable === 'artifact';
        const arch = isFixed ? 216 : 199;
        const rec = isFixed ? 0 : 19;
        const tgt = lowering.loot({ node, componentIndex, component }, arch, rec);
        const hasKeyLogic = !dungeonOnly && Boolean(component.keyId || component.grantsKeyId);
        if (hasKeyLogic) dfuQuestLines.push(`LOOT ${node.id}: table=${component.lootTable} keyId=${component.keyId ?? '-'} grants=${component.grantsKeyId ?? '-'}`);
        const lost = noteLostLoot(node, componentIndex, component, { table: !isFixed, keys: dungeonOnly }, diagnostics);
        ledger.push({
          nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind,
          disposition: hasKeyLogic || lost ? 'adapted' : 'native', runtimeRequired: hasKeyLogic || undefined,
          reason: `Loot '${component.containerName}' lowered to DFU ${arch}.${rec} treasure flat${hasKeyLogic ? ' and QRC handoff note' : ''}.${lost}`,
          outputPaths: hasKeyLogic ? [tgt.outPath, 'Handoff/dfu-scenario-quest.txt'] : [tgt.outPath],
        });
        break;
      }
      case 'scenarioBeat': {
        if (dungeonOnly) {
          ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: 'adapted', reason: `Scenario beat #${component.order} skipped in Dungeon Only mode.`, outputPaths: [] });
        } else {
          dfuQuestLines.push(`BEAT #${component.order} [${component.beatKind}] ${component.title}: ${component.text}`);
          ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: 'adapted', runtimeRequired: true, reason: `Scenario beat #${component.order} exported to DFU QRC/quest handoff summary.`, outputPaths: ['Handoff/dfu-scenario-quest.txt'] });
        }
        break;
      }
      case 'waypointPath': {
        dfuPatrols.push({ nodeId: node.id, ...bind(node), name: node.name, points: component.points, loop: component.loop, waitSec: component.waitSec, speed: component.speed });
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: 'adapted', runtimeRequired: true, reason: `Waypoint patrol (${component.points.length} points) exported to AstrolabeScripts/patrol-paths.json (vanilla WorldData kept clean).`, outputPaths: ['AstrolabeScripts/patrol-paths.json'] });
        break;
      }
      case 'scriptRule': {
        // Keep targetScripts inert data inside JSON rather than emitting executable .cs source files.
        dfuScriptRules.push({ nodeId: node.id, ...bind(node), name: node.name, triggerEvent: component.triggerEvent, sourceNodeId: component.sourceNodeId ?? null, conditionKeyId: component.conditionKeyId ?? null, ...(component.delaySec !== undefined && Number.isFinite(component.delaySec) ? { delaySec: component.delaySec } : {}), ...itemRuleExportFields(withSpawnEnemyIds(component, doc.nodes)), inertTargetScript: component.targetScripts?.dfu ?? null });
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: 'adapted', runtimeRequired: true, reason: `Script rule (${component.triggerEvent}) lowered to inert AstrolabeScripts/script-rules.json.${itemRuleLedgerNote(component, true)}`, outputPaths: ['AstrolabeScripts/script-rules.json'] });
        break;
      }
      case 'ambientSound': {
        dfuAmbientSounds.push({ nodeId: node.id, ...bind(node), name: node.name, soundIndex: component.soundIndex, soundName: component.soundName ?? null, radius: component.radius, volume: component.volume, loop: component.loop });
        ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition: 'adapted', runtimeRequired: true, reason: `Ambient sound emitter (#${component.soundIndex}) lowered to inert AstrolabeScripts/ambient-sounds.json.`, outputPaths: ['AstrolabeScripts/ambient-sounds.json'] });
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
    applyCellFlags(doc, cells, customCells, diagnostics);

    const crossBlockActionLinks = lowering.linkActions('AstrolabeScripts/action-links.json');

    const rawLocation = locationJson(projectDungeon, doc.stage.worldClimate, 0);
    files.push(jsonFile(locPath, stripNonDfuKeys({ ...rawLocation, Name: projectDungeon.name })));

    const overrideQrc = doc.qrcOverride?.trim() ? doc.qrcOverride : undefined;
    if (dungeonOnly) noteDroppedQrc(doc, 'DFU_QRC_NOT_EXPORTED', 'Dungeon Only mode writes no quest; switch to Dungeon and Scenario mode to include it.', diagnostics);
    let questFile: string | null = null;
    let quest: QuestSite | null = null;
    if (wantsQuest) {
      const generated = generateDfuQrcQuest(doc);
      const questSource = overrideQrc ?? generated.source;
      const rawId = overrideQrc?.match(/^\s*Quest:\s*(\$?[A-Za-z0-9_]+)/im)?.[1] ?? generated.questId;
      questFile = `StreamingAssets/Quests/${rawId}.txt`;
      const qrcCheck = validateDfuQrcSource(questSource, { userAuthored: overrideQrc !== undefined });
      for (const d of [...generated.warnings, ...qrcCheck.errors, ...qrcCheck.warnings]) {
        diagnostics.push({ id: `DFU_QRC_${d.code}:${d.line}`, severity: d.severity, nodeId: '', componentIndex: -1, disposition: d.severity === 'error' ? 'unsupported' : 'adapted', code: `DFU_QRC_${d.code}`, message: `QRC L${d.line}: ${d.message}` });
      }
      if (qrcCheck.errors.length === 0) files.push(textFile(questFile, questSource));
      else questFile = null;
      quest = questFile ? questSite(questSource, rawId, generated, projectDungeon) : null;
      if (questFile && !quest) {
        diagnostics.push({ id: 'DFU_QRC_OTHER_SITE', severity: 'warn', nodeId: '', componentIndex: -1, disposition: 'adapted', code: 'DFU_QRC_OTHER_SITE', message: `${OTHER_SITE} 'Place _dungeon_ permanent ${generated.placeName}'.` });
      }
      if (quest) {
        ensureQuestMarker(referenced, cells, customCells, customCells.size === 0 && referenced.has(customBlockName) ? dfuBlock : null, diagnostics);
        diagnostics.push({ id: 'DFU_QRC_NEEDS_COMPANION', severity: 'info', nodeId: '', componentIndex: -1, disposition: 'adapted', code: 'DFU_QRC_NEEDS_COMPANION', message: QUEST_SITE });
        dfuQuestLines.push(`NOTE: ${QUEST_SITE}`, `Without the mod, add this line to StreamingAssets/Tables/Quests-Places.txt: ${placeTableRow(quest)}`, `To start the quest, open the console in DFU and type: startquest ${rawId}`);
      }
      if (questFile && !overrideQrc) {
        for (const entry of ledger) {
          if (entry.componentKind === 'scenarioBeat') entry.reason += ` ${QUEST_SITE}`;
          else if (entry.componentKind === 'scriptRule' && generated.omittedRules.includes(entry.nodeId)) entry.reason += ' Left out of the DFU quest, which has no matching trigger.';
        }
      }
    }
    if (!dungeonOnly && dfuQuestLines.length > 0) {
      files.push(textFile('Handoff/dfu-scenario-quest.txt', [`# DFU Quest Handoff for ${doc.stage.name}`, ...dfuQuestLines].join('\n') + '\n'));
    }
    const sidecars: string[] = [];
    const emitSidecar = (path: string, data: unknown) => { sidecars.push(path); files.push(jsonFile(path, data)); };
    if (dfuCustomEncounters.length > 0) emitSidecar('AstrolabeScripts/custom-encounters.json', { encounters: dfuCustomEncounters });
    if (dfuPatrols.length > 0) emitSidecar('AstrolabeScripts/patrol-paths.json', { patrols: dfuPatrols });
    if (dfuScriptRules.length > 0) emitSidecar('AstrolabeScripts/script-rules.json', { rules: dfuScriptRules });
    if (dfuAmbientSounds.length > 0) emitSidecar('AstrolabeScripts/ambient-sounds.json', { ambientSounds: dfuAmbientSounds });
    if (crossBlockActionLinks.length > 0) emitSidecar('AstrolabeScripts/action-links.json', { crossBlockActionLinks: crossBlockActionLinks.map((l) => ({ ...l, ...actionLinkBinding(doc, l.sourceNodeId, l.targetNodeId, customOverrides) })) });
    if (scaleOverrides.length > 0) emitSidecar('AstrolabeScripts/scale-overrides.json', { scaleOverrides: scaleOverrides.map((o) => ({ ...o, ...(doc.nodes[o.nodeId] ? bind(doc.nodes[o.nodeId]!) : {}) })) });
    if (dfuNpcs.length > 0) emitSidecar('AstrolabeScripts/npcs.json', { npcs: dfuNpcs });
    if (companionRefs.size > 0) emitSidecar('AstrolabeScripts/bindings.json', { bindings: companionBindings(doc, companionRefs, customOverrides) });
    if (dfuTriggers.length > 0) emitSidecar('AstrolabeScripts/triggers.json', { triggers: dfuTriggers });
    if (stageLiquids.length > 0) emitSidecar('AstrolabeScripts/liquids.json', { liquids: boundLiquids(stageLiquids) });
    if (stageRoads.length > 0) emitSidecar('AstrolabeScripts/roads.json', { roads: stageRoads });
    if (stageAmbientZones.length > 0) emitSidecar('AstrolabeScripts/ambient-zones.json', { ambientZones: boundAmbientZones(stageAmbientZones) });

    for (const cell of cells.values()) {
      if (!cell.mutated || !cell.forkedBlockName) continue;
      const cleanBlock = stripNonDfuKeys(rdbBlockToJson(snapshotToRdbBlockData(cell.edited), cell.forkedBlockName, cell.bsaIndex, cell.bsaPosition));
      files.push(jsonFile(`WorldData/${cell.forkedBlockName}.json`, cleanBlock));
    }

    settleOrphans(cells, cellOutPath, ledger, diagnostics);
    const emittedCustomPaths = new Set<string>();
    for (const cell of customCells.values()) {
      if (!emittedCustomPaths.has(cell.outPath)) {
        emittedCustomPaths.add(cell.outPath);
        files.push(jsonFile(cell.outPath, stripNonDfuKeys(rdbBlockToJson(cell.block, cell.blockName))));
      }
    }
    if (!emittedCustomPaths.has(customBlockPath) && settleFallbackBlock(dfuBlock, customBlockPath, referenced.has(customBlockName), ledger, diagnostics)) {
      files.push(jsonFile(customBlockPath, stripNonDfuKeys(rdbBlockToJson(dfuBlock, customBlockName))));
    }
    files.push(...rmbBlocks.files());
    const stageLinksFile = stageLinks.file();
    if (stageLinksFile) { sidecars.push(stageLinksFile.path); files.push(stageLinksFile); }
    files.push(jsonFile('AstrolabeScripts/manifest.json', { format: 'astrolabe-runtime/1', target: 'dfu', stageName: doc.stage.name, locationName: projectDungeon.name, questFile, quest, sidecars }));
    files.push(await buildLiveHandoffManifest('dfu', doc, files));

    return {
      target: 'dfu',
      label: dfuTarget.label,
      files,
      diagnostics,
      ledger,
      summary: gatedSummary(summarizeLedger(inputs, ledger), gateEmittedBlocks(files, referenced, diagnostics)),
      manifest: { target: 'dfu', strictVanillaAllowlist: true, dfmodPackagerGenerated: false },
    };
  },
};
