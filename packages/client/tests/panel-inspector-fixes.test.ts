// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocComponent, DocNode } from '@astrolabe/core';
import type { AstrolabeV2Shell } from '../src/studio/app/shell.ts';
import { AssetSource } from '../src/studio/assetSource.ts';
import { click, makeShell } from './support/shellHarness.ts';

const $ = <T extends HTMLElement = HTMLInputElement>(q: string): T => document.querySelector(q) as unknown as T;
const $$ = <T extends HTMLElement = HTMLInputElement>(q: string): T[] => [...document.querySelectorAll(q)] as unknown as T[];

function fire(el: HTMLElement, value: string, event: 'input' | 'change' = 'change'): void {
  (el as HTMLInputElement).value = value;
  el.dispatchEvent(new Event(event, { bubbles: true }));
}

function addNode(shell: AstrolabeV2Shell, id: string, components: DocComponent[], t: [number, number, number] = [0, 0, 0]): void {
  shell.store.addNode({ id, parentId: null, name: id, kind: 'prop', t, r: [0, 0, 0], s: [1, 1, 1], components } as unknown as DocNode);
}

function show(shell: AstrolabeV2Shell, ...ids: string[]): void {
  shell.inspectorOpen = true;
  shell.inspectorTab = 'props';
  shell.selectNodes(ids);
  shell.syncUi();
}

const node = (shell: AstrolabeV2Shell, id: string): DocNode => shell.store.activeDoc.nodes[id]!;
// Component fields are read loosely; each assertion names the fields it checks.
const comp = (shell: AstrolabeV2Shell, id: string, kind: DocComponent['kind']): any =>
  node(shell, id).components.find((c) => c.kind === kind);

const prim: DocComponent = { kind: 'prim', shape: 'box', size: [1, 1, 1], textureArchive: 74, textureRecord: 2 };
const enc: DocComponent = { kind: 'encounter', enemyId: 15, enemyName: 'Skeleton', count: 1, levelTier: 9, hp: 95, behavior: 'patrol' };

// The harness canvas cannot hold a decoded thumbnail, and renders that finish after a test still ask for one.
AssetSource.prototype.getTextureThumbnailUrl = async () => '';

beforeEach(() => localStorage.clear());

describe('slider drags', () => {
  async function lamp(): Promise<AstrolabeV2Shell> {
    const shell = await makeShell();
    addNode(shell, 'lamp', [{ kind: 'light', radius: 8, color: '#111111' }]);
    show(shell, 'lamp');
    return shell;
  }
  const recompiles = (shell: AstrolabeV2Shell) => vi.spyOn(shell as unknown as { recompile: () => Promise<void> }, 'recompile');

  it('opens no gesture on a press that moves nothing', async () => {
    const shell = await lamp();
    const spy = recompiles(shell);
    $('#light-radius-slider').dispatchEvent(new Event('pointerdown', { bubbles: true }));
    shell.syncUi();
    shell.store.updateNode('lamp', { name: 'after' }, 'Rename');
    expect(spy).toHaveBeenCalled();
  });

  it.each([
    ['the panel is rebuilt', (shell: AstrolabeV2Shell) => shell.syncUi()],
    ['the inspector closes', (shell: AstrolabeV2Shell) => { shell.inspectorOpen = false; shell.syncUi(); }],
    ['the pointer is canceled', () => $('#light-radius-slider').dispatchEvent(new Event('pointercancel', { bubbles: true }))],
    ['the window loses focus', () => window.dispatchEvent(new Event('blur'))],
  ])('ends the gesture as one undo step when %s', async (_name, leave) => {
    const shell = await lamp();
    for (const v of ['9', '10', '11']) fire($('#light-radius-slider'), v, 'input');
    const spy = recompiles(shell);
    leave(shell);
    expect(spy).toHaveBeenCalled();
    shell.store.undo();
    expect(comp(shell, 'lamp', 'light').radius).toBe(8);
  });
});

