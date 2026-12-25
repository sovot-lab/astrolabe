import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, type StageLiquidPlane } from '@astrolabe/core';
import { evaluatePlayerLiquidState, SimulationEngine } from '../src/index.ts';

function makePlane(overrides: Partial<StageLiquidPlane> = {}): StageLiquidPlane {
  return {
    key: 'liq-water',
    kind: 'water',
    t: [0, 2, 0],
    size: [10, 6],
    depth: 4,
    color: [0.1, 0.35, 0.5, 0.65],
    swimmable: true,
    ...overrides,
  };
}

describe('Wave C liquids and swimming simulation', () => {
  it('evaluates AABB bounds inclusively and skips degenerate planes', () => {
    const pool = makePlane({ t: [2, 3, -1], size: [8, 4], depth: 2.5 });
    const zeroSize = makePlane({ key: 'liq-zero', size: [0, 4] });
    const negativeSize = makePlane({ key: 'liq-neg', size: [4, -2] });

    expect(evaluatePlayerLiquidState([], [2, 2, -1])).toBeNull();
    expect(evaluatePlayerLiquidState([zeroSize, negativeSize], [0, 1, 0])).toBeNull();

    // Outside X, Z, above topY, and below bottomY.
    expect(evaluatePlayerLiquidState([pool], [-2.01, 2, -1])).toBeNull();
    expect(evaluatePlayerLiquidState([pool], [6.01, 2, -1])).toBeNull();
    expect(evaluatePlayerLiquidState([pool], [2, 2, -3.01])).toBeNull();
    expect(evaluatePlayerLiquidState([pool], [2, 2, 1.01])).toBeNull();
    expect(evaluatePlayerLiquidState([pool], [2, 3.01, -1])).toBeNull();
    expect(evaluatePlayerLiquidState([pool], [2, 0.49, -1])).toBeNull();

    // Exact boundary corners are included.
    expect(evaluatePlayerLiquidState([pool], [-2, 3, -3])?.key).toBe('liq-water');
    expect(evaluatePlayerLiquidState([pool], [6, 0.5, 1])?.key).toBe('liq-water');
  });

  it('detects submerged state from eye height relative to liquid surface', () => {
    const pool = makePlane({ t: [0, 2, 0], size: [10, 10], depth: 4 });

    // Feet at 0.35 + eyeHeight 1.65 = 2.0 (at surface) -> not submerged.
    expect(evaluatePlayerLiquidState([pool], [0, 0.35, 0])?.submerged).toBe(false);
    // Feet at 0.34 + eyeHeight 1.65 = 1.99 < 2.0 -> submerged.
    expect(evaluatePlayerLiquidState([pool], [0, 0.34, 0])?.submerged).toBe(true);
    // Custom eyeHeightM is respected.
    expect(evaluatePlayerLiquidState([pool], [0, 1.0, 0], 1.2)?.submerged).toBe(false);
    expect(evaluatePlayerLiquidState([pool], [0, 0.5, 0], 1.2)?.submerged).toBe(true);
  });

  it('prioritizes hazardous planes and higher DPS when overlapping multiple liquids', () => {
    const water = makePlane({ key: 'liq-water', kind: 'water', damagePerSec: 0, swimmable: true });
    const acid = makePlane({ key: 'liq-acid', kind: 'acid', damagePerSec: 5, swimmable: false });
    const lava = makePlane({ key: 'liq-lava', kind: 'lava', damagePerSec: 12, swimmable: false });

    const state = evaluatePlayerLiquidState([water, acid, lava], [0, 0, 0]);
    expect(state).toEqual({
      key: 'liq-lava',
      kind: 'lava',
      submerged: true,
      swimmable: false,
      damagePerSec: 12,
    });

    // Order independent.
    expect(evaluatePlayerLiquidState([water, lava, acid], [0, 0, 0])?.key).toBe('liq-lava');
    expect(evaluatePlayerLiquidState([water, acid], [0, 0, 0])?.key).toBe('liq-acid');
  });

  it('logs liquid entry once per plane, updates snapshotHud().inLiquid, and clears on exit', () => {
    const doc = createTwoRoomCryptFixture();
    const sim = new SimulationEngine();
    const water = makePlane({ key: 'liq-cistern', kind: 'water' });
    const swamp = makePlane({ key: 'liq-mire', kind: 'swamp', t: [20, 2, 0] });

    expect(sim.snapshotHud(doc, false, false).inLiquid).toBeNull();

    // Enter cistern.
    const r1 = sim.stepLiquids([water, swamp], [0, 1.0, 0], 0.1);
    expect(r1.damageApplied).toBe(0);
    expect(r1.inLiquid).toEqual({
      key: 'liq-cistern',
      kind: 'water',
      submerged: false,
      swimmable: true,
      damagePerSec: 0,
    });
    expect(sim.snapshotHud(doc, false, false).inLiquid).toEqual(r1.inLiquid);
    expect(sim.eventLog.filter((e) => e.event === 'liquid')).toHaveLength(1);

    // Stay in cistern: no duplicate entry event, submerged updates cleanly.
    const r2 = sim.stepLiquids([water, swamp], [0, 0.0, 0], 0.1);
    expect(r2.inLiquid?.submerged).toBe(true);
    expect(sim.snapshotHud(doc, false, false).inLiquid?.submerged).toBe(true);
    expect(sim.eventLog.filter((e) => e.event === 'liquid')).toHaveLength(1);

    // Exit cistern.
    const r3 = sim.stepLiquids([water, swamp], [50, 0, 0], 0.1);
    expect(r3.inLiquid).toBeNull();
    expect(sim.currentLiquid).toBeNull();
    expect(sim.snapshotHud(doc, false, false).inLiquid).toBeNull();

    // Re-enter cistern logs a new liquid event.
    sim.stepLiquids([water, swamp], [0, 1.0, 0], 0.1);
    expect(sim.eventLog.filter((e) => e.event === 'liquid')).toHaveLength(2);

    // Switch directly to another liquid plane logs a new liquid event.
    sim.stepLiquids([water, swamp], [20, 1.0, 0], 0.1);
    expect(sim.eventLog.filter((e) => e.event === 'liquid')).toHaveLength(3);
    expect(sim.eventLog.filter((e) => e.event === 'liquid')[2]?.nodeId).toBe('liq-mire');
  });

  it('accumulates fractional hazard DPS into whole-HP ticks, clamps defeat to 0, and cleans up on reset', () => {
    const doc = createTwoRoomCryptFixture();
    const sim = new SimulationEngine();
    const lava = makePlane({
      key: 'liq-lava',
      kind: 'lava',
      t: [0, 2, 0],
      size: [10, 10],
      depth: 4,
      damagePerSec: 12,
      swimmable: false,
    });

    // 0.05s at 12 HP/s = 0.6 damage -> no whole tick yet.
    const t1 = sim.stepLiquids([lava], [0, 0, 0], 0.05);
    expect(t1.damageApplied).toBe(0);
    expect(sim.playerHp).toBe(100);
    expect(sim.eventLog.filter((e) => e.event === 'damage')).toHaveLength(0);

    // Next 0.05s = 1.2 total -> 1 HP applied, 0.2 carried over.
    const t2 = sim.stepLiquids([lava], [0, 0, 0], 0.05);
    expect(t2.damageApplied).toBe(1);
    expect(sim.playerHp).toBe(99);
    expect(sim.activeMessage).toContain('Lava');
    expect(sim.activeMessage).toContain('99/100 HP');
    expect(sim.eventLog.filter((e) => e.event === 'damage')).toHaveLength(1);

    // 1.0s = +12 -> 12.2 total -> 12 HP applied.
    const t3 = sim.stepLiquids([lava], [0, 0, 0], 1.0);
    expect(t3.damageApplied).toBe(12);
    expect(sim.playerHp).toBe(87);

    // Lethal step clamps HP to 0, sets defeat message, and logs damage once.
    const tKill = sim.stepLiquids([lava], [0, 0, 0], 10.0);
    expect(tKill.damageApplied).toBe(87);
    expect(sim.playerHp).toBe(0);
    expect(sim.activeMessage).toContain('Defeated by lava');

    const damageCountAtDefeat = sim.eventLog.filter((e) => e.event === 'damage').length;
    const tAfter = sim.stepLiquids([lava], [0, 0, 0], 5.0);
    expect(tAfter.damageApplied).toBe(0);
    expect(sim.playerHp).toBe(0);
    expect(sim.eventLog.filter((e) => e.event === 'damage')).toHaveLength(damageCountAtDefeat);

    // resetForStageSwitch clears currentLiquid, activeLiquidKey, and accumulator.
    sim.resetForStageSwitch('stage-two');
    expect(sim.currentLiquid).toBeNull();
    expect(sim.snapshotHud(doc, false, false).inLiquid).toBeNull();
    sim.playerHp = 100;
    const afterSwitch1 = sim.stepLiquids([lava], [0, 0, 0], 0.05);
    expect(afterSwitch1.damageApplied).toBe(0);
    expect(sim.playerHp).toBe(100);
    expect(sim.eventLog.filter((e) => e.event === 'liquid').at(-1)?.nodeId).toBe('liq-lava');

    // Full reset restores HP and clears liquid state completely.
    sim.reset();
    expect(sim.playerHp).toBe(100);
    expect(sim.currentLiquid).toBeNull();
    expect(sim.eventLog).toHaveLength(0);
    expect(sim.stepLiquids([lava], [0, 0, 0], 0.05).damageApplied).toBe(0);
    expect(sim.eventLog.filter((e) => e.event === 'liquid')).toHaveLength(1);
  });

  it('resets accumulated hazard damage when leaving or switching liquid planes', () => {
    const sim = new SimulationEngine();
    const lava = makePlane({ key: 'liq-lava', kind: 'lava', damagePerSec: 12, swimmable: false });
    const water = makePlane({ key: 'liq-water', kind: 'water', t: [20, 2, 0], damagePerSec: 0, swimmable: true });

    // Accumulate 0.96 damage (0.08s * 12 HP/s), just short of 1 HP.
    expect(sim.stepLiquids([lava], [0, 0, 0], 0.08).damageApplied).toBe(0);
    // Switch to safe water -> accumulator resets.
    expect(sim.stepLiquids([lava, water], [20, 0, 0], 0.1).damageApplied).toBe(0);
    // Re-enter lava for 0.05s -> 0.6 damage, must not carry over old 0.96.
    expect(sim.stepLiquids([lava, water], [0, 0, 0], 0.05).damageApplied).toBe(0);
    expect(sim.playerHp).toBe(100);
  });
});
