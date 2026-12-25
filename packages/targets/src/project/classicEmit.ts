import { CLASSIC_BLOCK_METRES, UNITS_PER_METRE, listAllNodes, nodeFileRotation, resolveBlockSnapshot, type AstrolabeDocument, type DocNode, type RdbBlockData } from '@astrolabe/core';
import { rdbBlockFromJson } from '../classic/dfuJson.ts';
import { MAX_DUNGEONS } from '../classic/locationExport.ts';
import { clampLocalRdbCoord, findParentClassicBlock, type ParentClassicBlockRef } from '../sharedPasses.ts';
import type { CompiledOutputFile, ConservationLedgerEntry, ConservationSummary, DiagnosticItem } from '../types.ts';
import type { CellEditState, CustomCellTarget } from '../classicLowering.ts';
import { emptyRdbBlock } from './emptyRdbBlock.ts';

const CLASSIC_NAME = /^[A-Z]\d{7}\.RDB$/i;

export function isClassicBlockName(name: string): boolean {
  return CLASSIC_NAME.test(name);
}

/** The node's authoritative classic rotation (quaternion first), rounded to whole file units. */
export function rdbRotation(node: Pick<DocNode, 'r' | 'q'>): { xRotation: number; yRotation: number; zRotation: number } {
  const [xRotation, yRotation, zRotation] = nodeFileRotation(node).map((v) => Math.round(v));
  return { xRotation: xRotation!, yRotation: yRotation!, zRotation: zRotation! };
}

const inCell = (node: DocNode, gx: number, gz: number): boolean =>
  Math.floor(node.t[0] / CLASSIC_BLOCK_METRES) === gx && Math.floor(node.t[2] / CLASSIC_BLOCK_METRES) === gz;

const cellRefs = new WeakMap<AstrolabeDocument, ParentClassicBlockRef[]>();

function snapshotCells(doc: AstrolabeDocument): ParentClassicBlockRef[] {
  let refs = cellRefs.get(doc);
  if (refs) return refs;
  refs = [];
  for (const cand of listAllNodes(doc)) {
    const gc = cand.components.find((c) => c.kind === 'gridCell');
    const pin = cand.components.find((c) => c.kind === 'classicPin');
    const snap = pin?.kind === 'classicPin' ? resolveBlockSnapshot(doc, pin) : undefined;
    if (gc?.kind === 'gridCell' && pin?.kind === 'classicPin' && snap) {
      refs.push({ roomNodeId: cand.id, blockName: gc.blockName, gridX: gc.x, gridZ: gc.z, bsaIndex: pin.bsaIndex, bsaPosition: snap.bsaPosition });
    }
  }
  cellRefs.set(doc, refs);
  return refs;
}

function hasCellAncestor(doc: AstrolabeDocument, node: DocNode): boolean {
  for (let cur: DocNode | undefined = node, hops = 0; cur && hops < 256; cur = cur.parentId ? doc.nodes[cur.parentId] : undefined, hops++) {
    if (cur.components.some((c) => c.kind === 'gridCell')) return true;
  }
  return false;
}

/** Owning classic cell: the enclosing ancestor first, else the cell an imported object came from, else the one whose footprint holds the node. */
export function findOwningClassicBlock(doc: AstrolabeDocument, node: DocNode): ParentClassicBlockRef | null {
  const own = findParentClassicBlock(doc, node);
  if (own) return own;
  const pin = node.components.find((c) => c.kind === 'classicPin');
  if (pin?.kind === 'classicPin') {
    const from = snapshotCells(doc).filter((c) => c.blockName === pin.blockName);
    return from.find((c) => inCell(node, c.gridX, c.gridZ)) ?? from[0] ?? null;
  }
  if (hasCellAncestor(doc, node)) return null;
  return snapshotCells(doc).find((c) => inCell(node, c.gridX, c.gridZ)) ?? null;
}

export function findCustomCellAt(node: DocNode, customCells?: ReadonlyMap<string, CustomCellTarget>): CustomCellTarget | undefined {
  const all = [...(customCells?.values() ?? [])];
  // Saved projects can hold the cell of a loose room as the nearest one, not the one whose footprint holds it.
  const nearest = (v: number): number => Math.round(v / CLASSIC_BLOCK_METRES);
  return all.find((c) => inCell(node, c.gridX, c.gridZ)) ?? all.find((c) => nearest(node.t[0]) === c.gridX && nearest(node.t[2]) === c.gridZ);
}

function diag(code: string, nodeId: string, componentIndex: number, message: string): DiagnosticItem {
  return { id: `${code}:${nodeId}:${componentIndex}`, severity: 'error', nodeId, componentIndex, disposition: 'unsupported', code, message };
}

