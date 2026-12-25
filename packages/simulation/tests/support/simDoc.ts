import { createBlankDungeonDocument, type AstrolabeDocument, type DocComponent, type DocNode, type Vec3 } from '@astrolabe/core';

export function emptyDoc(): AstrolabeDocument {
  const doc = createBlankDungeonDocument({ title: 'Sim' });
  doc.nodes = {};
  doc.rootOrder = [];
  doc.children = {};
  return doc;
}

export function addNode(
  doc: AstrolabeDocument,
  id: string,
  t: Vec3,
  components: DocComponent[],
  kind: DocNode['kind'] = 'mesh',
  extra: Partial<DocNode> = {},
): void {
  doc.nodes[id] = { id, parentId: null, name: id, kind, t, r: [0, 0, 0], s: [1, 1, 1], components, ...extra };
  doc.rootOrder.push(id);
  doc.children[id] = [];
}

export function box(size: Vec3): DocComponent {
  return { kind: 'prim', shape: 'box', size, textureArchive: 74, textureRecord: 2 };
}
