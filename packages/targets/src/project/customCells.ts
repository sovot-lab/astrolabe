import type { RdbBlockData } from '@astrolabe/core';
import type { CustomCellTarget } from '../classicLowering.ts';
import type { FlattenedInput } from '../sharedPasses.ts';

const BLOCK_NAME = /\.R[DM]B$/i;
// A custom block name becomes a file name, so it cannot hold a path.
const FILE_SAFE_NAME = /^[A-Z0-9_-]+\.R[DM]B$/i;

/** True for cells built in the editor: an NBF* block, or a name that is not a block file at all. */
export const isCustomCellName = (blockName: string): boolean => blockName.startsWith('NBF') || !BLOCK_NAME.test(blockName);

/** Names each custom cell's block: the authored name for the first cell that uses it, then the next free NBF number. */
export function freeCustomName(inputs: readonly FlattenedInput[]): (rawBlockName: string) => string {
  const authored = new Set(inputs.flatMap((i) => (i.component?.kind === 'gridCell' ? [i.component.blockName] : [])));
  const taken = new Set<string>();
  return (raw) => {
    let name = raw;
    for (let n = 1; taken.has(name) || !FILE_SAFE_NAME.test(name) || (name !== raw && authored.has(name)); n++) name = `NBF${String(n).padStart(5, '0')}.RDB`;
    taken.add(name);
    return name;
  };
}

/** Collects custom gridCell targets, sharing one RdbBlockData per effective blockName. */
export function collectCustomCells(
  inputs: readonly FlattenedInput[],
  baseOverrides: ReadonlyMap<string, string>,
  emptyBlock: () => RdbBlockData,
  nameFor: (rawBlockName: string, seq: number) => string,
  outPathFor: (blockName: string) => string,
): { customCells: Map<string, CustomCellTarget>; customOverrides: Map<string, string> } {
  const customCells = new Map<string, CustomCellTarget>();
  const customOverrides = new Map<string, string>(baseOverrides);
  const byName = new Map<string, RdbBlockData>();
  let seq = 1;
  for (const item of inputs) {
    if (item.component?.kind !== 'gridCell' || !isCustomCellName(item.component.blockName)) continue;
    const blockName = nameFor(item.component.blockName, seq++);
    let block = byName.get(blockName);
    if (!block) {
      block = emptyBlock();
      byName.set(blockName, block);
    }
    customOverrides.set(item.node.id, blockName);
    customCells.set(item.node.id, {
      roomNodeId: item.node.id,
      blockName,
      outPath: outPathFor(blockName),
      gridX: item.component.x,
      gridZ: item.component.z,
      block,
    });
  }
  return { customCells, customOverrides };
}

/** Returns the existing custom cell block for blockName if present, otherwise creates a fresh block. */
export function resolvePrimaryCustomBlock(
  customCells: ReadonlyMap<string, CustomCellTarget>,
  blockName: string,
  emptyBlock: () => RdbBlockData,
): RdbBlockData {
  for (const cell of customCells.values()) {
    if (cell.blockName === blockName) return cell.block;
  }
  return emptyBlock();
}
