import { listAllNodes, startingSpawn, type AstrolabeDocument, type DocNode, type RdbObject } from '@astrolabe/core';

type Block = { roots: Array<{ offset: number; objects: RdbObject[] }> };

/** The spawn the exported dungeon starts at. Walk Mode picks the same one, except that it never uses a hidden spawn. */
export function exportedStart(doc: AstrolabeDocument): DocNode | undefined {
  const nodes = listAllNodes(doc);
  return startingSpawn(nodes.filter((n) => n.visible !== false)) ?? startingSpawn(nodes);
}

/** Both games start at the first 199.10 marker of a block, so that marker trades places with the active start. */
export function leadWithStart(block: Block, start: RdbObject): void {
  const first = block.roots.flatMap((r) => r.objects).find((o) => o.type === 'Flat' && o.flat?.textureArchive === 199 && o.flat.textureRecord === 10);
  if (!first || first === start) return;
  const at = { x: first.x, y: first.y, z: first.z };
  Object.assign(first, { x: start.x, y: start.y, z: start.z });
  Object.assign(start, at);
}
