import {
  CLASSIC_BLOCK_METRES,
  listAllNodes,
  metresToClassicLightRadius,
  resolveBlockSnapshot,
  UNITS_PER_METRE,
  type AstrolabeDocument,
  type ClassicBsa,
  type ClassicObjectSnapshot,
  type DocComponent,
  type DocNode,
  type RdbBlockData,
  type RdbObject,
  type Vec3,
} from '@astrolabe/core';
import {
  appendObjectToSnapshot,
  addModelSlotToSnapshot,
  clampLocalRdbCoord,
  clampRdbDuration,
  clampRdbMagnitude,
  EXIT_DOOR_MODEL_ID,
  makeDiag,
  packStartingLock,
  type FlattenedInput,
} from './sharedPasses.ts';
import { fallbackBlockTarget, findCustomCellAt, findOwningClassicBlock, ORPHAN_KEY, rdbRotation } from './project/classicEmit.ts';
import { drivenAction } from './project/drivenAction.ts';
import { cellFlagsDiffer } from './project/cellFlags.ts';
import { PinnedObjects } from './project/pinnedObjects.ts';
import { exportedStart, leadWithStart } from './project/startMarker.ts';
import { separateScaledModels } from './project/companionData.ts';
import type { ConservationLedgerEntry, DiagnosticItem } from './types.ts';

export interface CellEditState {
  roomNodeId: string;
  originalBlockName: string;
  forkedBlockName: string | null;
  bsaIndex: number;
  bsaPosition: number;
  base: ClassicObjectSnapshot;
  edited: ClassicObjectSnapshot;
  /** The source block came from an imported file, so no installed game has it. */
  fromJson?: boolean;
  mutated: boolean;
}

export interface ObjectRef {
  blockKey: string;
  objIdx: number;
  rootIdx?: number;
}

export interface PendingActionLink {
  node: DocNode;
  componentIndex: number;
  ledgerIndex: number;
  blockKey: string;
  sourceRootIdx?: number;
  sourceObjIdx: number;
  targetNodeId: string;
  actionFlag: number;
  triggerFlag: number;
}

export interface ScaleOverrideRecord {
  nodeId: string;
  blockName: string;
  scale: Vec3;
}

export interface CrossBlockLinkRecord {
  sourceNodeId: string;
  targetNodeId: string;
  sourceBlockKey: string;
  targetBlockKey: string | null;
  actionFlag: number;
  triggerFlag: number;
}

// The inspector and the DFO export each show their own color for a light that has none set.
const DEFAULT_LIGHT_COLORS = new Set(['#ffc770', '#ffc870']);

/** Classic lights have no color; returns the color an export loses, after reporting it. */
export function droppedLightColor(node: DocNode, componentIndex: number, color: string | undefined, diagnostics: DiagnosticItem[]): string | undefined {
  if (!color || DEFAULT_LIGHT_COLORS.has(color.toLowerCase())) return undefined;
  diagnostics.push(makeDiag('info', node, componentIndex, 'adapted', 'LIGHT_COLOR_DROPPED', `Classic lights have no color, so '${node.name}' exports without ${color}.`));
  return color;
}

export function hasNonUnitScale(s: Vec3): boolean {
  return Math.abs(s[0] - 1) > 0.01 || Math.abs(s[1] - 1) > 0.01 || Math.abs(s[2] - 1) > 0.01;
}

export function allocateForkedBlockName(usedNames: Set<string>, seq: { n: number }, tag = ''): string {
  while (true) {
    const candidate = `AST${tag}${String(seq.n++).padStart(5, '0')}.RDB`;
    if (!usedNames.has(candidate)) {
      usedNames.add(candidate);
      return candidate;
    }
  }
}

/**
 * Copies the source block of every classic cell, writes the edits of its imported objects into the copy,
 * and gives each cell that differs from its source block a new name.
 */
