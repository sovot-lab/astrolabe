import type { ClassicObjectSnapshot, DocComponent, DocNode } from '../schema.ts';
import type { AstrolabeProjectV4 } from '../schemaV4.ts';

export type ProjectMeta = Pick<AstrolabeProjectV4, 'id' | 'title' | 'author' | 'description' | 'authoringMode'>;
type Remap = (id: string | undefined) => string | undefined;

export function metaDelta(before: ProjectMeta, after?: ProjectMeta) {
  const keys = (Object.keys(after ?? {}) as (keyof ProjectMeta)[]).filter((k) => before[k] !== after![k]);
  const pick = (m: ProjectMeta) => Object.fromEntries(keys.map((k) => [k, m[k]])) as Partial<ProjectMeta>;
  return keys.length > 0 ? { metaBefore: pick(before), metaAfter: pick(after!) } : undefined;
}

export function pinSnapshots(table: Record<string, ClassicObjectSnapshot> | undefined, nodes: Record<string, DocNode>): Record<string, ClassicObjectSnapshot> | undefined {
  const keys = Object.values(nodes).flatMap((n) => n.components.flatMap((c) => (c.kind === 'classicPin' ? [c.snapshotKey, c.blockName] : [])));
  const found = [...new Set(keys)].filter((k): k is string => k !== undefined && !!table?.[k]);
  return found.length > 0 ? Object.fromEntries(found.map((k) => [k, table![k]!])) : undefined;
}

/** Rewrites beat ids, which are scenarioBeat node ids, in rule actions and dialogue so copies stay self-contained. */
export function remapBeatRefs(components: DocComponent[], remap: Remap): DocComponent[] {
  const beats = <T extends { whenBeatId?: string; completeBeatId?: string }>(o: T): T => ({ ...o, ...(o.whenBeatId ? { whenBeatId: remap(o.whenBeatId) } : {}), ...(o.completeBeatId ? { completeBeatId: remap(o.completeBeatId) } : {}) });
  return components.map((c): DocComponent => {
    if (c.kind === 'scriptRule') return { ...c, actions: c.actions.map((a) => (a.type === 'completeBeat' && a.value ? { ...a, value: remap(a.value) } : a)) };
    const np = c.kind === 'flat' ? c.npcProfile : undefined;
    if (!np) return c;
    const dialogueNodes = np.dialogueNodes?.map((d) => ({ ...d, choices: d.choices.map(beats) }));
    return { ...c, npcProfile: { ...np, conditionalLines: np.conditionalLines?.map(beats), dialogueNodes } } as DocComponent;
  });
}
