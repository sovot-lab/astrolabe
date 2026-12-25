import type { AssetMode, DocNode } from '@astrolabe/core';
import { createDefaultReadability, type ReadabilityState } from '../render/readability.ts';

export type InteractionMode =
  | 'idle'
  | { kind: 'place'; label: string; createNode: (pos: [number, number, number]) => DocNode | DocNode[] }
  | { kind: 'pickTarget'; label: string; onPicked: (nodeId: string) => void }
  | { kind: 'walk' }
  | { kind: 'easyBuild' };

export type InteractionKind = Exclude<InteractionMode, 'idle'>['kind'];

export type EditorSessionChange =
  | { kind: 'selection' }
  | { kind: 'mode'; prev: InteractionMode; next: InteractionMode }
  | { kind: 'assetMode'; assetMode: AssetMode }
  | { kind: 'readability' };

export type EditorSessionListener = (change: EditorSessionChange) => void;

export function modeKind(mode: InteractionMode): InteractionKind | 'idle' {
  return mode === 'idle' ? 'idle' : mode.kind;
}

/**
 * Editor-only session state that never enters the saved project or undo history:
 * selection, the single active interaction mode, the workstation asset mode, and
 * readability and clip flags. The renderer shares the `readability` object.
 */
export class EditorSessionStore {
  private primary: string | null = null;
  private selection = new Set<string>();
  private current: InteractionMode = 'idle';
  private workstationAssetMode: AssetMode;
  readonly readability: ReadabilityState;
  /** Width in meters used by Blend Selected Foundation. */
  foundationSkirtM = 5;
  private listeners = new Set<EditorSessionListener>();

  constructor(opts?: { assetMode?: AssetMode; readability?: ReadabilityState }) {
    this.workstationAssetMode = opts?.assetMode ?? 'fallback';
    this.readability = opts?.readability ?? createDefaultReadability();
  }

  subscribe(listener: EditorSessionListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(change: EditorSessionChange): void {
    for (const cb of this.listeners) cb(change);
  }

  get selectedNodeId(): string | null {
    return this.primary;
  }

  get selectedNodeIds(): ReadonlySet<string> {
    return this.selection;
  }

  /** Replaces the selection; the primary defaults to the first id and is always a member. */
  setSelection(ids: Iterable<string>, primary?: string | null): void {
    const next = new Set(ids);
    const lead = primary === undefined ? (next.values().next().value ?? null) : primary;
    if (lead) next.add(lead);
    this.selection = next;
    this.primary = lead;
    this.emit({ kind: 'selection' });
  }

  selectOnly(id: string | null): void {
    this.setSelection(id ? [id] : [], id);
  }

  clearSelection(): void {
    this.setSelection([], null);
  }

  /** Adds `id` and makes it primary, keeping the prior primary in the set. */
  addToSelection(id: string): void {
    this.setSelection([...this.selection, id], id);
  }

  /** Shift-click toggle: removes `id` when other ids remain, otherwise adds it as primary. */
  toggleInSelection(id: string): void {
    const next = new Set(this.selection);
    if (this.primary) next.add(this.primary);
    if (next.has(id) && next.size > 1) {
      next.delete(id);
      this.setSelection(next);
    } else {
      next.add(id);
      this.setSelection(next, id);
    }
  }

  /** Drops ids that no longer exist; emits only when something changed. */
  reconcileSelection(exists: (id: string) => boolean): void {
    const kept = [...this.selection].filter(exists);
    const lead = this.primary && exists(this.primary) ? this.primary : (kept[0] ?? null);
    if (kept.length === this.selection.size && lead === this.primary) return;
    this.setSelection(kept, lead);
  }

  get mode(): InteractionMode {
    return this.current;
  }

  get modeKind(): InteractionKind | 'idle' {
    return modeKind(this.current);
  }

  is(kind: InteractionKind): boolean {
    return this.modeKind === kind;
  }

  /** Enters `next`, exiting whatever mode was active; listeners tear the prior mode down. */
  setMode(next: InteractionMode): void {
    const prev = this.current;
    if (prev === next) return;
    this.current = next;
    this.emit({ kind: 'mode', prev, next });
  }

  /** Returns to idle only when `kind` is the active mode. */
  leaveMode(kind: InteractionKind): boolean {
    if (!this.is(kind)) return false;
    this.setMode('idle');
    return true;
  }

  get assetMode(): AssetMode {
    return this.workstationAssetMode;
  }

  setAssetMode(mode: AssetMode): void {
    if (this.workstationAssetMode === mode) return;
    this.workstationAssetMode = mode;
    this.emit({ kind: 'assetMode', assetMode: mode });
  }

  setReadability(patch: Partial<ReadabilityState>): void {
    Object.assign(this.readability, patch);
    this.emit({ kind: 'readability' });
  }
}