export function buildCellEditStates(
  doc: AstrolabeDocument,
  inputs: readonly FlattenedInput[],
  diagnostics: DiagnosticItem[],
  blocksBsa?: ClassicBsa,
  customGeometry = false,
  blockTag = '',
  separateScaled = false,
): { cells: Map<string, CellEditState>; overrides: Map<string, string>; pins: PinnedObjects } {
  const cells = new Map<string, CellEditState>();
  const usedNames = new Set<string>();

  for (const item of inputs) {
    if (item.component?.kind !== 'gridCell') continue;
    usedNames.add(item.component.blockName);
    const pin = item.node.components.find((c) => c.kind === 'classicPin');
    const snap = pin?.kind === 'classicPin' ? resolveBlockSnapshot(doc, pin) : undefined;
    if (!snap || pin?.kind !== 'classicPin') continue;
    const fromJson = snap.source === 'json';
    cells.set(item.node.id, {
      roomNodeId: item.node.id,
      originalBlockName: item.component.blockName,
      forkedBlockName: null,
      bsaIndex: pin.bsaIndex,
      bsaPosition: snap.bsaPosition ?? blocksBsa?.entries[pin.bsaIndex]?.offset ?? 0,
      base: structuredClone(snap),
      edited: structuredClone(snap),
      fromJson,
      mutated: fromJson || cellFlagsDiffer(item.component, snap),
    });
  }

  const pins = new PinnedObjects(doc, cells, diagnostics);
  for (const { node, component: comp } of inputs) {
    const isInjectedKind =
      comp?.kind === 'archRef' || comp?.kind === 'light' || comp?.kind === 'flat' ||
      comp?.kind === 'spawn' || comp?.kind === 'exit' || comp?.kind === 'trigger' ||
      comp?.kind === 'actionLink' || comp?.kind === 'encounter' || comp?.kind === 'loot' ||
      (customGeometry && (comp?.kind === 'prim' || comp?.kind === 'mesh'));
    if (!isInjectedKind || pins.covers(node, comp.kind)) continue;
    const cell = cells.get(findOwningClassicBlock(doc, node)?.roomNodeId ?? '');
    if (cell) cell.mutated = true;
  }
  forkCrossBlockTargets(doc, inputs, cells, pins);

  if (separateScaled) separateScaledModels(Object.values(doc.nodes), cells, pins, (n) => hasNonUnitScale(n.s));

  const seq = { n: 1 };
  const overrides = new Map<string, string>();
  for (const cell of cells.values()) {
    if (!cell.mutated) continue;
    const forked = allocateForkedBlockName(usedNames, seq, blockTag);
    cell.forkedBlockName = forked;
    overrides.set(cell.roomNodeId, forked);
  }
  return { cells, overrides, pins };
}

/** A link from another block gives its target an action, which changes the target's block too. */
function forkCrossBlockTargets(doc: AstrolabeDocument, inputs: readonly FlattenedInput[], cells: ReadonlyMap<string, CellEditState>, pins: PinnedObjects): void {
  for (const { node, component } of inputs) {
    const ref = component?.kind === 'actionLink' && component.targetNodeId ? pins.refs.get(component.targetNodeId) : undefined;
    const cell = ref && ref.blockKey !== findOwningClassicBlock(doc, node)?.roomNodeId ? cells.get(ref.blockKey) : undefined;
    if (ref && cell?.edited.roots[ref.rootIdx]?.objects[ref.objIdx]?.model?.action.flags === 0) cell.mutated = true;
  }
}

/** Gives a link target the action that the link drives, unless it has one of its own. */
function driveTarget(target: RdbObject, link: PendingActionLink): void {
  if (!target.model || (target.model.actionOffset !== 0 && target.model.action.flags !== 0)) return;
  target.model.actionOffset = target.position + 8;
  target.model.action.position = target.position + 8;
  if (target.model.action.flags === 0) Object.assign(target.model.action, drivenAction(link));
}

export interface CustomCellTarget {
  roomNodeId: string;
  blockName: string;
  outPath: string;
  gridX: number;
  gridZ: number;
  block: RdbBlockData;
}

function findParentCustomCell(
  doc: AstrolabeDocument,
  node: DocNode,
  customCells?: ReadonlyMap<string, CustomCellTarget>,
): CustomCellTarget | undefined {
  if (!customCells || customCells.size === 0) return undefined;
  let cur: DocNode | undefined = node;
  const seen = new Set<string>([node.id]);
  while (cur) {
    const hit = customCells.get(cur.id);
    if (hit) return hit;
    if (!cur.parentId || seen.has(cur.parentId)) break;
    seen.add(cur.parentId);
    cur = doc.nodes[cur.parentId];
  }
  return findCustomCellAt(node, customCells);
}

