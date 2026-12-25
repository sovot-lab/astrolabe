// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { renderWalkHud } from '../src/studio/panels/walkHud.ts';
import { WalkPlaytestRuntime } from '../src/studio/walkPlaytest.ts';
import { createPanelHost } from './support/panelHost.ts';

describe('walk HUD volume slider', () => {
  it('survives its own input, including unmuting', () => {
    const { host } = createPanelHost();
    const walkRuntime = new WalkPlaytestRuntime();
    Object.assign(host, { renderer: { walkMode: true, walkRuntime, camera: { walkPos: [0, 1.65, 0] }, render: () => {} } });
    const hud = document.createElement('div');
    document.body.replaceChildren(hud);
    walkRuntime.ambientMixer.setMuted(true);
    renderWalkHud(host, hud);
    const slider = hud.querySelector('#walk-audio-volume') as HTMLInputElement;
    for (const value of ['40', '45']) {
      slider.value = value;
      slider.dispatchEvent(new Event('input'));
      renderWalkHud(host, hud);
      expect(hud.querySelector('#walk-audio-volume')).toBe(slider);
    }
    expect(walkRuntime.ambientMixer.getAudioSettings()).toEqual({ volume: 0.45, muted: false });
    expect(hud.querySelector('#walk-audio-mute-btn')?.textContent).toBe('Mute');
  });
});
