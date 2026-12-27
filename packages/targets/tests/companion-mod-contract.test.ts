import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createTwoRoomCryptFixture, migrateDocumentToV4,
  type AstrolabeProjectV4, type DocComponent, type ItemRequirementSpec, type StageAmbientZone, type StageLiquidPlane, type Vec3,
} from '@astrolabe/core';
import { dfuTarget, type CompileResult } from '@astrolabe/targets';
import { addNode, json } from './p1ExportHelper.ts';

const SCRIPTS = path.resolve(import.meta.dirname, '../../../dfu-runtime/Scripts');
const MODELS = 'AstrolabeManifestModels.cs';
const models = readFileSync(path.join(SCRIPTS, MODELS), 'utf8');
const readers = readdirSync(SCRIPTS).filter((f) => f.endsWith('.cs') && f !== MODELS).map((f) => readFileSync(path.join(SCRIPTS, f), 'utf8')).join('\n');

/** Class name to field name to field type, from the C# data classes. */
const classes = new Map<string, Map<string, string>>();
for (const block of models.split(/public (?:sealed |static )*class /).slice(1)) {
  const fields = new Map<string, string>();
  for (const m of block.matchAll(/^\s+public (\w+)(?:\[\])? (\w+)(?: = [^;]+)?;/gm)) fields.set(m[2]!, m[1]!);
  classes.set(/^\w+/.exec(block)![0], fields);
}

