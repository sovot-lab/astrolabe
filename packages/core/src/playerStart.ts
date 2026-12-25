import type { DocNode } from './schema.ts';

const isSpawn = (n: DocNode): boolean => n.kind === 'spawn' || n.components.some((c) => c.kind === 'spawn');

/** True for a node marked as the player start. */
const isActiveStart = (n: DocNode): boolean => n.components.some((c) => c.kind === 'spawn' && c.isStarting);

/** Where play starts: the spawn marked as the start, else the first spawn. */
export function startingSpawn(nodes: readonly DocNode[]): DocNode | undefined {
  const spawns = nodes.filter(isSpawn);
  return spawns.find(isActiveStart) ?? spawns[0];
}

/** Keeps one player start when nodes are copied: a copy keeps the mark only when nothing else has it. */
export function settleCopiedStarts(nodes: Record<string, DocNode>, copiedIds: readonly string[]): void {
  const copied = new Set(copiedIds);
  let taken = Object.values(nodes).some((n) => !copied.has(n.id) && isActiveStart(n));
  for (const id of copiedIds) {
    const node = nodes[id];
    if (!node || !isActiveStart(node)) continue;
    if (taken) nodes[id] = { ...node, components: node.components.map((c) => (c.kind === 'spawn' ? { ...c, isStarting: false } : c)) };
    taken = true;
  }
}
