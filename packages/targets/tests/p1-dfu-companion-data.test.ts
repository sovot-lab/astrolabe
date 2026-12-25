import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, migrateDocumentToV4, type DocComponent } from '@astrolabe/core';
import { dfuTarget } from '@astrolabe/targets';
import { addNode, json, objects } from './p1ExportHelper.ts';

const DOOR = { kind: 'archRef', modelId: 55000, description: 'DOR' } as DocComponent;
const rule = (over: Record<string, unknown>) => ({ kind: 'scriptRule', triggerEvent: 'onInteract', actions: [], ...over }) as unknown as DocComponent;
const trigger = (action: Record<string, unknown>, over: Record<string, unknown> = {}) =>
  ({ kind: 'trigger', shape: 'box', halfExtents: [1, 2, 3], radius: 4, action, ...over }) as unknown as DocComponent;

describe('DFU companion data', () => {
  it('writes a binding for every node a rule or trigger names', async () => {
    const doc = createTwoRoomCryptFixture();
    addNode(doc, 'door-1', [DOOR], [8, 0, 4]);
    addNode(doc, 'door-2', [DOOR], [9, 0, 4]);
    addNode(doc, 'lever-1', [{ kind: 'archRef', modelId: 61027 } as DocComponent], [6, 1, 4]);
    addNode(doc, 'plate', [trigger({ kind: 'door', targetNodeId: 'door-2' })]);
    addNode(doc, 'rule', [rule({ sourceNodeId: 'lever-1', actions: [{ type: 'unlock', targetNodeId: 'door-1' }] })]);
    const { bindings } = json(await dfuTarget.compile(doc), 'AstrolabeScripts/bindings.json');
    const byId = new Map<string, any>(bindings.map((b: any) => [b.nodeId, b]));
    expect(byId.get('door-1')).toMatchObject({ position: [8, 0, 4], modelId: 55000 });
    expect(byId.get('door-2')).toMatchObject({ position: [9, 0, 4], modelId: 55000 });
    expect(byId.get('lever-1')).toMatchObject({ position: [6, 1, 4], modelId: 61027 });
  });

  it('writes the volume of a trigger and the key a beat asks for', async () => {
    const doc = createTwoRoomCryptFixture();
    addNode(doc, 'plate', [trigger({ kind: 'message', message: 'Click' })]);
    addNode(doc, 'beat', [{ kind: 'scenarioBeat', order: 9, beatKind: 'objective', title: 'T', text: 'x', targetNodeId: 'plate', requiredKeyId: 'brass' } as unknown as DocComponent]);
    const res = await dfuTarget.compile(doc);
    const row = json(res, 'AstrolabeScripts/triggers.json').triggers.find((t: any) => t.nodeId === 'plate');
    expect(row).toMatchObject({ shape: 'box', halfExtents: [1, 2, 3], radius: 4, requiredKeyId: 'brass' });
    expect(json(res, 'AstrolabeScripts/manifest.json').sidecars).toContain('AstrolabeScripts/triggers.json');
  });

  it('exports a plain encounter to the companion when a rule or NPC line names it', async () => {
    const doc = createTwoRoomCryptFixture();
    const foe = { kind: 'encounter', enemyId: 7, enemyName: 'Orc', count: 2, levelTier: 1 } as DocComponent;
    addNode(doc, 'plain', [foe]);
    addNode(doc, 'named', [foe]);
    addNode(doc, 'rule', [rule({ triggerEvent: 'onKill', sourceNodeId: 'named', actions: [{ type: 'message', value: 'Down.' }] })]);
    // With a quest, every encounter goes to the companion, which counts its kills.
    doc.authoringMode = 'dungeonOnly';
    const ids = json(await dfuTarget.compile(doc), 'AstrolabeScripts/custom-encounters.json').encounters.map((e: any) => e.nodeId);
    expect(ids).toContain('named');
    expect(ids).not.toContain('plain');
  });

  it('keeps a scaled model as its own object with an action value DFU ignores', async () => {
    const doc = createTwoRoomCryptFixture();
    addNode(doc, 'big', [{ kind: 'archRef', modelId: 41100 } as DocComponent]).s = [2, 2, 2];
    addNode(doc, 'plain', [{ kind: 'archRef', modelId: 41101 } as DocComponent], [6, 0, 6]);
    const flags = objects(await dfuTarget.compile(doc)).filter((o) => o.Type === 'Model').map((o) => o.Resources.ModelResource.ActionResource.Flags);
    expect(flags.filter((f) => f === 0x7f)).toHaveLength(1);
    expect(flags).toContain(0);
  });

  it('names the installed location in the manifest', async () => {
    const res = await dfuTarget.compile(createTwoRoomCryptFixture());
    const location = json(res, /^WorldData\/locationnew-dfu-.*\.json$/);
    expect(json(res, 'AstrolabeScripts/manifest.json').locationName).toBe(location.Name);
  });

  it('resolves a zone sound name to its sound index', async () => {
    const project = migrateDocumentToV4(createTwoRoomCryptFixture());
    const stage = project.stages[project.entryStageId]!;
    stage.environment.atmosphere.ambientZones = [
      { key: 'a', shape: 'sphere', center: [0, 0, 0], halfExtents: [1, 1, 1], radius: 3, falloffMeters: 1, ambientSound: 'crypt-drip' },
      { key: 'b', shape: 'sphere', center: [0, 0, 0], halfExtents: [1, 1, 1], radius: 3, falloffMeters: 1, ambientSound: 'no such sound' },
    ];
    const zones = json(await dfuTarget.compile(project), 'AstrolabeScripts/ambient-zones.json').ambientZones;
    expect(zones[0].ambientSoundIndex).toBe(330);
    expect(zones[1]).not.toHaveProperty('ambientSoundIndex');
  });
});