function resolveBlockTargetForCell(
  doc: AstrolabeDocument,
  node: DocNode,
  cells: ReadonlyMap<string, CellEditState>,
  customBlock: RdbBlockData,
  customBlockPath: string,
  cellOutPath: (cell: CellEditState) => string,
  forceCustom = false,
  customCells?: ReadonlyMap<string, CustomCellTarget>,
): { blockKey: string; outPath: string; targetBlock: { modelRefs: RdbBlockData['modelRefs']; roots: Array<{ offset: number; objects: RdbObject[] }> }; localT: [number, number, number] } {
  const parentRef = forceCustom ? null : findOwningClassicBlock(doc, node);
  const cell = parentRef ? cells.get(parentRef.roomNodeId) : undefined;
  if (parentRef && cell) {
    return {
      blockKey: parentRef.roomNodeId,
      outPath: cellOutPath(cell),
      targetBlock: cell.edited,
      localT: [
        clampLocalRdbCoord((node.t[0] - parentRef.gridX * CLASSIC_BLOCK_METRES) * UNITS_PER_METRE),
        clampLocalRdbCoord(-node.t[1] * UNITS_PER_METRE),
        clampLocalRdbCoord((node.t[2] - parentRef.gridZ * CLASSIC_BLOCK_METRES) * UNITS_PER_METRE),
      ],
    };
  }
  const customCell = findParentCustomCell(doc, node, customCells);
  if (customCell) {
    return {
      blockKey: customCell.roomNodeId,
      outPath: customCell.outPath,
      targetBlock: customCell.block,
      localT: [
        clampLocalRdbCoord((node.t[0] - customCell.gridX * CLASSIC_BLOCK_METRES) * UNITS_PER_METRE),
        clampLocalRdbCoord(-node.t[1] * UNITS_PER_METRE),
        clampLocalRdbCoord((node.t[2] - customCell.gridZ * CLASSIC_BLOCK_METRES) * UNITS_PER_METRE),
      ],
    };
  }
  return fallbackBlockTarget(cells, node, customBlock, customBlockPath, cellOutPath);
}

/** Wires same-block RDB action chains (ensuring door flags) and reports cross-block links honestly. */
function resolvePendingActionLinks(
  pendingLinks: readonly PendingActionLink[],
  nodeObjRef: ReadonlyMap<string, ObjectRef>,
  pins: PinnedObjects,
  cells: ReadonlyMap<string, CellEditState>,
  customBlock: RdbBlockData,
  runtimeOutPath: string,
  ledger: ConservationLedgerEntry[],
  diagnostics: DiagnosticItem[],
  customCells?: ReadonlyMap<string, CustomCellTarget>,
): CrossBlockLinkRecord[] {
  const crossBlockLinks: CrossBlockLinkRecord[] = [];
  for (const link of [...pins.pendingLinks, ...pendingLinks]) {
    const targetRef = nodeObjRef.get(link.targetNodeId) ?? pins.refs.get(link.targetNodeId);
    const blockOf = (key: string) => (key === '__custom__' ? customBlock : cells.get(key)?.edited ?? customCells?.get(key)?.block);
    const tgtBlock = blockOf(link.blockKey);
    const dstBlock = targetRef ? blockOf(targetRef.blockKey) : undefined;
    if (!tgtBlock || !targetRef || !dstBlock || dstBlock !== tgtBlock) {
      const far = targetRef && dstBlock?.roots[targetRef.rootIdx ?? 0]?.objects[targetRef.objIdx];
      if (far) driveTarget(far, link);
      diagnostics.push(
        makeDiag(
          'warn',
          link.node,
          link.componentIndex,
          'adapted',
          'CROSS_BLOCK_ACTION_LINK',
          `Action link on '${link.node.name}' targets '${link.targetNodeId}' outside block '${link.blockKey}'; recorded in ${runtimeOutPath} (runtimeRequired).`,
        ),
      );
      const entry = ledger[link.ledgerIndex] ?? ledger.find((e) => e.nodeId === link.node.id && e.componentIndex === link.componentIndex);
      if (entry) {
        entry.disposition = 'adapted';
        entry.runtimeRequired = true;
        entry.reason = `Cross-block action link -> '${link.targetNodeId}' lowered to ${runtimeOutPath}.`;
        if (!entry.outputPaths.includes(runtimeOutPath)) entry.outputPaths.push(runtimeOutPath);
      }
      crossBlockLinks.push({
        sourceNodeId: link.node.id,
        targetNodeId: link.targetNodeId,
        sourceBlockKey: link.blockKey,
        targetBlockKey: targetRef?.blockKey ?? null,
        actionFlag: link.actionFlag,
        triggerFlag: link.triggerFlag,
      });
      continue;
    }
    const [srcRoot, tgtRoot] = [link.sourceRootIdx ?? 0, targetRef.rootIdx ?? 0];
    const src = tgtBlock.roots[srcRoot]!.objects[link.sourceObjIdx];
    const tgt = tgtBlock.roots[tgtRoot]!.objects[targetRef.objIdx];
    if (src?.flat && tgt) src.flat.nextObjectOffset = tgt.position;
    if (src?.model && tgt) {
      src.model.action.nextObjectOffset = tgt.position;
      src.model.action.nextObjectIndex = srcRoot === tgtRoot ? targetRef.objIdx : -1;
      if (tgt.model) {
        tgt.model.action.previousObjectOffset = src.position;
        driveTarget(tgt, link);
      }
    }
  }
  return crossBlockLinks;
}