/** Rejects objects that landed in a fallback block no location cell references. Returns true when the block may be emitted. */
export function settleFallbackBlock(block: RdbBlockData, path: string, referenced: boolean, ledger: ConservationLedgerEntry[], diagnostics: DiagnosticItem[]): boolean {
  if (referenced) return true;
  for (const entry of ledger) {
    if (!entry.outputPaths.includes(path)) continue;
    entry.disposition = 'unsupported';
    entry.runtimeRequired = undefined;
    entry.reason = 'Not inside an editable classic cell (one with loaded block data), so no location references its block.';
    entry.outputPaths = entry.outputPaths.filter((p) => p !== path);
    diagnostics.push(diag('OBJECT_OUTSIDE_CELLS', entry.nodeId, entry.componentIndex, `'${entry.nodeName}' is not inside an editable classic cell and was not exported. Move it into a cell, or load ARENA2 so its classic cell can be edited.`));
  }
  return false;
}

/** Parses every emitted RDB block through the reader and checks the location references it. */
export function gateEmittedBlocks(files: readonly CompiledOutputFile[], referenced: ReadonlySet<string>, diagnostics: DiagnosticItem[]): boolean {
  let ok = true;
  for (const f of files) {
    const m = /^WorldData\/([^/]+\.RDB)\.json$/.exec(f.path);
    if (!m) continue;
    try {
      rdbBlockFromJson(JSON.parse(new TextDecoder().decode(f.bytes)));
    } catch (e) {
      ok = false;
      diagnostics.push(diag('RDB_ROUNDTRIP_FAILED', '', -1, `${f.path} is rejected by the block reader: ${(e as Error).message}`));
    }
    if (!referenced.has(m[1]!)) {
      ok = false;
      diagnostics.push(diag('RDB_BLOCK_UNREFERENCED', '', -1, `${f.path} is not referenced by the location.`));
    }
  }
  return ok;
}

export function gatedSummary(summary: ConservationSummary, ok: boolean): ConservationSummary {
  return ok ? summary : { ...summary, zeroSilentDrops: false, scoreLabel: `${summary.scoreLabel} · block gate failed` };
}

/** Keeps the dungeon number inside the signed int32 MapId range. */
export function boundDungeonNumber(dungeon: { number: number }, diagnostics: DiagnosticItem[]): void {
  const n = dungeon.number;
  if (Number.isInteger(n) && n >= 0 && n < MAX_DUNGEONS) return;
  dungeon.number = Math.min(MAX_DUNGEONS - 1, Math.max(0, Number.isFinite(n) ? Math.trunc(n) : 0));
  diagnostics.push({ ...diag('DUNGEON_NUMBER_OUT_OF_RANGE', '', -1, `Dungeon number ${n} is outside 0..${MAX_DUNGEONS - 1}; using ${dungeon.number}.`), severity: 'warn', disposition: 'adapted' });
}

export const ORPHAN_KEY = '__orphan__';

/** Registers a holding cell for objects outside every editable cell; it is never emitted. */
export function addOrphanCell(cells: Map<string, CellEditState>, customCellCount: number): void {
  if (cells.size === 0 && customCellCount === 0) return;
  const block = emptyRdbBlock();
  cells.set(ORPHAN_KEY, { roomNodeId: ORPHAN_KEY, originalBlockName: ORPHAN_KEY, forkedBlockName: '(unplaced)', bsaIndex: 0, bsaPosition: 0, base: block, edited: block, mutated: false });
}

export function settleOrphans(cells: ReadonlyMap<string, CellEditState>, cellOutPath: (cell: CellEditState) => string, ledger: ConservationLedgerEntry[], diagnostics: DiagnosticItem[]): void {
  const orphan = cells.get(ORPHAN_KEY);
  if (orphan) settleFallbackBlock(orphan.edited, cellOutPath(orphan), false, ledger, diagnostics);
}

const wrapUnits = (v: number): number => clampLocalRdbCoord((((v % CLASSIC_BLOCK_METRES) + CLASSIC_BLOCK_METRES) % CLASSIC_BLOCK_METRES) * UNITS_PER_METRE);

/** Target for a node no cell owns: the shared fallback block, or the orphan holding cell when the stage has cells. */
export function fallbackBlockTarget(cells: ReadonlyMap<string, CellEditState>, node: DocNode, customBlock: RdbBlockData, customBlockPath: string, cellOutPath: (cell: CellEditState) => string) {
  const orphan = cells.get(ORPHAN_KEY);
  return {
    blockKey: orphan ? ORPHAN_KEY : '__custom__',
    outPath: orphan ? cellOutPath(orphan) : customBlockPath,
    targetBlock: orphan ? orphan.edited : customBlock,
    localT: [wrapUnits(node.t[0]), clampLocalRdbCoord(-node.t[1] * UNITS_PER_METRE), wrapUnits(node.t[2])] as [number, number, number],
  };
}
