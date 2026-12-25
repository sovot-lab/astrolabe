import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { Window } from 'happy-dom';
import {
  createTwoRoomCryptFixture,
  ProjectStore,
  type DocNode,
  type EncounterComponent,
  type FlatComponent,
  type LightComponent,
  type LootComponent,
  type ScenarioBeatComponent,
  type ScriptRuleComponent,
  type TriggerComponent,
  type WaypointPathComponent,
} from '@astrolabe/core';
import { buildScenarioSections } from '../src/studio/panels/scenarioInspector.ts';
import { buildScenarioSections as reExportedBuildScenarioSections } from '../src/studio/panels/inspectorSections.ts';
import { buildMultiStageNodeSections } from '../src/studio/panels/stageInspectorSection.ts';
import { renderWalkHud } from '../src/studio/panels/walkHud.ts';
import { WalkPlaytestRuntime } from '../src/studio/walkPlaytest.ts';
import type { StudioPanelHost } from '../src/studio/panels/types.ts';

function withDom(run: (win: Window) => void): void {
  const win = new Window();
  const prevDoc = globalThis.document;
  globalThis.document = win.document as unknown as Document;
  try {
    run(win);
  } finally {
    globalThis.document = prevDoc;
    void win.close();
  }
}

function makeHost(store: ProjectStore) {
  let pendingPick: ((id: string) => void) | null = null;
  const invalidateScene = vi.fn();
  const render = vi.fn();
  const syncUi = vi.fn();
  const beginGesture = vi.fn();
  const endGesture = vi.fn();
  const setPatrolPreview = vi.fn();
  const walkRuntime = new WalkPlaytestRuntime();

  const host = {
    store,
    target: 'dfu',
    compileResult: null,
    patrolPreview: false,
    session: { readability: { lightingMode: 'lit' as const, overworldSurroundings: false } },
    renderer: {
      walkMode: true,
      walkRuntime,
      camera: { walkPos: [1, 1.65, 2] as [number, number, number] },
      invalidateScene,
      render,
      setPatrolPreview,
    },
    syncUi,
    beginGesture,
    endGesture,
    startTargetPick: (_label: string, onPicked: (nodeId: string) => void) => {
      pendingPick = onPicked;
    },
    getStagesSnapshot: () => ({
      entryStageId: 'stage-main',
      activeStageId: 'stage-main',
      stages: [],
      currentStage: { id: 'stage-main', name: 'Main', kind: 'dungeon' },
    }),
  } as unknown as StudioPanelHost;

  const resolvePick = (nodeId: string) => {
    const fn = pendingPick;
    pendingPick = null;
    if (!fn) throw new Error('No pending target pick registered');
    fn(nodeId);
  };

  return { host, invalidateScene, render, syncUi, beginGesture, endGesture, walkRuntime, resolvePick };
}

function addNode(store: ProjectStore, node: DocNode): DocNode {
  store.transact(`Add ${node.id}`, (draft) => {
    draft.nodes[node.id] = node;
    draft.rootOrder.push(node.id);
  });
  return store.activeDoc.nodes[node.id]!;
}