describe('number fields left blank', () => {
  it('keeps the previous encounter, position, and waypoint values', async () => {
    const shell = await makeShell();
    addNode(shell, 'foe', [enc], [5, 0, 6]);
    show(shell, 'foe');
    const history = shell.store.getHistoryEntries().length;
    for (const q of ['#enc-hp-input', '#enc-enemy-id-input', 'label[title="Position X (m)"] input']) fire($(q), '');
    expect(comp(shell, 'foe', 'encounter')).toMatchObject({ hp: 95, enemyId: 15 });
    expect(node(shell, 'foe').t).toEqual([5, 0, 6]);
    expect($('#enc-hp-input').value).toBe('95');
    expect(shell.store.getHistoryEntries()).toHaveLength(history);

    addNode(shell, 'path', [{ kind: 'waypointPath', points: [[3, 0, 4], [5, 0, 4]], loop: true, waitSec: 0, speed: 2 }]);
    show(shell, 'path');
    fire($('.wp-point-row input[data-axis="x"]'), '');
    expect(comp(shell, 'path', 'waypointPath').points[0]).toEqual([3, 0, 4]);
  });

  it('keeps the marker byte, the face scale, and the sound id', async () => {
    const shell = await makeShell();
    addNode(shell, 'marker', [{ kind: 'flat', textureArchive: 199, textureRecord: 11, magnitude: 7 }]);
    show(shell, 'marker');
    fire($('#classic-199-mag-input'), '');
    expect(comp(shell, 'marker', 'flat').magnitude).toBe(7);

    addNode(shell, 'hum', [{ kind: 'ambientSound', soundIndex: 5, radius: 14, volume: 0.5, loop: true }]);
    show(shell, 'hum');
    fire($('#ambient-sound-id'), '');
    fire($('#ambient-sound-volume-input'), '');
    expect(comp(shell, 'hum', 'ambientSound')).toMatchObject({ soundIndex: 5, volume: 0.5 });
  });
});

describe('two edits on one built panel', () => {
  it('keeps both face scales', async () => {
    const shell = await makeShell();
    addNode(shell, 'crate', [prim]);
    shell.renderer.subSelect = 'face';
    show(shell, 'crate');
    const u = $('#face-uv-scale-u');
    const v = $('#face-uv-scale-v');
    fire(u, '3');
    fire(v, '5');
    expect(comp(shell, 'crate', 'prim').faceUvs[shell.renderer.selectedFaceIndex].scale).toEqual([3, 5]);
  });

  it('applies the last typed position', async () => {
    const shell = await makeShell();
    addNode(shell, 'crate', [prim]);
    show(shell, 'crate');
    const x = $('label[title="Position X (m)"] input');
    fire(x, '5');
    fire(x, '6');
    expect(node(shell, 'crate').t[0]).toBe(6);
  });

  it('keeps both classic marker fields', async () => {
    const shell = await makeShell();
    addNode(shell, 'marker', [{ kind: 'flat', textureArchive: 199, textureRecord: 11 }]);
    show(shell, 'marker');
    const mag = $('#classic-199-mag-input');
    const action = $('#classic-199-action-input');
    fire(mag, '4');
    fire(action, '9');
    expect(comp(shell, 'marker', 'flat')).toMatchObject({ magnitude: 4, action: 9 });
  });

  it('keeps both item rule fields', async () => {
    const shell = await makeShell();
    addNode(shell, 'rule', [{ kind: 'scriptRule', triggerEvent: 'onEnter', actions: [], itemRequirement: { matchMode: 'template', templateId: 120, itemGroup: 'Weapons' } }]);
    show(shell, 'rule');
    const count = $('#item-count-input');
    const enchanted = $('#item-allow-enchanted');
    fire(count, '3');
    enchanted.checked = true;
    enchanted.dispatchEvent(new Event('change', { bubbles: true }));
    expect(comp(shell, 'rule', 'scriptRule').itemRequirement).toMatchObject({ count: 3, allowEnchanted: true });
  });
});

describe('classic marker limits', () => {
  it('clamps one-byte fields on edit and shows a larger saved value', async () => {
    const shell = await makeShell();
    addNode(shell, 'marker', [{ kind: 'flat', textureArchive: 199, textureRecord: 11, magnitude: 300 }]);
    show(shell, 'marker');
    expect($('#classic-199-mag-input').value).toBe('300');
    expect(comp(shell, 'marker', 'flat').magnitude).toBe(300);
    for (const id of ['mag', 'sound', 'action']) fire($(`#classic-199-${id}-input`), '999');
    fire($('#classic-199-flags-input'), '70000');
    expect(comp(shell, 'marker', 'flat')).toMatchObject({ magnitude: 255, soundIndex: 255, action: 255, flags: 65535 });
  });
});