function appendUniqueObjToTarget(
  targetBlock: { roots: Array<{ offset: number; objects: RdbObject[] }> },
  blockKey: string,
  node: DocNode,
  obj: Omit<RdbObject, 'position' | 'index'>,
  nodeObjRef: Map<string, ObjectRef>,
): number {
  const { idx } = appendObjectToSnapshot(targetBlock, obj);
  if ((obj.type === 'Model' || obj.type === 'Flat') && !nodeObjRef.has(node.id)) {
    nodeObjRef.set(node.id, { blockKey, objIdx: idx });
  }
  return idx;
}

type AnyPlaced = { node: DocNode; componentIndex: number; component: DocComponent };

export type Placed<K extends DocComponent['kind']> = AnyPlaced & { component: Extract<DocComponent, { kind: K }> };

type NewObject = Omit<RdbObject, 'position' | 'index'>;
type BlockTarget = ReturnType<typeof resolveBlockTargetForCell>;
type LocalT = BlockTarget['localT'];
type RdbFlat = NonNullable<RdbObject['flat']>;
type ModelFields = { nextObjectOffset: number; flags?: number; soundIndex?: number };

export function modelObject(node: DocNode, [x, y, z]: LocalT, modelIndex: number, { nextObjectOffset, flags = 0, soundIndex = 0 }: ModelFields): NewObject {
  return {
    x, y, z, type: 'Model',
    model: { ...rdbRotation(node), modelIndex, triggerFlagStartingLock: 0, soundIndex, actionOffset: 0, action: { position: 0, axis: 0, duration: 0, magnitude: 0, nextObjectOffset, flags, previousObjectOffset: -1, nextObjectIndex: -1 } },
  };
}

function flatObject([x, y, z]: LocalT, textureArchive: number, textureRecord: number, fields: Partial<RdbFlat> = {}): NewObject {
  return {
    x, y, z, type: 'Flat',
    flat: { position: 0, textureArchive, textureRecord, flags: 0, magnitude: 0, soundIndex: 0, factionOrMobileId: 0, nextObjectOffset: -1, action: 0, ...fields },
  };
}

export interface ClassicLoweringOptions {
  doc: AstrolabeDocument;
  cells: ReadonlyMap<string, CellEditState>;
  customCells: ReadonlyMap<string, CustomCellTarget>;
  pins: PinnedObjects;
  customBlock: RdbBlockData;
  customBlockPath: string;
  cellOutPath: (cell: CellEditState) => string;
  /** The file this target writes non-unit scales to, and the verb its diagnostic uses for it. */
  scalePath: string;
  scaleVerb: 'written to' | 'exported to';
  ledger: ConservationLedgerEntry[];
  diagnostics: DiagnosticItem[];
}

/** Places document components in RDB blocks for the targets that write them; each target supplies its own wording. */
export class ClassicLowering {
  readonly nodeObjRef = new Map<string, ObjectRef>();
  readonly pendingLinks: PendingActionLink[] = [];
  readonly scaleOverrides: ScaleOverrideRecord[] = [];

