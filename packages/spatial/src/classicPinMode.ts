import { nodeFileRotation, rotationFields, type ClassicPinComponent, type DocComponent, type DocNode, type Vec3 } from '@astrolabe/core';

const vec3Of = (v: unknown): Vec3 | null =>
  Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) ? [v[0], v[1], v[2]] : null;

function savedPose(node: DocNode): Record<string, unknown> {
  return { _origT: [...node.t], _origR: [...nodeFileRotation(node)], _origS: [...node.s] };
}

/**
 * The node's components with adopted classic pins switched to `'set'`, or undefined when none are adopted.
 * Call it before moving the node, because it records where the object started.
 */
export function promoteClassicPinToSet(node: DocNode): DocComponent[] | undefined {
  let changed = false;
  const next = node.components.map((c) => {
    if (c.kind !== 'classicPin' || c.rootIndex < 0 || c.mode !== 'adopt') return c;
    changed = true;
    return { ...c, mode: 'set' as const, fields: { ...(c.fields ?? {}), ...savedPose(node), Override: 'set' } };
  });
  return changed ? next : undefined;
}

/** The changes that switch a node's classic pins to `mode`; `'adopt'` also puts the object back where it started. */
export function applyClassicPinMode(node: DocNode, mode: ClassicPinComponent['mode']): Pick<DocNode, 'components' | 'visible'> & Partial<Pick<DocNode, 't' | 'r' | 'q' | 's'>> {
  let restored: Partial<Pick<DocNode, 't' | 'r' | 'q' | 's'>> = {};
  const components = node.components.map((c) => {
    if (c.kind !== 'classicPin') return c;
    if (mode !== 'adopt') return { ...c, mode, fields: { ...savedPose(node), ...(c.fields ?? {}), Override: mode } };
    const [t, r, s] = [vec3Of(c.fields?._origT), vec3Of(c.fields?._origR), vec3Of(c.fields?._origS)];
    restored = { ...(t && { t }), ...(r && rotationFields(r)), ...(s && { s }) };
    return { ...c, mode, fields: {} };
  });
  return { components, visible: mode !== 'hide' && mode !== 'detach', ...restored };
}
