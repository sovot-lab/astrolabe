// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { collectSceneGeometry } from '../src/studio/render/chunkBatcher.ts';
import { SpatialWorld } from '@astrolabe/spatial';
import { makeInputShell } from './support/viewportDriver.ts';

/** Without a GL context the scene cache is absent, so pick geometry comes from the same collector it uses. */
async function pickRig() {
  const rig = await makeInputShell();
  const { shell, vp } = rig;
  const data = collectSceneGeometry(shell.store.activeDoc, () => null, 'bunnyfall');
  const spatialWorld = new SpatialWorld(data.spatialInstances);
  Object.defineProperty(vp, 'spatialWorld', { get: () => spatialWorld });
  vp.frameDocument(shell.store.activeDoc);
  return rig;
}

describe('click selection', () => {
  it('selects what is under the cursor with reduced motion on', async () => {
    const { shell, vp, emit } = await pickRig();
    vp.readability.reducedMotion = true;
    const home = { ...vp.camera, target: [...vp.camera.target] as [number, number, number] };
    let tried = 0;
    const wrong: string[] = [];
    for (let x = 240; x <= 1040; x += 40) {
      for (let y = 160; y <= 600; y += 40) {
        Object.assign(vp.camera, home, { target: [...home.target] });
        const want = vp.hoverNodeAt(x, y);
        if (!want) continue;
        tried++;
        emit('pointerdown', x, y);
        emit('pointerup', x, y);
        const got = shell.selectedNodeId;
        if (got !== want) wrong.push(`${x},${y} wanted ${want} got ${got}`);
      }
    }
    expect(tried).toBeGreaterThan(5);
    expect(wrong).toEqual([]);
  });
});