  private readonly start: DocNode | undefined;

  constructor(private readonly o: ClassicLoweringOptions) {
    this.start = exportedStart(o.doc);
  }

  resolve(node: DocNode, forceCustom = false): BlockTarget {
    const { doc, cells, customBlock, customBlockPath, cellOutPath, customCells } = this.o;
    return resolveBlockTargetForCell(doc, node, cells, customBlock, customBlockPath, cellOutPath, forceCustom, customCells);
  }

  append(tgt: BlockTarget, node: DocNode, object: NewObject): number {
    return appendUniqueObjToTarget(tgt.targetBlock, tgt.blockKey, node, object, this.nodeObjRef);
  }

  row(
    { node, componentIndex, component }: AnyPlaced,
    disposition: ConservationLedgerEntry['disposition'],
    reason: string,
    outputPaths: string[],
    extra: Partial<ConservationLedgerEntry> = {},
  ): void {
    this.o.ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition, reason, outputPaths, ...extra });
  }

  /** Returns the model slot, or -1 after reporting that the block's table is full. */
  claimSlot(item: AnyPlaced, tgt: BlockTarget, modelId: number, description: string, what: string, outputPaths: string[] = []): number {
    const slot = addModelSlotToSnapshot(tgt.targetBlock, modelId, description);
    if (slot < 0) {
      this.o.diagnostics.push(makeDiag('error', item.node, item.componentIndex, 'unsupported', 'MODEL_REF_TABLE_FULL', `No free RDB modelRef slot for ${what}.`));
      this.row(item, 'unsupported', 'All 750 modelRef slots occupied.', outputPaths);
    }
    return slot;
  }

  private noteScale({ node, componentIndex }: AnyPlaced, blockName: string, subject: string): void {
    this.scaleOverrides.push({ nodeId: node.id, blockName, scale: node.s });
    this.o.diagnostics.push(makeDiag('warn', node, componentIndex, 'adapted', 'NON_NATIVE_CLASSIC_SCALE', `Non-unit scale [${node.s.join(', ')}] on ${subject} ${this.o.scaleVerb} ${this.o.scalePath} (runtimeRequired).`));
  }

  /** A component of an imported object that its classicPin already writes. */
  adoptedPin(item: AnyPlaced, blockName: string, scaledReason: string): void {
    const { node, componentIndex, component } = item;
    const tgt = this.resolve(node);
    const scaled = component.kind === 'archRef' && hasNonUnitScale(node.s);
    const lost = component.kind === 'light' ? droppedLightColor(node, componentIndex, component.color, this.o.diagnostics) : undefined;
    if (scaled) this.noteScale(item, blockName, `'${node.name}'`);
    this.row(
      item,
      scaled || lost ? 'adapted' : 'native',
      scaled ? scaledReason : `Classic ${blockName} object handled via paired classicPin.${lost ? ` Color ${lost} is not exported.` : ''}`,
      scaled ? [tgt.outPath, this.o.scalePath] : [tgt.outPath],
      { runtimeRequired: scaled || undefined },
    );
  }

  classicPin(item: Placed<'classicPin'>, text: { code: string; missing: string; native: (outPath: string) => string; skipped: string }): void {
    const { node, componentIndex, component } = item;
    const tgt = this.resolve(node);
    const released = this.o.pins.isReleased(node);
    const hasCell = released || this.o.cells.has(node.id) || (tgt.blockKey !== '__custom__' && tgt.blockKey !== ORPHAN_KEY);
    if (!hasCell) this.o.diagnostics.push(makeDiag('warn', node, componentIndex, 'unsupported', text.code, text.missing));
    this.row(
      item,
      hasCell ? 'native' : 'unsupported',
      released ? `Copy of an object from ${component.blockName}; exported as its own object.` : hasCell ? text.native(tgt.outPath) : text.skipped,
      hasCell ? [tgt.outPath] : [],
    );
  }

  archRef(item: Placed<'archRef'>, flags: number, text: { scaledReason: (outPath: string) => string; nativeReason: (outPath: string) => string }): void {
    const { node, component } = item;
    const tgt = this.resolve(node);
    const slot = this.claimSlot(item, tgt, component.modelId, component.description ?? 'ARC', `ARCH3D #${component.modelId}`);
    if (slot < 0) return;
    this.append(tgt, node, modelObject(node, tgt.localT, slot, { nextObjectOffset: 0, flags }));
    const scaled = hasNonUnitScale(node.s);
    if (scaled) this.noteScale(item, tgt.blockKey, `ARCH3D #${component.modelId}`);
    this.row(
      item,
      scaled ? 'adapted' : 'native',
      scaled ? text.scaledReason(tgt.outPath) : text.nativeReason(tgt.outPath),
      scaled ? [tgt.outPath, this.o.scalePath] : [tgt.outPath],
      { runtimeRequired: scaled || undefined },
    );
  }

  light(item: Placed<'light'>, reason: (radius: number, outPath: string) => string): void {
    const { node, componentIndex, component } = item;
    const tgt = this.resolve(node);
    const [x, y, z] = tgt.localT;
    const radius = metresToClassicLightRadius(component.radius);
    this.append(tgt, node, { x, y, z, type: 'Light', light: { unknown1: component.unknown1 ?? 0, unknown2: component.unknown2 ?? 0, radius } });
    const lost = droppedLightColor(node, componentIndex, component.color, this.o.diagnostics);
    this.row(item, lost ? 'adapted' : 'native', `${reason(radius, tgt.outPath)}${lost ? ` Color ${lost} is not exported.` : ''}`, [tgt.outPath]);
  }

  /** Writes the billboard and returns where it went, for the target's own NPC handling and ledger row. */
  flat({ node, component }: Placed<'flat'>, npcPerson?: RdbFlat['npcPerson']): BlockTarget {
    const tgt = this.resolve(node);
    if (!this.o.pins.covers(node, 'flat')) {
      this.append(tgt, node, flatObject(tgt.localT, component.textureArchive, component.textureRecord, {
        flags: component.flags ?? 0,
        magnitude: component.magnitude ?? 0,
        soundIndex: component.soundIndex ?? 0,
        nextObjectOffset: this.o.pins.isReleased(node) ? -1 : component.nextObjectOffset ?? -1,
        action: component.action ?? 0,
        ...(npcPerson ? { npcPerson } : {}),
      }));
    }
    return tgt;
  }

  spawn(item: Placed<'spawn'>, reason: (outPath: string) => string): void {
    const { node, componentIndex } = item;
    if (node.id !== this.start?.id) {
      this.row(item, 'adapted', `Not written: the games use one start marker, and '${this.start?.name}' is the Player Start.`, []);
      return;
    }
    const tgt = this.resolve(node);
    const idx = this.append(tgt, node, flatObject(tgt.localT, 199, 10));
    leadWithStart(tgt.targetBlock, tgt.targetBlock.roots[0]!.objects[idx]!);
    const home = listAllNodes(this.o.doc).find((n) => n.components.some((c) => c.kind === 'gridCell' && c.isStartingBlock));
    const homeBlock = home && (this.o.cells.get(home.id)?.edited ?? this.o.customCells.get(home.id)?.block);
    if (homeBlock && homeBlock !== tgt.targetBlock) {
      this.o.diagnostics.push(makeDiag('warn', node, componentIndex, 'adapted', 'START_OUTSIDE_STARTING_BLOCK', `The games start the player in the starting block '${home.name}', but the Player Start '${node.name}' is in another block. Move it there, or make its block the starting block.`));
    }
    this.row(item, 'native', reason(tgt.outPath), [tgt.outPath]);
  }

  exit(item: Placed<'exit'>, reason: (outPath: string) => string): void {
    const tgt = this.resolve(item.node);
    const slot = this.claimSlot(item, tgt, EXIT_DOOR_MODEL_ID, 'EXT', `EXIT_DOOR_MODEL_ID (#${EXIT_DOOR_MODEL_ID})`);
    if (slot < 0) return;
    this.append(tgt, item.node, modelObject(item.node, tgt.localT, slot, { nextObjectOffset: -1 }));
    this.row(item, 'native', reason(tgt.outPath), [tgt.outPath]);
  }

  /**
   * Writes the action onto the node's own model, or onto the object `create` adds when the node has none.
   * `create` returns null after reporting that it cannot place one.
   */
  actionLink(
    item: Placed<'actionLink'>,
    create: (tgt: BlockTarget) => NewObject | null,
    reason: (object: RdbObject) => string,
  ): void {
    const { node, componentIndex, component } = item;
    const { cells, customCells, customBlock, customBlockPath, cellOutPath, diagnostics, ledger } = this.o;
    const blockOf = (key: string) => (key === '__custom__' ? customBlock : cells.get(key)?.edited ?? customCells.get(key)?.block);
    const existingRef = this.nodeObjRef.get(node.id);
    const existingBlock = existingRef ? blockOf(existingRef.blockKey) : undefined;
    const alreadyTrigger = existingRef !== undefined && (existingBlock?.roots[0]?.objects[existingRef.objIdx]?.type !== 'Model' || node.components.some((c, ci) => c.kind === 'trigger' && ci < componentIndex));
    let ref = alreadyTrigger ? undefined : existingRef;
    const tgt = this.resolve(node, ref?.blockKey === '__custom__');
    if (!ref) {
      const object = create(tgt);
      if (!object) return;
      ref = { blockKey: tgt.blockKey, objIdx: this.append(tgt, node, object) };
    }
    const cell = cells.get(ref.blockKey);
    const hostOut = ref.blockKey === '__custom__' ? customBlockPath : cell ? cellOutPath(cell) : customCells.get(ref.blockKey)!.outPath;
    const obj = blockOf(ref.blockKey)!.roots[0]!.objects[ref.objIdx]!;
    const dur = clampRdbDuration(component.duration);
    const mag = clampRdbMagnitude(component.magnitude);
    const lock = packStartingLock(component.triggerFlag, component.lockLevel);
    if (dur !== component.duration || mag !== component.magnitude || lock.clamped) {
      diagnostics.push(makeDiag('warn', node, componentIndex, 'adapted', 'ACTION_CLAMPED', `Action duration, magnitude, or lock level on '${node.name}' clamped to RDB bounds.`));
    }
    if (obj.model) {
      obj.model.triggerFlagStartingLock = lock.value;
      obj.model.soundIndex = component.soundIndex ?? obj.model.soundIndex;
      obj.model.actionOffset = obj.position + 8;
      obj.model.action = { position: obj.position + 8, axis: component.axis, duration: dur, magnitude: mag, nextObjectOffset: -1, flags: component.actionFlag, previousObjectOffset: obj.model.action.previousObjectOffset, nextObjectIndex: -1 };
    }
    const ledgerIndex = ledger.length;
    this.row(item, 'native', reason(obj), [hostOut]);
    if (component.targetNodeId) {
      this.pendingLinks.push({ node, componentIndex, ledgerIndex, blockKey: ref.blockKey, sourceObjIdx: ref.objIdx, targetNodeId: component.targetNodeId, actionFlag: component.actionFlag, triggerFlag: component.triggerFlag });
    }
  }

  /** Writes one 199.16 monster marker at each offset from the node. */
  encounter({ node, component }: Placed<'encounter'>, offsets: readonly (readonly [number, number])[]): BlockTarget {
    const tgt = this.resolve(node);
    const [ux, uy, uz] = tgt.localT;
    for (const [dx, dz] of offsets) {
      this.append(tgt, node, flatObject([ux + dx, uy, uz + dz], 199, 16, { magnitude: component.enemyId & 0xff, soundIndex: (component.enemyId >> 8) & 0xff, factionOrMobileId: component.enemyId }));
    }
    return tgt;
  }

  loot({ node, component }: Placed<'loot'>, textureArchive: number, textureRecord: number): BlockTarget {
    const tgt = this.resolve(node);
    this.append(tgt, node, flatObject(tgt.localT, textureArchive, textureRecord, { flags: component.lockLevel ?? 0, magnitude: 1 }));
    return tgt;
  }

  /** Call after every component is placed. */
  linkActions(runtimeOutPath: string): CrossBlockLinkRecord[] {
    const { pins, cells, customBlock, ledger, diagnostics, customCells } = this.o;
    return resolvePendingActionLinks(this.pendingLinks, this.nodeObjRef, pins, cells, customBlock, runtimeOutPath, ledger, diagnostics, customCells);
  }
}