/** File name to the C# class that LoadSidecarWithRaw reads it into. */
const loaded = new Map([...readers.matchAll(/LoadSidecarWithRaw<(\w+)>\(scriptsDir, "([\w-]+\.json)"/g)].map((m) => [m[2]!, m[1]!]));

/** Vectors are read by the JSON helpers into a field of another name. */
const VECTOR_FIELDS: Record<string, string> = {
  position: 'parsedPosition', foePositions: 'parsedFoePositions', points: 'parsedPoints', halfExtents: 'parsedHalfExtents', center: 'parsedCenter',
  scale: 'parsedScale', size: 'parsedSize', t: 'parsedPosition', targetPosition: 'parsedTargetPosition', color: 'parsed(?:Fog)?Color',
};

/** Exported, but without effect in the game. dfu-runtime/README.md lists them under "What the Mod Ignores". */
const NOT_APPLIED = new Set([
  ...['actionFlag', 'triggerFlag', 'sourceBlockKey', 'targetBlockKey'].map((f) => `action-links.crossBlockActionLinks.${f}`),
  ...['ambient-sounds.ambientSounds.soundName', 'ambient-zones.ambientZones.falloffMeters', 'ambient-zones.ambientZones.fogOverride.excludeSky'],
  ...['aggroRadius', 'behavior', 'customTags', 'dropsGold', 'levelTier'].map((f) => `custom-encounters.encounters.${f}`),
  ...['damageElement', 'flowUv', 'fogColor', 'swimmable'].map((f) => `liquids.liquids.${f}`),
  'npcs.npcs.heightM',
  ...['bidirectional', 'buildingIndex', 'portalKind'].map((f) => `stage-links.portals.${f}`),
  ...['action.axis', 'action.flags', 'blockName'].map((f) => `triggers.triggers.${f}`),
]);

const ITEM: ItemRequirementSpec = {
  matchMode: 'template', itemId: 'x', itemGroup: 'Weapons', templateId: 117, familyId: 'longsword', material: 1, allowEnchanted: true, allowDamaged: true,
  allowQuestItems: true, consume: true, count: 1, label: 'Sword',
};

/** One of everything the companion mod handles, with every optional field set. */
function everything(): AstrolabeProjectV4 {
  const doc = createTwoRoomCryptFixture();
  const add = (id: string, t: Vec3, c: DocComponent) => addNode(doc, id, [c], t);
  add('route', [4, 0, 4], { kind: 'waypointPath', points: [[1, 0, 1], [5, 0, 1]], loop: true, waitSec: 1, speed: 2 });
  add('boss', [9, 0, 9], { kind: 'encounter', enemyId: 7, enemyName: 'Orc', count: 2, levelTier: 1, displayName: 'Chief', hp: 80, damageMin: 3, damageMax: 9, speed: 2, behavior: 'boss', respawn: true, dropsKeyId: 'brass', patrolPathId: 'route', customTags: ['a'] });
  add('door', [8, 0, 4], { kind: 'archRef', modelId: 55000, description: 'DOR' });
  add('big', [6, 0, 6], { kind: 'archRef', modelId: 41100 }).s = [2, 2, 2];
  add('drip', [4, 0, 4], { kind: 'ambientSound', soundIndex: 12, soundName: 'Drip', radius: 6, volume: 0.5, loop: true });
  add('plate', [4, 0, 4], { kind: 'trigger', shape: 'box', halfExtents: [1, 2, 3], radius: 4, action: { kind: 'trap', message: 'Click', magnitude: 5, duration: 2, targetNodeId: 'door' } });
  add('beat', [4, 0, 4], { kind: 'scenarioBeat', order: 9, beatKind: 'objective', title: 'T', text: 'x', targetNodeId: 'plate', requiredKeyId: 'brass' });
  add('rule', [4, 0, 4], {
    kind: 'scriptRule', triggerEvent: 'onInteract', sourceNodeId: 'door', conditionKeyId: 'brass', delaySec: 1, itemRequirement: ITEM,
    actions: [{ type: 'unlock', targetNodeId: 'door' }, { type: 'grantItem', value: 'x', itemSpec: ITEM }],
  });
  add('gate', [12, 0, 4], { kind: 'portalLink', portalKind: 'teleporter', targetStageId: 'stage-main', targetSpawnTag: 'default', bidirectional: false, lockKeyId: 'brass', buildingIndex: 0 });
  add('guide', [3, 0, 3], {
    kind: 'flat', textureArchive: 182, textureRecord: 1,
    npcProfile: {
      name: 'Guide', lines: ['Hello.'], routeNodeId: 'route', heightM: 2, yawDeg: 90,
      conditionalLines: [{ whenKeyId: 'brass', whenBeatId: 'beat', whenKilledId: 'boss', lines: ['Done.'] }],
      dialogueNodes: [{ id: 'a', text: 'Hi.', choices: [{ label: 'Trade', nextNodeId: 'a', whenKeyId: 'brass', whenBeatId: 'beat', whenItem: ITEM, takeItem: ITEM, grantItem: ITEM, grantKeyId: 'iron', completeBeatId: 'beat' }] }],
    },
  });
  const project = migrateDocumentToV4(doc);
  const { environment } = Object.values(project.stages)[0]!;
  const pool: StageLiquidPlane = { key: 'pool', name: 'Pool', kind: 'lava', t: [4, 0, 4], size: [2, 2], depth: 1, color: [1, 0.3, 0, 0.8], fogColor: [1, 0, 0], fogDensity: 0.1, damagePerSec: 5, damageElement: 'fire', flowUv: [0, 1], swimmable: true };
  const mist: StageAmbientZone = { key: 'mist', shape: 'box', center: [4, 1, 4], halfExtents: [3, 3, 3], radius: 3, falloffMeters: 1, musicTrack: 'song_02', ambientSound: 'wind', fogOverride: { mode: 'exp', color: [0.2, 0.3, 0.2], start: 0, end: 30, density: 0.05, excludeSky: false } };
  environment.liquids = [pool];
  environment.atmosphere.ambientZones = [mist];
  return project;
}

/** Every field of the exported JSON that the C# side does not declare, or declares and never uses. */
function unread(value: unknown, className: string, at: string, out: Set<string>): void {
  if (Array.isArray(value)) return value.forEach((v) => unread(v, className, at, out));
  if (value === null || typeof value !== 'object') return;
  const fields = classes.get(className);
  expect(fields, `${at}: no C# class ${className}`).toBeDefined();
  for (const [key, v] of Object.entries(value)) {
    const name = `${at}.${key}`;
    const vector = VECTOR_FIELDS[key];
    if (fields!.has(key)) {
      if (!new RegExp(`\\.${key}\\b`).test(readers)) out.add(name);
      if (classes.has(fields!.get(key)!)) unread(v, fields!.get(key)!, name, out);
    } else if (!vector || !models.includes(`"${key}"`) || !new RegExp(`\\.${vector}\\b`).test(readers)) out.add(name);
  }
}

describe('the companion mod reads what the DFU export writes', () => {
  const sidecarsOf = (res: CompileResult): string[] => json(res, 'AstrolabeScripts/manifest.json').sidecars;

  it('loads every sidecar the export lists', async () => {
    const names = sidecarsOf(await dfuTarget.compile(everything())).map((p) => path.posix.basename(p));
    expect(names.length).toBeGreaterThanOrEqual(11);
    expect(names.filter((n) => !loaded.has(n))).toEqual([]);
    expect([...loaded.keys()].filter((n) => !names.includes(n)), 'loaded but not covered by this document').toEqual([]);
  });

  it('uses every field of every sidecar', async () => {
    const res = await dfuTarget.compile(everything());
    const missing = new Set<string>();
    for (const file of sidecarsOf(res)) {
      const name = path.posix.basename(file);
      unread(json(res, file), loaded.get(name)!, name.replace('.json', ''), missing);
    }
    expect([...missing].filter((m) => !NOT_APPLIED.has(m)).sort()).toEqual([]);
    expect([...NOT_APPLIED].filter((m) => !missing.has(m)), 'listed as not applied, but the mod uses it').toEqual([]);
  });
});
