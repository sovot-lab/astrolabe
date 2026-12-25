import { CLASSIC_BLOCK_METRES, UNITS_PER_METRE, buildRoomFromRdbSnapshot, listAllNodes, metresToClassicLightRadius, type AstrolabeDocument, type ClassicPinComponent, type DocComponent, type DocNode, type RdbObject } from '@astrolabe/core';
import { addModelSlotToSnapshot, clampRdbDuration, clampRdbMagnitude, makeDiag, packStartingLock } from '../sharedPasses.ts';
import type { CellEditState, ObjectRef, PendingActionLink } from '../classicLowering.ts';
import type { DiagnosticItem } from '../types.ts';
import { findOwningClassicBlock, rdbRotation } from './classicEmit.ts';

type Kind = DocComponent['kind'];
type Comp<K extends Kind> = Extract<DocComponent, { kind: K }>;

interface PinnedObject extends ObjectRef {
  rootIdx: number;
  node: DocNode;
  pin: ClassicPinComponent;
  origin: DocNode;
}

const LEGACY_COVERED: ReadonlySet<Kind> = new Set<Kind>(['archRef', 'light', 'flat', 'spawn', 'exit', 'actionLink']);
const COVERED: Record<RdbObject['type'], ReadonlySet<Kind>> = {
  Model: new Set<Kind>(['archRef', 'actionLink']),
  Light: new Set<Kind>(['light']),
  Flat: new Set<Kind>(['flat', 'actionLink']),
};
const PRIMARY: Record<RdbObject['type'], Kind> = { Model: 'archRef', Light: 'light', Flat: 'flat' };

const comp = <K extends Kind>(node: DocNode, kind: K): Comp<K> | undefined => node.components.find((c): c is Comp<K> => c.kind === kind);
const objectPin = (node: DocNode): ClassicPinComponent | undefined => node.components.find((c): c is ClassicPinComponent => c.kind === 'classicPin' && c.rootIndex >= 0);
const isHiding = (pin: ClassicPinComponent): boolean => pin.mode === 'hide' || pin.mode === 'detach';
const units = (metres: number): number => Math.round(metres * UNITS_PER_METRE);

/** Links each imported node to the one block object it stands for, and writes its edits into the block copy. */
export class PinnedObjects {
  readonly refs = new Map<string, PinnedObject>();
  readonly pendingLinks: PendingActionLink[] = [];
  private readonly released = new Set<string>();
  private readonly npcEdits = new Set<string>();

  constructor(
    private readonly doc: AstrolabeDocument,
    private readonly cells: ReadonlyMap<string, CellEditState>,
    private readonly diagnostics: DiagnosticItem[],
  ) {
    const pinned = new Map<string, Array<{ node: DocNode; pin: ClassicPinComponent }>>();
    for (const node of listAllNodes(doc)) {
      const pin = objectPin(node);
      const cellId = pin ? findOwningClassicBlock(doc, node)?.roomNodeId : undefined;
      if (!pin || !cellId || !cells.has(cellId)) continue;
      const list = pinned.get(cellId);
      if (list) list.push({ node, pin });
      else pinned.set(cellId, [{ node, pin }]);
    }
    for (const cell of cells.values()) this.applyCell(cell, pinned.get(cell.roomNodeId) ?? []);
  }

  /** True when the block object already carries this component, so it must not be emitted a second time. */
  covers(node: DocNode, kind: Kind): boolean {
    const pin = objectPin(node);
    if (!pin || (pin.rmbPath && pin.snapshotKey)) return false;
    if (this.released.has(node.id)) return isHiding(pin) && LEGACY_COVERED.has(kind);
    const ref = this.refs.get(node.id);
    if (!ref) return LEGACY_COVERED.has(kind);
    return COVERED[this.objectOf(ref).type].has(kind);
  }

  isReleased(node: DocNode): boolean {
    return this.released.has(node.id);
  }