describe('stage and portal', () => {
  it('records a rename as one undo step', async () => {
    const shell = await makeShell();
    shell.inspectorOpen = true;
    shell.selectNodes([]);
    shell.syncUi();
    const before = shell.store.currentStage.name;
    fire($('[data-accordion-id="stage-env"] input[type="text"]'), 'Undercroft');
    expect(shell.store.currentStage.name).toBe('Undercroft');
    shell.store.undo();
    expect(shell.store.currentStage.name).toBe(before);
  });

  it('shows a deleted portal target as missing', async () => {
    const shell = await makeShell();
    addNode(shell, 'door', [{ kind: 'portalLink', targetStageId: 'gone', portalKind: 'gate' }]);
    show(shell, 'door');
    const select = $<HTMLSelectElement>('#portal-target-stage-select');
    expect(select.value).toBe('gone');
    expect(select.options[select.selectedIndex]!.textContent).toBe('Missing stage (gone)');
  });
});

describe('the Player Start preset', () => {
  it('moves the starting flag in one undo step', async () => {
    const shell = await makeShell();
    const starts = () => Object.values(shell.store.activeDoc.nodes)
      .filter((n) => n.components.some((c) => c.kind === 'spawn' && c.isStarting)).map((n) => n.id);
    const before = starts();
    expect(before).toHaveLength(1);
    shell.libraryOpen = true;
    shell.libraryTab = 'scenario';
    shell.syncUi();
    $('[data-scenario-preset="marker-spawn"]').click();
    (shell as unknown as { handlePlaceAtPoint: (p: number[], keep: boolean) => void }).handlePlaceAtPoint([2, 0, 2], false);
    expect(starts()).toHaveLength(1);
    expect(starts()).not.toEqual(before);
    shell.store.undo();
    expect(starts()).toEqual(before);
  });
});

describe('imported mesh texture', () => {
  it('keeps record 0 when Marble is switched to Custom', async () => {
    const shell = await makeShell();
    addNode(shell, 'mesh', [{ kind: 'poimMesh', assetHash: 'a'.repeat(64), physicsShape: 'box' }]);
    show(shell, 'mesh');
    const preset = $<HTMLSelectElement>('#poim-tex-preset-select');
    fire(preset, '19:0');
    fire(preset, 'custom');
    expect(comp(shell, 'mesh', 'poimMesh').materialOverrides[0]).toMatchObject({ textureArchive: 19, textureRecord: 0 });
  });
});

describe('drawer scroll', () => {
  it('stays on a refresh and starts at the top for another selection', async () => {
    const shell = await makeShell();
    addNode(shell, 'a', [prim]);
    addNode(shell, 'b', [prim]);
    show(shell, 'a');
    const body = () => $('[data-accordion-id="transform"]').closest<HTMLElement>('.drawer-body')!;
    body().scrollTop = 200;
    shell.syncUi();
    expect(body().scrollTop).toBe(200);
    show(shell, 'b');
    expect(body().scrollTop).toBe(0);
  });

  it('keeps the library position until the tab changes', async () => {
    const shell = await makeShell();
    shell.inspectorOpen = false;
    shell.libraryOpen = true;
    shell.libraryTab = 'scenario';
    shell.syncUi();
    const body = () => $('[data-lib-tab="kits"]').parentElement!.parentElement!.querySelector<HTMLElement>('.drawer-body')!;
    body().scrollTop = 120;
    shell.syncUi();
    expect(body().scrollTop).toBe(120);
    $('[data-lib-tab="kits"]').click();
    expect(body().scrollTop).toBe(0);
  });
});

describe('sound picker filter', () => {
  it('selects nothing when the stored sound is filtered out', async () => {
    const shell = await makeShell();
    addNode(shell, 'hum', [{ kind: 'ambientSound', soundIndex: 5, radius: 14, volume: 0.5, loop: true }]);
    show(shell, 'hum');
    fire($('#ambient-sound-search'), 'door', 'input');
    const select = $<HTMLSelectElement>('#ambient-sound-select');
    expect(select.options.length).toBeGreaterThan(0);
    expect(select.selectedIndex).toBe(-1);
  });
});

