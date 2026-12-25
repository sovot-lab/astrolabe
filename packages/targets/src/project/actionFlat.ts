import type { ActionLinkComponent, RdbObject } from '@astrolabe/core';

// DFU gives an action flat only a trigger collider, so clicks and hits reach it but walking and doors do not.
const FLAT_TRIGGERS: ReadonlySet<number> = new Set([0, 2, 4, 6, 8, 9]);

export const firesOnFlat = (triggerFlag: number): boolean => FLAT_TRIGGERS.has(triggerFlag);

/** Walk-on and walk-into links fire only on a solid model, so they keep one. */
export const needsWalkModel = (triggerFlag: number): boolean => triggerFlag === 1 || triggerFlag === 3;

/** An editor flat (archive 199), which DFU hides in play, carrying an action link that has no model. */
export function hiddenActionFlat(link: ActionLinkComponent): NonNullable<RdbObject['flat']> {
  return { position: 0, textureArchive: 199, textureRecord: 0, flags: link.triggerFlag & 0x0f, magnitude: Math.max(0, Math.min(255, Math.round(link.magnitude) || 0)), soundIndex: (link.soundIndex ?? 0) & 0xff, factionOrMobileId: 0, nextObjectOffset: -1, action: link.actionFlag & 0xff };
}