  hasNpcEdit(node: DocNode): boolean {
    return this.npcEdits.has(node.id);
  }

  private objectOf(ref: PinnedObject): RdbObject {
    return this.cells.get(ref.blockKey)!.edited.roots[ref.rootIdx]!.objects[ref.objIdx]!;
  }

  private applyCell(cell: CellEditState, pinned: ReadonlyArray<{ node: DocNode; pin: ClassicPinComponent }>): void {
    const room = this.doc.nodes[cell.roomNodeId];
    const grid = room ? comp(room, 'gridCell') : undefined;
    if (!room || !grid) return;
    const roomPin = comp(room, 'classicPin');
    const imported = buildRoomFromRdbSnapshot(cell.base, cell.originalBlockName, cell.bsaIndex, { id: room.id, gridX: grid.x, gridZ: grid.z });
    const origins = new Map<string, DocNode>(imported.children.map((n) => {
      const pin = objectPin(n)!;
      return [`${pin.rootIndex}:${pin.objectIndex}`, n];
    }));

    const claims = new Map<string, { node: DocNode; pin: ClassicPinComponent }>();
    for (const entry of pinned) {
      const key = `${entry.pin.rootIndex}:${entry.pin.objectIndex}`;
      const origin = origins.get(key);
      const held = claims.get(key);
      if (!origin || entry.pin.blockName !== (roomPin?.blockName ?? cell.originalBlockName) || (held && entry.node.id !== origin.id)) {
        this.released.add(entry.node.id);
        continue;
      }
      if (held) this.released.add(held.node.id);
      claims.set(key, entry);
    }

    if (claims.size === 0 && origins.size > 0) {
      this.diagnostics.push(makeDiag('warn', room, -1, 'adapted', 'CLASSIC_BLOCK_NOT_EXPANDED', `'${room.name}' has none of the original objects of ${cell.originalBlockName} in the project, so that block is exported with all of them. Delete the room to leave it out.`));
      return;
    }

    const shift = this.roomShift(cell, room, grid, claims, origins);
    for (const [key, { node, pin }] of claims) {
      this.refs.set(node.id, { blockKey: room.id, rootIdx: pin.rootIndex, objIdx: pin.objectIndex, node, pin, origin: origins.get(key)! });
    }
    for (const key of origins.keys()) {
      if (claims.has(key)) continue;
      const [r, o] = key.split(':').map(Number) as [number, number];
      hideObject(cell.edited.roots[r]!.objects[o]!);
      cell.mutated = true;
    }
    for (const { node } of claims.values()) this.applyNode(cell, this.refs.get(node.id)!, shift);
  }

  /** Offset of a room whose objects moved with it, such as a duplicated room; it is not an edit to each object. */
  private roomShift(cell: CellEditState, room: DocNode, grid: Comp<'gridCell'>, claims: ReadonlyMap<string, { node: DocNode }>, origins: ReadonlyMap<string, DocNode>): [number, number] {
    const dx = room.t[0] - grid.x * CLASSIC_BLOCK_METRES;
    const dz = room.t[2] - grid.z * CLASSIC_BLOCK_METRES;
    if (units(dx) === 0 && units(dz) === 0) return [0, 0];
    let along = 0;
    for (const [key, { node }] of claims) {
      const origin = origins.get(key)!;
      if (units(node.t[0] - origin.t[0] - dx) === 0 && units(node.t[2] - origin.t[2] - dz) === 0) along++;
    }
    if (along * 2 <= claims.size) return [0, 0];
    const offGrid = [dx, dz].some((d) => units(d) % units(CLASSIC_BLOCK_METRES) !== 0);
    if (offGrid) {
      this.diagnostics.push(makeDiag('warn', room, -1, 'adapted', 'CLASSIC_ROOM_OFF_GRID', `'${room.name}' is ${dx.toFixed(2)} m, ${dz.toFixed(2)} m away from grid cell (${grid.x}, ${grid.z}). ${cell.originalBlockName} is exported on the grid cell.`));
    }
    return [dx, dz];
  }

