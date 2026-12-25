import { clampRdbDuration, clampRdbMagnitude } from '../sharedPasses.ts';
import type { PendingActionLink } from '../classicLowering.ts';

const ACTIVATE = 0x1e;
// Movement and door flags act on the target itself; repeating any other effect there would double it or misfire.
const PASSED_ON: ReadonlySet<number> = new Set([1, 2, 3, 4, 5, 6, 7, 8, 0x10, 0x11, 0x12, 0x14]);

/** The action of a link target that has none of its own. A nonzero flag is what lets DFU link to it at all. */
export function drivenAction(link: PendingActionLink): { flags: number; axis: number; duration: number; magnitude: number } {
  const driver = link.node.components[link.componentIndex];
  const al = driver?.kind === 'actionLink' ? driver : undefined;
  return {
    flags: PASSED_ON.has(link.actionFlag) ? link.actionFlag : ACTIVATE,
    axis: al?.axis ?? 0,
    duration: clampRdbDuration(al?.duration ?? 0),
    magnitude: clampRdbMagnitude(al?.magnitude ?? 0),
  };
}
