/** Fails with the first break in the parent and children bookkeeping of one stage. */
export function assertGraph(nodes: Record<string, { parentId: string | null }>, rootOrder: string[], children: Record<string, string[]>, fail: (msg: string) => never): void {
  const listed = new Set<string>();
  for (const [parent, ids] of [[null, rootOrder] as const, ...Object.entries(children)]) {
    if (parent !== null && !Object.hasOwn(nodes, parent)) fail(`children lists missing parent '${parent}'`);
    for (const id of ids) {
      if (listed.has(id)) fail(`node '${id}' is listed more than once`);
      listed.add(id);
      if (nodes[id]!.parentId !== parent) fail(`node '${id}' is listed under '${String(parent)}' but has parentId '${String(nodes[id]!.parentId)}'`);
    }
  }
  const total = Object.keys(nodes).length;
  for (const [id, node] of Object.entries(nodes)) {
    if (!listed.has(id)) fail(`node '${id}' is neither a root nor listed in a parent's children`);
    for (let cur = node.parentId, hops = 0; cur !== null; cur = nodes[cur]!.parentId) {
      if (++hops > total) fail(`node '${id}' is part of a parent cycle`);
    }
  }
}