  private applyNode(cell: CellEditState, ref: PinnedObject, shift: readonly [number, number]): void {
    const { node, pin, origin } = ref;
    const obj = this.objectOf(ref);
    if (isHiding(pin) || !comp(node, PRIMARY[obj.type])) {
      hideObject(obj);
      cell.mutated = true;
      return;
    }
    let changed = pin.mode === 'set';
    const d = [node.t[0] - origin.t[0] - shift[0], node.t[1] - origin.t[1], node.t[2] - origin.t[2] - shift[1]] as const;
    if (d.some((v) => units(v) !== 0)) {
      obj.x = Math.round(obj.x + d[0] * UNITS_PER_METRE);
      obj.y = Math.round(obj.y - d[1] * UNITS_PER_METRE);
      obj.z = Math.round(obj.z + d[2] * UNITS_PER_METRE);
      changed = true;
    }
    if (obj.model) changed = this.applyModel(cell, ref, obj.model) || changed;
    if (obj.light) changed = applyLight(ref, obj.light) || changed;
    if (obj.flat) changed = this.applyFlat(ref, obj.flat) || changed;
    changed = this.applyAction(ref, obj) || changed;
    if (changed) cell.mutated = true;
  }

  private applyModel(cell: CellEditState, { node, origin }: PinnedObject, model: NonNullable<RdbObject['model']>): boolean {
    let changed = false;
    const next = rdbRotation(node);
    const prev = rdbRotation(origin);
    if (next.xRotation !== prev.xRotation || next.yRotation !== prev.yRotation || next.zRotation !== prev.zRotation) {
      Object.assign(model, next);
      changed = true;
    }
    const arch = comp(node, 'archRef')!;
    if (arch.modelId !== comp(origin, 'archRef')?.modelId) {
      const slot = addModelSlotToSnapshot(cell.edited, arch.modelId, arch.description ?? 'ARC');
      if (slot < 0) {
        this.diagnostics.push(makeDiag('error', node, node.components.indexOf(arch), 'unsupported', 'MODEL_REF_TABLE_FULL', `No free RDB modelRef slot for ARCH3D #${arch.modelId}; '${node.name}' keeps its original model.`));
      } else {
        model.modelIndex = slot;
        changed = true;
      }
    }
    return changed;
  }

  private applyFlat({ node, origin }: PinnedObject, flat: NonNullable<RdbObject['flat']>): boolean {
    const next = comp(node, 'flat')!;
    const prev = comp(origin, 'flat')!;
    let changed = false;
    for (const key of ['textureArchive', 'textureRecord', 'flags', 'magnitude', 'soundIndex', 'action'] as const) {
      const value = next[key];
      if (value === undefined || value === prev[key]) continue;
      flat[key] = value;
      changed = true;
    }
    if (changed) flat.factionOrMobileId = (flat.magnitude & 0xff) | ((flat.soundIndex & 0xff) << 8);
    if (JSON.stringify(next.npcProfile) !== JSON.stringify(prev.npcProfile)) {
      const np = next.npcProfile;
      flat.npcPerson = np ? { Name: np.name, Lines: np.lines, ...(np.dialogueNodes?.length ? { DialogueNodes: np.dialogueNodes } : {}) } : undefined;
      if (np) this.npcEdits.add(node.id);
      changed = true;
    }
    return changed;
  }

  private targetKey(blockKey: string, targetNodeId: string | undefined): string | undefined {
    const ref = targetNodeId ? this.refs.get(targetNodeId) : undefined;
    return ref && ref.blockKey === blockKey ? `${ref.rootIdx}:${ref.objIdx}` : targetNodeId;
  }

