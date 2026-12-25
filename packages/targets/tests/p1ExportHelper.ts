import type { AstrolabeDocument, DocComponent, DocNode, Vec3 } from '@astrolabe/core';
import type { CompileResult } from '@astrolabe/targets';

export const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

export function addNode(doc: AstrolabeDocument, id: string, components: DocComponent[], t: Vec3 = [4, 0, 4], parentId: string | null = doc.rootOrder[0] ?? null): DocNode {
  const node: DocNode = { id, parentId, name: id, kind: 'block', t, r: [0, 0, 0], s: [1, 1, 1], components };
  doc.nodes[id] = node;
  if (parentId) (doc.children[parentId] ??= []).push(id);
  else doc.rootOrder.push(id);
  return node;
}

export function json(res: CompileResult, path: string | RegExp): any {
  const file = res.files.find((f) => (typeof path === 'string' ? f.path === path : path.test(f.path)));
  return file ? JSON.parse(text(file.bytes)) : undefined;
}

export const blockFiles = (res: CompileResult): string[] => res.files.map((f) => f.path).filter((p) => /\.RDB(\.patch)?\.json$/.test(p));

/** Every object of every emitted full RDB block. */
export function objects(res: CompileResult): any[] {
  return res.files
    .filter((f) => /^WorldData\/[^/]+\.RDB\.json$/.test(f.path))
    .flatMap((f) => JSON.parse(text(f.bytes)).RdbBlock.ObjectRootList.flatMap((r: any) => r.RdbObjects ?? []));
}