describe('dialogue node ids', () => {
  async function tree(): Promise<AstrolabeV2Shell> {
    const shell = await makeShell();
    addNode(shell, 'npc', [{ kind: 'flat', textureArchive: 184, textureRecord: 0, npcProfile: { name: 'N', lines: [], dialogueNodes: [
      { id: 'a', text: '', choices: [{ label: 'go', nextNodeId: 'b' }] },
      { id: 'b', text: '', choices: [] },
    ] } }]);
    show(shell, 'npc');
    return shell;
  }
  const nodes = (shell: AstrolabeV2Shell) => comp(shell, 'npc', 'flat').npcProfile.dialogueNodes;

  it('rejects an id another node uses', async () => {
    const shell = await tree();
    fire($$('.npc-tree-id-input')[0]!, 'b');
    expect(nodes(shell).map((n: { id: string }) => n.id)).toEqual(['a', 'b']);
    expect($$('.npc-tree-id-input')[0]!.value).toBe('a');
    expect(document.body.textContent).toContain("already uses the ID 'b'");
  });

  it('clears choices that led to a removed node', async () => {
    const shell = await tree();
    $$<HTMLButtonElement>('.npc-tree-card-head button')[1]!.click();
    expect(nodes(shell)).toHaveLength(1);
    expect(nodes(shell)[0].choices[0].nextNodeId).toBeUndefined();
  });
});

describe('batch apply', () => {
  async function pair(): Promise<AstrolabeV2Shell> {
    const shell = await makeShell();
    const sound = (volume: number): DocComponent => ({ kind: 'ambientSound', soundIndex: 3, radius: 14, volume, loop: true });
    addNode(shell, 'one', [enc, sound(0.9)]);
    addNode(shell, 'two', [{ ...enc, levelTier: 4 } as DocComponent, sound(0.4)]);
    show(shell, 'one', 'two');
    return shell;
  }

  it('shows differing values as mixed and writes only the changed field', async () => {
    const shell = await pair();
    expect($('#batch-encounter-tier').value).toBe('');
    expect($('#batch-encounter-tier').placeholder).toBe('mixed');
    fire($('#batch-encounter-behavior'), 'boss');
    click('batch-apply-encounter-btn');
    expect(comp(shell, 'one', 'encounter')).toMatchObject({ behavior: 'boss', levelTier: 9 });
    expect(comp(shell, 'two', 'encounter')).toMatchObject({ behavior: 'boss', levelTier: 4 });
  });

  it('treats a blank volume as unchanged', async () => {
    const shell = await pair();
    $('#batch-sound-radius').value = '22';
    $('#batch-sound-volume').value = '';
    click('batch-apply-sound-btn');
    expect(comp(shell, 'one', 'ambientSound')).toMatchObject({ radius: 22, volume: 0.9 });
    expect(comp(shell, 'two', 'ambientSound')).toMatchObject({ radius: 22, volume: 0.4 });
  });
});

describe('the new kit name', () => {
  it('survives selecting the nodes to save', async () => {
    const shell = await makeShell();
    shell.libraryOpen = true;
    shell.libraryTab = 'kits';
    shell.syncUi();
    fire($('#kit-name-input'), 'typed name', 'input');
    addNode(shell, 'a', []);
    shell.selectNodes(['a']);
    shell.syncUi();
    expect($('#kit-name-input').value).toBe('typed name');
  });
});

describe('the output preview', () => {
  function withFile(shell: AstrolabeV2Shell, bytes: number[] | null): void {
    const files = bytes ? [{ path: 'out.bin', mime: 'application/octet-stream', bytes: new Uint8Array(bytes) }] : [];
    shell.compileResult = { ...shell.compileResult!, files, ledger: [] };
    shell.syncUi();
  }

  it('closes when its file is no longer produced', async () => {
    const shell = await makeShell();
    await vi.waitFor(() => expect(shell.compileResult).not.toBeNull());
    withFile(shell, [65]);
    shell.openArtifactPreview('out.bin');
    withFile(shell, null);
    expect(shell.artifactPreviewPath).toBeNull();
  });

  it.each([[[0xff, 0xfe, 0x00, 0x81, 0x90]], [[65, 0, 66]]])('shows a placeholder for binary bytes %j', async (bytes) => {
    const shell = await makeShell();
    await vi.waitFor(() => expect(shell.compileResult).not.toBeNull());
    withFile(shell, bytes);
    shell.openArtifactPreview('out.bin');
    expect($('#artifact-preview-pre').textContent).toBe(`[Binary payload: ${bytes.length} bytes]`);
    expect($<HTMLButtonElement>('#artifact-copy-btn').disabled).toBe(true);
  });
});
