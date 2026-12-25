// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { boxPrim, makeGlViewport, testDoc, testNode } from './support/fakeGl.ts';

const encounter = { kind: 'encounter', enemyId: 7, enemyName: 'Orc', count: 1, levelTier: 1 };

describe('a hidden encounter after its spawn action', () => {
  it('fights, shows in the HUD, can be attacked, and is drawn in Walk Mode', () => {
    const orc = testNode('orc', 'encounter', [0, 0, 1], [encounter]);
    orc.visible = false;
    const doc = testDoc([
      testNode('floor', 'prim', [0, -0.5, 0], [boxPrim([20, 1, 20])]),
      orc,
      testNode('rule', 'script', [50, 0, 50], [{ kind: 'scriptRule', triggerEvent: 'onTimer', delaySec: 9999, actions: [{ type: 'spawn', targetNodeId: 'orc' }] }]),
    ]);
    const { vp } = makeGlViewport();
    vp.render(doc, null);
    vp.enterWalkMode(doc, null);
    const sim = vp.walkRuntime.sim;
    const drawn = () => {
      vp.render(doc, null);
      const { scene } = vp as unknown as { scene: { billboardGroups: Array<{ data: { items: Array<{ nodeId: string }> } }> } };
      return scene.billboardGroups.some((g) => g.data.items.some((i) => i.nodeId === 'orc'));
    };
    const drawnBefore = drawn();
    sim.spawnedNodeIds.add('orc');
    expect(drawnBefore).toBe(false);
    expect(drawn()).toBe(true);
    for (let i = 0; i < 40; i++) sim.step(0.1, doc, [0, 1.65, 0]);
    expect(sim.playerHp).toBeLessThan(sim.playerMaxHp);
    expect(sim.snapshotHud(doc, false, true).activeCombatant?.nodeId).toBe('orc');
    expect(sim.attackNearestEncounter(doc, [0, 1.65, 0]).ok).toBe(true);
    expect(orc.visible).toBe(false);
    vp.exitWalkMode();
    vp.dispose();
  });
});