  private applyAction(ref: PinnedObject, obj: RdbObject): boolean {
    const { node, origin } = ref;
    const next = comp(node, 'actionLink');
    const prev = comp(origin, 'actionLink');
    if (!next && !prev) return false;
    if (!next) {
      if (obj.model) Object.assign(obj.model, { triggerFlagStartingLock: 0, soundIndex: 0, actionOffset: 0, action: { position: 0, axis: 0, duration: 0, magnitude: 0, nextObjectOffset: -1, flags: 0, previousObjectOffset: obj.model.action.previousObjectOffset, nextObjectIndex: -1 } });
      if (obj.flat) Object.assign(obj.flat, { action: 0, nextObjectOffset: -1 });
      return true;
    }
    const fieldsOf = (al: Comp<'actionLink'>): string => [al.triggerFlag, al.lockLevel ?? 0, al.actionFlag, al.axis, al.duration, al.magnitude, al.soundIndex ?? 0].join();
    let changed = false;
    if (!prev || fieldsOf(next) !== fieldsOf(prev)) {
      changed = true;
      if (obj.flat) obj.flat.action = next.actionFlag;
      if (obj.model) {
        const m = obj.model;
        const [duration, magnitude] = [clampRdbDuration(next.duration), clampRdbMagnitude(next.magnitude)];
        const lock = packStartingLock(next.triggerFlag, next.lockLevel);
        if (duration !== next.duration || magnitude !== next.magnitude || lock.clamped) {
          this.diagnostics.push(makeDiag('warn', node, node.components.indexOf(next), 'adapted', 'ACTION_CLAMPED', `Action duration, magnitude, or lock level on '${node.name}' clamped to RDB bounds.`));
        }
        m.triggerFlagStartingLock = lock.value;
        m.soundIndex = next.soundIndex ?? m.soundIndex;
        m.actionOffset = m.actionOffset || obj.position + 8;
        Object.assign(m.action, { position: m.actionOffset, axis: next.axis, duration, magnitude, flags: next.actionFlag }, prev ? {} : { nextObjectOffset: -1, nextObjectIndex: -1 });
      }
    }
    if (next.targetNodeId && !this.doc.nodes[next.targetNodeId] && prev?.targetNodeId) return changed;
    const imported = prev?.targetNodeId ? prev.targetNodeId.slice(prev.targetNodeId.lastIndexOf('-r') + 2).replace('-o', ':') : undefined;
    if (this.targetKey(ref.blockKey, next.targetNodeId) === imported) return changed;
    const host = obj.model ? obj.model.action : obj.flat;
    if (host) host.nextObjectOffset = -1;
    if (obj.model) obj.model.action.nextObjectIndex = -1;
    if (next.targetNodeId) {
      this.pendingLinks.push({ node, componentIndex: node.components.indexOf(next), ledgerIndex: -1, blockKey: ref.blockKey, sourceRootIdx: ref.rootIdx, sourceObjIdx: ref.objIdx, targetNodeId: next.targetNodeId, actionFlag: next.actionFlag, triggerFlag: next.triggerFlag });
    }
    return true;
  }
}

/** Moves an object out of the dungeon. Editor markers also lose their record, since a start or enemy marker works at any height. */
function hideObject(obj: RdbObject): void {
  Object.assign(obj, { x: 0, y: -32000, z: 0 });
  if (obj.flat?.textureArchive === 199) Object.assign(obj.flat, { textureRecord: 0, flags: 0, magnitude: 0, soundIndex: 0, factionOrMobileId: 0, action: 0, nextObjectOffset: -1 });
}

function applyLight({ node, pin, origin }: PinnedObject, light: NonNullable<RdbObject['light']>): boolean {
  const next = comp(node, 'light')!;
  const prev = comp(origin, 'light')!;
  // An explicit Radius field on the pin is raw classic RDB units, not meters.
  const radius = typeof pin.fields?.Radius === 'number' ? pin.fields.Radius : Math.abs(next.radius - prev.radius) > 1e-6 ? metresToClassicLightRadius(next.radius) : light.radius;
  if (radius === light.radius) return false;
  light.radius = radius;
  return true;
}
