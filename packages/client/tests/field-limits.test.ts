// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { DocNode } from '@astrolabe/core';
import { buildActionLinkSection } from '../src/studio/panels/inspectorSections.ts';
import { createSoundPickerRow } from '../src/studio/panels/soundPicker.ts';
import { createPanelHost } from './support/panelHost.ts';

const type = (root: HTMLElement, selector: string, value: string) => {
  const input = root.querySelector(selector) as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event('change'));
  return input;
};

function actionSection() {
  const { host, store } = createPanelHost();
  store.addNode({
    id: 'lever', parentId: null, name: 'Lever', kind: 'mesh', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
    components: [{ kind: 'actionLink', triggerFlag: 2, actionFlag: 0x01, axis: 2, duration: 1, magnitude: 1 }],
  } as DocNode);
  const section = buildActionLinkSection(host, store.activeDoc.nodes['lever']!);
  const link = () => store.activeDoc.nodes['lever']!.components[0] as { axis: number; soundIndex?: number };
  return { section, link };
}

describe('number fields with a fixed range', () => {
  it('hold a sound ID within DAGGER.SND', () => {
    const { host } = createPanelHost();
    const onChange = vi.fn();
    const row = createSoundPickerRow(host, { soundIndex: 3, idPrefix: 'amb', onChange });
    expect(type(row, '#amb-id', '999999').value).toBe('11462');
    expect(onChange).toHaveBeenLastCalledWith(11462, expect.any(String));
  });

  it('hold the action axis and action sound within one byte', () => {
    const { section, link } = actionSection();
    type(section, '#action-axis-input', '999');
    expect(link().axis).toBe(255);
    type(section, '#action-axis-input', '-4');
    expect(link().axis).toBe(0);
    type(section, '#action-sound-id', '999999');
    expect(link().soundIndex).toBe(255);
    const offered = [...section.querySelectorAll('#action-sound-select option')].map((o) => Number((o as HTMLOptionElement).value));
    expect(Math.max(...offered)).toBeLessThanOrEqual(255);
  });
});
