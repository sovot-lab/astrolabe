import type { DocNode } from '@astrolabe/core';
import type { DiagnosticItem } from '../types.ts';

/** Says how many objects are hidden in the editor and still exported. */
export function noteHiddenObjects(nodes: readonly DocNode[], diagnostics: DiagnosticItem[]): void {
  const removed = (n: DocNode): boolean => n.components.some((c) => c.kind === 'classicPin' && (c.mode === 'hide' || c.mode === 'detach'));
  const count = nodes.filter((n) => n.visible === false && n.components.length > 0 && !removed(n)).length;
  if (count === 0) return;
  const what = count === 1 ? '1 hidden object is' : `${count} hidden objects are`;
  diagnostics.push({ id: 'HIDDEN_OBJECTS_EXPORTED', severity: 'info', nodeId: '', componentIndex: -1, disposition: 'native', code: 'HIDDEN_OBJECTS_EXPORTED', message: `${what} exported. Hiding an object only affects the editor and Walk Mode; delete it to leave it out.` });
}