function fireChange(win: Window, el: HTMLElement | null, value?: string): void {
  if (!el) throw new Error('Expected element to exist');
  if (value !== undefined && 'value' in el) {
    (el as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = value;
  }
  el.dispatchEvent(new win.Event('change') as unknown as Event);
}

describe('Wave A structured inspectors, NPC conditional rules, and Walk combat HUD', () => {
  it('re-exports buildScenarioSections from inspectorSections.ts', () => {
    expect(reExportedBuildScenarioSections).toBe(buildScenarioSections);
  });

  it('edits all structured Script Rule Builder fields, multi-actions, reorder, remove, and 3D picks', () => {
    withDom((win) => {
      const store = new ProjectStore(createTwoRoomCryptFixture());
      const node = addNode(store, {
        id: 'rule-1',
        parentId: null,
        name: 'Shrine Rule',
        kind: 'script',
        t: [0, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'scriptRule',
            triggerEvent: 'onEnter',
            conditionKeyId: '',
            actions: [
              { type: 'message', value: 'First line' },
              { type: 'unlock', targetNodeId: 'door-a' },
            ],
          } satisfies ScriptRuleComponent,
        ],
      });

      const { host, resolvePick } = makeHost(store);
      const wrap = win.document.createElement('div') as unknown as HTMLElement;
      wrap.append(...buildScenarioSections(host, node));

      fireChange(win, wrap.querySelector('#script-event-select'), 'onKill');
      fireChange(win, wrap.querySelector('#script-condition-key-input'), 'iron_key');
      (wrap.querySelector('#script-pick-source-btn') as HTMLButtonElement).click();
      resolvePick('boss-1');

      const getRule = () =>
        store.activeDoc.nodes['rule-1']!.components.find((c) => c.kind === 'scriptRule') as ScriptRuleComponent;
      expect(getRule().triggerEvent).toBe('onKill');
      expect(getRule().conditionKeyId).toBe('iron_key');
      expect(getRule().sourceNodeId).toBe('boss-1');

      const rows = wrap.querySelectorAll('.script-action-row');
      expect(rows).toHaveLength(2);
      fireChange(win, rows[0]!.querySelector('.script-action-type') as HTMLElement, 'grantKey');
      fireChange(win, rows[0]!.querySelector('.script-action-value') as HTMLElement, 'vault_key');
      (rows[0]!.querySelector('.script-action-pick-target') as HTMLButtonElement).click();
      resolvePick('chest-1');

      expect(getRule().actions[0]).toEqual({
        type: 'grantKey',
        value: 'vault_key',
        targetNodeId: 'chest-1',
      });

      // Move action #2 up.
      (rows[1]!.querySelector('.script-action-up') as HTMLButtonElement).click();
      expect(getRule().actions[0]?.type).toBe('unlock');
      expect(getRule().actions[1]?.type).toBe('grantKey');

      // Append a new action.
      (wrap.querySelector('#script-add-action-btn') as HTMLButtonElement).click();
      expect(getRule().actions).toHaveLength(3);
      expect(getRule().actions[2]?.type).toBe('message');

      // Remove first action.
      const updatedWrap = win.document.createElement('div') as unknown as HTMLElement;
      updatedWrap.append(...buildScenarioSections(host, store.activeDoc.nodes['rule-1']!));
      (updatedWrap.querySelectorAll('.script-action-remove')[0] as HTMLButtonElement).click();
      expect(getRule().actions).toHaveLength(2);
      expect(getRule().actions[0]?.type).toBe('grantKey');
    });
  });

  it('edits all programmable Encounter fields including patrolPathId dropdown/custom, respawn, and customTags', () => {
    withDom((win) => {
      const store = new ProjectStore(createTwoRoomCryptFixture());
      addNode(store, {
        id: 'wp-patrol-1',
        parentId: null,
        name: 'Crypt Loop',
        kind: 'waypoint',
        t: [0, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          { kind: 'waypointPath', points: [[0, 0, 0], [4, 0, 0]], loop: true, waitSec: 1, speed: 2 } satisfies WaypointPathComponent,
        ],
      });
      const encNode = addNode(store, {
        id: 'enc-1',
        parentId: null,
        name: 'Crypt Warden',
        kind: 'encounter',
        t: [2, 0, 2],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'encounter',
            enemyId: 12,
            enemyName: 'Skeleton',
            count: 1,
            levelTier: 1,
            hp: 80,
          } satisfies EncounterComponent,
        ],
      });

      const { host } = makeHost(store);
      const wrap = win.document.createElement('div') as unknown as HTMLElement;
      wrap.append(...buildScenarioSections(host, encNode));

      fireChange(win, wrap.querySelector('#enc-display-name-input'), 'Relic Warden');
      fireChange(win, wrap.querySelector('#enc-enemy-name-input'), 'Ancient Lich');
      fireChange(win, wrap.querySelector('#enc-enemy-id-input'), '25');
      fireChange(win, wrap.querySelector('#enc-count-input'), '2');
      fireChange(win, wrap.querySelector('#enc-level-tier-input'), '4');
      fireChange(win, wrap.querySelector('#enc-hp-input'), '320');
      fireChange(win, wrap.querySelector('#enc-damage-min-input'), '10');
      fireChange(win, wrap.querySelector('#enc-damage-max-input'), '24');
      fireChange(win, wrap.querySelector('#enc-speed-input'), '3.6');
      fireChange(win, wrap.querySelector('#enc-behavior-select'), 'boss');
      fireChange(win, wrap.querySelector('#enc-drops-key-input'), 'obsidian_key');
      fireChange(win, wrap.querySelector('#enc-patrol-path-select'), 'wp-patrol-1');
      const respawn = wrap.querySelector('#enc-respawn-check') as HTMLInputElement;
      respawn.checked = true;
      respawn.dispatchEvent(new win.Event('change') as unknown as Event);
      fireChange(win, wrap.querySelector('#enc-custom-tags-input'), 'boss, undead, sanctum');

      const getEnc = () =>
        store.activeDoc.nodes['enc-1']!.components.find((c) => c.kind === 'encounter') as EncounterComponent;
      expect(getEnc()).toMatchObject({
        displayName: 'Relic Warden',
        enemyName: 'Ancient Lich',
        enemyId: 25,
        count: 2,
        levelTier: 4,
        hp: 320,
        damageMin: 10,
        damageMax: 24,
        speed: 3.6,
        behavior: 'boss',
        dropsKeyId: 'obsidian_key',
        patrolPathId: 'wp-patrol-1',
        respawn: true,
        customTags: ['boss', 'undead', 'sanctum'],
      });

      // Custom patrol ID path.
      fireChange(win, wrap.querySelector('#enc-patrol-path-select'), '__custom__');
      fireChange(win, wrap.querySelector('#enc-patrol-custom-input'), 'external-route-9');
      expect(getEnc().patrolPathId).toBe('external-route-9');
    });
  });

  it('edits Trigger, Light, Loot, Scenario Beat, and Waypoint Path inspectors with live invalidation', () => {
    withDom((win) => {
      const store = new ProjectStore(createTwoRoomCryptFixture());
      const node = addNode(store, {
        id: 'combo-1',
        parentId: null,
        name: 'Combo Node',
        kind: 'trigger',
        t: [0, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'trigger',
            shape: 'box',
            halfExtents: [1, 1, 1],
            radius: 2,
            action: { kind: 'message', message: 'Hi' },
          } satisfies TriggerComponent,
          { kind: 'light', radius: 8.5, color: '#f80' } satisfies LightComponent,
          { kind: 'loot', containerName: 'Iron Chest', lootTable: 'gold' } satisfies LootComponent,
          {
            kind: 'scenarioBeat',
            beatKind: 'objective',
            order: 1,
            title: 'Enter',
            text: 'Find the key',
          } satisfies ScenarioBeatComponent,
          {
            kind: 'waypointPath',
            points: [[0, 0, 0], [4, 0, 0], [4, 0, 4]],
            loop: true,
            waitSec: 0.5,
            speed: 2.0,
          } satisfies WaypointPathComponent,
        ],
      });

      const { host, invalidateScene, resolvePick } = makeHost(store);
      const wrap = win.document.createElement('div') as unknown as HTMLElement;
      wrap.append(...buildScenarioSections(host, node));

      // Trigger edits.
      fireChange(win, wrap.querySelector('#trigger-half-x'), '3.5');
      fireChange(win, wrap.querySelector('#trigger-shape-select'), 'sphere');
      fireChange(win, wrap.querySelector('#trigger-radius-input'), '5.25');
      fireChange(win, wrap.querySelector('#trigger-action-kind-select'), 'door');
      fireChange(win, wrap.querySelector('#trigger-message-input'), 'Gate opens');
      (wrap.querySelector('#trigger-pick-target-btn') as HTMLButtonElement).click();
      resolvePick('gate-1');
      const trig = store.activeDoc.nodes['combo-1']!.components.find((c) => c.kind === 'trigger') as TriggerComponent;
      expect(trig.shape).toBe('sphere');
      expect(trig.halfExtents[0]).toBe(3.5);
      expect(trig.radius).toBe(5.25);
      expect(trig.action.kind).toBe('door');
      expect(trig.action.targetNodeId).toBe('gate-1');
      expect(trig.action.message).toBe('Gate opens');

      // Light edits.
      const colorIn = wrap.querySelector('#light-color-input') as HTMLInputElement;
      expect(colorIn.value).toBe('#ff8800');
      const slider = wrap.querySelector('#light-radius-slider') as HTMLInputElement;
      slider.value = '14.5';
      slider.dispatchEvent(new win.Event('input') as unknown as Event);
      fireChange(win, wrap.querySelector('#light-color-input'), '#33aaff');
      const light = store.activeDoc.nodes['combo-1']!.components.find((c) => c.kind === 'light') as LightComponent;
      expect(light.radius).toBe(14.5);
      expect(light.color).toBe('#33aaff');
      expect(invalidateScene).toHaveBeenCalled();

      // Loot edits.
      fireChange(win, wrap.querySelector('#loot-container-name-input'), 'Gilded Reliquary');
      fireChange(win, wrap.querySelector('#loot-table-select'), 'artifact');
      fireChange(win, wrap.querySelector('#loot-lock-level-input'), '3');
      fireChange(win, wrap.querySelector('#loot-key-id-input'), 'silver_key');
      fireChange(win, wrap.querySelector('#loot-grants-key-input'), 'crypt_key');
      const loot = store.activeDoc.nodes['combo-1']!.components.find((c) => c.kind === 'loot') as LootComponent;
      expect(loot).toMatchObject({
        containerName: 'Gilded Reliquary',
        lootTable: 'artifact',
        lockLevel: 3,
        keyId: 'silver_key',
        grantsKeyId: 'crypt_key',
      });

      // Beat edits.
      fireChange(win, wrap.querySelector('#beat-kind-select'), 'bossDefeat');
      fireChange(win, wrap.querySelector('#beat-order-input'), '4');
      fireChange(win, wrap.querySelector('#beat-required-key-input'), 'crypt_key');
      (wrap.querySelector('#beat-pick-target-btn') as HTMLButtonElement).click();
      resolvePick('boss-1');
      const beat = store.activeDoc.nodes['combo-1']!.components.find((c) => c.kind === 'scenarioBeat') as ScenarioBeatComponent;
      expect(beat.beatKind).toBe('bossDefeat');
      expect(beat.order).toBe(4);
      expect(beat.requiredKeyId).toBe('crypt_key');
      expect(beat.targetNodeId).toBe('boss-1');

      // Waypoint edits.
      fireChange(win, wrap.querySelector('#wp-wait-sec-input'), '2.5');
      const ptRows = wrap.querySelectorAll('.wp-point-row');
      expect(ptRows).toHaveLength(3);
      fireChange(win, ptRows[1]!.querySelector('input[data-axis="x"]') as HTMLElement, '9.5');
      (ptRows[2]!.querySelector('button') as HTMLButtonElement).click(); // Move #3 up.
      const getWp = () =>
        store.activeDoc.nodes['combo-1']!.components.find((c) => c.kind === 'waypointPath') as WaypointPathComponent;
      expect(getWp().waitSec).toBe(2.5);
      expect(getWp().points[1]).toEqual([4, 0, 4]);
      expect(getWp().points[2]).toEqual([9.5, 0, 0]);
      (ptRows[0]!.querySelector('.danger-btn') as HTMLButtonElement).click();
      expect(getWp().points).toHaveLength(2);
    });
  });

  it('edits NPC routeNodeId, heightM, yawDeg, and conditionalLines rules', () => {
    withDom((win) => {
      const store = new ProjectStore(createTwoRoomCryptFixture());
      addNode(store, {
        id: 'route-1',
        parentId: null,
        name: 'Guard Route',
        kind: 'waypoint',
        t: [0, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          { kind: 'waypointPath', points: [[0, 0, 0], [3, 0, 0]], loop: true, waitSec: 0, speed: 1.5 } satisfies WaypointPathComponent,
        ],
      });
      const npcNode = addNode(store, {
        id: 'npc-1',
        parentId: null,
        name: 'Archivist',
        kind: 'flat',
        t: [0, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'flat',
            textureArchive: 178,
            textureRecord: 0,
            npcProfile: {
              name: 'Brother Aldric',
              lines: ['Welcome to the crypt.'],
            },
          } satisfies FlatComponent,
        ],
      });

      const { host } = makeHost(store);
      const wrap = win.document.createElement('div') as unknown as HTMLElement;
      wrap.append(...buildMultiStageNodeSections(host, npcNode));

      fireChange(win, wrap.querySelector('#npc-route-select'), 'route-1');
      fireChange(win, wrap.querySelector('#npc-height-input'), '2.1');
      fireChange(win, wrap.querySelector('#npc-yaw-input'), '90');
      (wrap.querySelector('#npc-add-cond-rule-btn') as HTMLButtonElement).click();

      const getProf = () =>
        (store.activeDoc.nodes['npc-1']!.components.find((c) => c.kind === 'flat') as FlatComponent).npcProfile!;
      expect(getProf().routeNodeId).toBe('route-1');
      expect(getProf().heightM).toBe(2.1);
      expect(getProf().yawDeg).toBe(90);
      expect(getProf().conditionalLines).toHaveLength(1);

      const rerendered = win.document.createElement('div') as unknown as HTMLElement;
      rerendered.append(...buildMultiStageNodeSections(host, store.activeDoc.nodes['npc-1']!));
      fireChange(win, rerendered.querySelector('.npc-cond-key'), 'sanctum_key');
      fireChange(win, rerendered.querySelector('.npc-cond-beat'), 'beat-2');
      fireChange(win, rerendered.querySelector('.npc-cond-killed'), 'boss-1');
      fireChange(win, rerendered.querySelector('.npc-cond-lines'), 'You found the key.\nThe seal breaks.');
      expect(getProf().conditionalLines?.[0]).toEqual({
        whenKeyId: 'sanctum_key',
        whenBeatId: 'beat-2',
        whenKilledId: 'boss-1',
        lines: ['You found the key.', 'The seal breaks.'],
      });

      (rerendered.querySelector('.npc-cond-remove') as HTMLButtonElement).click();
      expect(getProf().conditionalLines).toBeUndefined();
    });
  });

  it('renders Walk HUD combat chips and Attack [X] button delegating to WalkPlaytestRuntime.attack', () => {
    withDom((win) => {
      const store = new ProjectStore(createTwoRoomCryptFixture());
      const { host, walkRuntime, render } = makeHost(store);

      const attackSpy = vi.spyOn(walkRuntime.sim, 'attackNearestEncounter').mockReturnValue({
        ok: true,
        nodeId: 'enc-1',
        enemyName: 'Skeleton',
        remainingHp: 55,
        killed: false,
      });
      vi.spyOn(walkRuntime.sim, 'snapshotHud').mockReturnValue({
        flyMode: false,
        pointerLocked: false,
        keys: [],
        completedBeats: [],
        killedCount: 0,
        prompt: null,
        message: 'Hit Skeleton for 25 damage.',
        canSimulateKill: true,
        canSimulateTrigger: false,
        playerHp: 85,
        playerMaxHp: 100,
        activeCombatant: {
          nodeId: 'enc-1',
          name: 'Skeleton',
          hp: 55,
          maxHp: 80,
          behavior: 'guard',
        },
        canAttack: true,
      });

      const hudEl = win.document.createElement('div') as unknown as HTMLElement;
      renderWalkHud(host, hudEl, undefined, undefined, true);

      expect(hudEl.querySelector('#walk-player-hp')?.textContent).toBe('HP 85/100');
      expect(hudEl.querySelector('#walk-combatant-hp')?.textContent).toBe('Skeleton 55/80');
      const attackBtn = hudEl.querySelector('#walk-attack-btn') as HTMLButtonElement;
      expect(attackBtn).not.toBeNull();
      expect(attackBtn.disabled).toBe(false);
      expect(attackBtn.textContent).toBe('Attack [X]');

      attackBtn.click();
      expect(attackSpy).toHaveBeenCalledWith(store.activeDoc, [1, 1.65, 2]);
      expect(render).toHaveBeenCalled();

      // Verify direct WalkPlaytestRuntime.attack fallback uses tracked eye position.
      walkRuntime.evaluateTriggersAndInteractables(store.activeDoc, [5, 1.65, 6]);
      walkRuntime.attack(store.activeDoc);
      expect(attackSpy).toHaveBeenLastCalledWith(store.activeDoc, [5, 1.65, 6]);
    });
  });

  it('contains zero innerHTML references across edited Wave A UI modules', () => {
    const base = path.resolve(__dirname, '../src/studio');
    for (const rel of [
      'panels/scenarioInspector.ts',
      'panels/inspectorSections.ts',
      'panels/stageInspectorSection.ts',
      'panels/inspectorPanel.ts',
      'panels/walkHud.ts',
      'walkPlaytest.ts',
      'app/keyboardController.ts',
    ]) {
      const content = fs.readFileSync(path.join(base, rel), 'utf8');
      expect(content, `Forbidden innerHTML in ${rel}`).not.toMatch(/\binnerHTML\b/);
    }
  });
});
