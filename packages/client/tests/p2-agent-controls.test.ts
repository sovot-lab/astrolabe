// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { buildLiveSync, nodeFileRotation, type AstrolabeProjectV4, type DocNode } from '@astrolabe/core';
import { handleLiveCapture } from '../src/studio/app/liveStudioControl.ts';
import type { AstrolabeV2Shell } from '../src/studio/app/shell.ts';
import { buildMultiStageNodeSections } from '../src/studio/panels/stageInspectorSection.ts';
import { click, firstNodeId, makeShell } from './support/shellHarness.ts';

let shell: AstrolabeV2Shell;

beforeEach(async () => {
  localStorage.clear();
  shell = await makeShell();
});

describe('Undo Turn', () => {
  const button = (): HTMLButtonElement => document.getElementById('agent-undo-btn') as HTMLButtonElement;
  const name = (id: string): string => shell.store.activeDoc.nodes[id]!.name;
  const openPanel = (): void => {
    shell.agentPanelOpen = true;
    shell.syncUi();
  };

  it('is off and undoes nothing when the latest edit is from the user', () => {
    const id = firstNodeId(shell);
    shell.store.updateNode(id, { name: 'AGENT' }, 'agent edit', { origin: 'agent' });
    shell.store.updateNode(id, { name: 'HUMAN' }, 'human edit');
    openPanel();
    expect(button().disabled).toBe(true);
    expect(shell.undoLastAgentTurn()).toBe(false);
    expect(name(id)).toBe('HUMAN');
  });

  it('undoes an agent edit that is the latest one', () => {
    const id = firstNodeId(shell);
    const before = name(id);
    shell.store.updateNode(id, { name: 'AGENT' }, 'agent edit', { origin: 'agent' });
    openPanel();
    click('agent-undo-btn');
    expect(name(id)).toBe(before);
  });

  it('leaves an open user drag alone', () => {
    const id = firstNodeId(shell);
    shell.store.updateNode(id, { name: 'AGENT' }, 'agent edit', { origin: 'agent' });
    shell.store.beginGesture('drag');
    shell.store.updateNodeCoalesced(id, { t: [9, 0, 9] });
    expect(shell.undoLastAgentTurn()).toBe(false);
    expect(shell.store.activeDoc.nodes[id]!.t).toEqual([9, 0, 9]);
  });
});

describe('agent stage switch during Walk Mode', () => {
  function syncTo(stageId: string): void {
    const project: AstrolabeProjectV4 = shell.store.snapshot;
    shell.stages.applyRemoteSync(buildLiveSync(project, { type: 'doc_transact', label: 'Agent edit', origin: 'agent', revision: 5, activeStageId: stageId, stageId }));
  }
  function twoStages(): { home: string; other: string } {
    const home = shell.store.currentStageId;
    shell.stages.createNewStage('outdoor_parcel', 'Parcel');
    const other = shell.store.currentStageId;
    shell.stages.switchStage(home);
    return { home, other };
  }

  it('waits until Walk Mode ends', () => {
    const { home, other } = twoStages();
    shell.toggleWalkMode();
    const position = [...shell.renderer.camera.walkPos];
    syncTo(other);
    expect(shell.renderer.walkMode).toBe(true);
    expect(shell.store.currentStageId).toBe(home);
    expect(shell.renderer.camera.walkPos).toEqual(position);
    shell.toggleWalkMode();
    expect(shell.store.currentStageId).toBe(other);
  });

  it('leaves Walk Mode when the agent removes the walked stage', () => {
    const { home, other } = twoStages();
    shell.toggleWalkMode();
    const { [home]: _gone, ...stages } = shell.store.snapshot.stages;
    const project = { ...shell.store.snapshot, stages, stageOrder: [other], entryStageId: other };
    shell.stages.applyRemoteSync({ ...buildLiveSync(project, { type: 'doc_transact', label: 'Agent edit', origin: 'agent', revision: 5, activeStageId: other, stageId: other }), removedStageIds: [home] });
    expect(shell.renderer.walkMode).toBe(false);
    expect(shell.store.currentStageId).toBe(other);
  });
});

describe('full-window agent captures', () => {
  it('restore the view settings when two overlap', async () => {
    shell.renderer.captureViewPng = () => ({ ok: true });
    const view = shell.session.readability;
    const before = { lightingMode: view.lightingMode, sliceEnabled: view.sliceEnabled, sliceY: view.sliceY };
    const capture = (requestId: string, more: object) => handleLiveCapture(shell, { requestId, fullWindow: true, ...more } as Parameters<typeof handleLiveCapture>[1]);
    await Promise.all([capture('a', { lightingMode: 'fullbright' }), capture('b', { lightingMode: 'torchlight', sliceY: 2 })]);
    expect(shell.session.readability).toMatchObject(before);
  });
});

describe('NPC yaw field', () => {
  it('turns the node, not only the profile', () => {
    const npc: DocNode = { id: 'npc', parentId: null, name: 'Guard', kind: 'flat', t: [0, 0, 0], r: [0, 0, 0], q: [0, 0, 0, 1], s: [1, 1, 1], components: [{ kind: 'flat', textureArchive: 184, textureRecord: 0, npcProfile: { name: 'Guard', lines: [], yawDeg: 0 } }] };
    shell.store.addNode(npc);
    const host = document.createElement('div');
    host.append(...buildMultiStageNodeSections(shell, shell.store.activeDoc.nodes.npc!));
    const input = host.querySelector<HTMLInputElement>('#npc-yaw-input')!;
    input.value = '90';
    input.dispatchEvent(new Event('change'));
    expect(nodeFileRotation(shell.store.activeDoc.nodes.npc!).map((v) => Math.round(v) + 0)).toEqual([0, -512, 0]);
  });
});
