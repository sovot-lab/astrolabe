// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createFlatTerrainData, encodeTerrainBlob, type DocNode } from '@astrolabe/core';
import { buildQuestJournalState } from '@astrolabe/simulation';
import { buildNpcDialogueTreeControls } from '../src/studio/panels/npcDialogueEditor.ts';
import { buildOverworldRoadsSection } from '../src/studio/panels/overworldRoadsPanel.ts';
import { renderWalkHud } from '../src/studio/panels/walkHud.ts';
import { buildStageGroundChunks } from '../src/studio/render/rmbMeshBuilder.ts';
import { createPanelHost } from './support/panelHost.ts';

describe('P2.3 client dialogue tree, Quest Journal, and overworld road panels', () => {
  it('renders NPC branching dialogue editor and appends new nodes', () => {
    const { host, store } = createPanelHost();
    const npc: DocNode = {
      id: 'npc-test',
      parentId: null,
      name: 'Warden',
      kind: 'flat',
      t: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'flat', textureArchive: 184, textureRecord: 2, npcProfile: { name: 'Warden', lines: ['Hi'] } }],
    };
    store.transact('add npc', (draft) => {
      draft.nodes[npc.id] = npc;
      draft.rootOrder.push(npc.id);
      draft.children[npc.id] = [];
    });

    const getLatest = () => {
      const f = store.activeDoc.nodes['npc-test']!.components.find((c) => c.kind === 'flat')!;
      return f.kind === 'flat' ? f.npcProfile! : { name: 'Warden', lines: ['Hi'] };
    };
    const updateNpc = (patch: Partial<ReturnType<typeof getLatest>>, msg: string) => {
      const cur = store.activeDoc.nodes['npc-test']!;
      store.updateNode('npc-test', {
        components: cur.components.map((c) => (c.kind === 'flat' ? { ...c, npcProfile: { ...getLatest(), ...patch } } : c)),
      }, msg);
    };

    const el = buildNpcDialogueTreeControls(host, getLatest, updateNpc);
    const addBtn = el.querySelector('#npc-add-dialogue-node-btn') as HTMLButtonElement;
    expect(addBtn).not.toBeNull();
    addBtn.click();
    expect(getLatest().dialogueNodes?.length).toBe(1);
    expect(getLatest().dialogueNodes?.[0]?.id).toBe('start');
  });

  it('renders Walk Mode active objective pill, Quest Journal, and dialogue choices overlay', () => {
    const { host, store } = createPanelHost();
    store.transact('add beat', (draft) => {
      draft.nodes['b1'] = {
        id: 'b1',
        parentId: null,
        name: 'Beat 1',
        kind: 'scenario',
        t: [0, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [{ kind: 'scenarioBeat', beatKind: 'objective', order: 1, title: 'Find Key', text: 'Search the hall.' }],
      };
      draft.rootOrder.push('b1');
      draft.children['b1'] = [];
    });

    const wrap = document.createElement('div');
    const hud = document.createElement('div');
    wrap.appendChild(hud);
    document.body.appendChild(wrap);

    const journal = buildQuestJournalState(store.activeDoc, new Set(), new Set());
    Object.assign(host.renderer, {
      walkMode: true,
      walkRuntime: {
        journalOpen: true,
        toggleJournal(open?: boolean) {
          this.journalOpen = open !== undefined ? Boolean(open) : !this.journalOpen;
          return this.journalOpen;
        },
        selectDialogueChoice: () => true,
        closeDialogue: () => undefined,
        ambientMixer: { getAudioSettings: () => ({ volume: 0.75, muted: false }), toggleMute: () => false, setMasterVolume: () => undefined },
        snapshotHud: () => ({
          flyMode: false,
          pointerLocked: false,
          grounded: true,
          keys: ['brass-key'],
          completedBeats: [],
          killedCount: 0,
          prompt: null,
          message: null,
          canSimulateKill: false,
          canSimulateTrigger: false,
          playerHp: 100,
          playerMaxHp: 100,
          questJournal: journal,
          activeDialogue: {
            npcNodeId: 'npc-1',
            npcName: 'Aldric',
            nodeId: 'root',
            text: 'Speak quickly.',
            choices: [
              { index: 0, label: 'Show key', available: true, endsConversation: false },
              { index: 1, label: 'Offer relic', available: false, lockedReason: 'Needs Relic', endsConversation: true },
            ],
          },
        }),
      },
    });

    renderWalkHud(host, hud, undefined, undefined, true);
    expect(hud.querySelector('#walk-objective-pill')?.textContent).toContain('Find Key');
    expect(wrap.querySelector('#walk-dialogue-overlay')?.hasAttribute('hidden')).toBe(false);
    expect(wrap.querySelectorAll('[data-dialogue-choice]').length).toBe(2);
    expect((wrap.querySelector('[data-dialogue-choice="1"]') as HTMLButtonElement).disabled).toBe(true);
    expect(wrap.querySelector('#walk-journal-panel')?.hasAttribute('hidden')).toBe(false);
    expect(wrap.querySelector('[data-journal-beat="b1"]')).not.toBeNull();
    wrap.remove();
  });

  it('adds road splines, bakes onto ALND land, blends foundation skirts, and emits road ribbon chunks', async () => {
    const { host, store } = createPanelHost();
    const data = createFlatTerrainData(33, 33, 2, 0);
    const hash = await store.blobs.put(encodeTerrainBlob(data));
    store.transactStage('enable land', (draft) => {
      draft.environment.ground = {
        mode: 'land',
        config: { terrainFile: 'terrain/main.alnd', gridX: 33, gridZ: 33, origin: [-32, -32], cellSize: 2, baseY: 0, splatPalette: [] },
        terrainBlobHash: hash,
      };
    });

    const sec = buildOverworldRoadsSection(host);
    (sec.querySelector('#add-road-spline-btn') as HTMLButtonElement).click();
    const roads = host.getStagesSnapshot().currentStage.environment.roads ?? [];
    expect(roads.length).toBe(1);

    const built = buildStageGroundChunks(
      store.activeDoc,
      host.getStagesSnapshot().currentStage.environment,
      () => null,
      (h) => store.blobs.get(h),
    );
    expect(built.chunks.some((c) => c.key.startsWith('road-spline:'))).toBe(true);

    const sec2 = buildOverworldRoadsSection(host);
    const bakeBtn = sec2.querySelector(`[data-bake-road="${roads[0]!.id}"]`) as HTMLButtonElement;
    expect(bakeBtn).not.toBeNull();
    bakeBtn.click();

    store.transact('add tower', (draft) => {
      draft.nodes['tower'] = {
        id: 'tower',
        parentId: null,
        name: 'Tower',
        kind: 'prim',
        t: [0, 3, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [{ kind: 'prim', shape: 'box', size: [6, 8, 6], textureArchive: 74, textureRecord: 2 }],
      };
      draft.rootOrder.push('tower');
      draft.children['tower'] = [];
    });
    host.selectedNodeId = 'tower';
    (sec2.querySelector('#blend-foundation-btn') as HTMLButtonElement).click();
    expect(host.getStagesSnapshot().currentStage.environment.ground.mode).toBe('land');
  });
});
