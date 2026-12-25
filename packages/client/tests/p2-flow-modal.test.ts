// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import type { DocComponent, DocNode } from '@astrolabe/core';
import { createBlankDungeonDocument } from '@astrolabe/core';
import { renderFlowGraphModal, resetFlowGraphModalState } from '../src/studio/panels/flowGraphModal.ts';
import { createPanelHost } from './support/panelHost.ts';

const node = (id: string, components: DocComponent[]): DocNode => ({ id, parentId: null, name: id, kind: 'mesh', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], components });

function open() {
  const { host, store } = createPanelHost();
  store.addNode(node('p2-rule', [{ kind: 'scriptRule', triggerEvent: 'onInteract', actions: [{ type: 'message', value: 'x' }] }]));
  store.addNode(node('p2-orc', [{ kind: 'encounter', enemyId: 7, enemyName: 'Orc', count: 1, levelTier: 1 }]));
  store.addNode(node('p2-path', [{ kind: 'waypointPath', points: [[0, 0, 0], [1, 0, 0]], loop: true, speed: 1, waitSec: 0 }]));
  host.flowGraphOpen = true;
  const modal = document.createElement('div');
  document.body.replaceChildren(modal);
  const render = () => renderFlowGraphModal(host, modal);
  const click = (selector: string) => modal.querySelector(selector)!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  render();
  return { host, store, modal, render, click };
}

describe('flow graph modal', () => {
  beforeEach(() => resetFlowGraphModalState());

  it('keeps the wire kind of its source when the filter changes mid-wire', () => {
    const { store, click } = open();
    click('[data-flow-filter="scripts"]');
    click('.flow-port-out[data-node-id="p2-rule"]');
    click('[data-flow-filter="actors"]');
    click('.flow-port-in[data-node-id="p2-orc"]');
    const kinds = store.activeDoc.nodes['p2-rule']!.components.map((c) => c.kind);
    expect(kinds).toEqual(['scriptRule']);
    expect((store.activeDoc.nodes['p2-rule']!.components[0] as { actions: unknown[] }).actions).toHaveLength(2);
  });

  it('drops an unfinished wire when the graph closes', () => {
    const { host, modal, render, click } = open();
    click('.flow-port-out[data-node-id="p2-rule"]');
    host.flowGraphOpen = false;
    render();
    host.flowGraphOpen = true;
    render();
    expect(modal.querySelector('#flow-wire-banner')).toBeNull();
  });

  it('drops an unfinished wire when another project is shown', () => {
    const { store, modal, render, click } = open();
    click('.flow-port-out[data-node-id="p2-rule"]');
    store.replaceProject(createBlankDungeonDocument({ title: 'Other' }));
    render();
    expect(modal.querySelector('#flow-wire-banner')).toBeNull();
  });

  it('keeps its scroll position across rebuilds', () => {
    const { modal, render } = open();
    const at = () => modal.querySelector('.flow-canvas-wrap') as HTMLElement;
    const diag = () => modal.querySelector('.flow-diag-list') as HTMLElement;
    at().scrollTop = 120;
    at().scrollLeft = 80;
    diag().scrollTop = 40;
    render();
    expect([at().scrollTop, at().scrollLeft, diag().scrollTop]).toEqual([120, 80, 40]);
  });
});
