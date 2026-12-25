import {
  applyMat3, mat3ToRmbEuler, METRES_PER_UNIT, mulMat3, nodeRotationMat3, RMB_BLOCK_METRES, RMB_BLOCK_UNITS, RMB_NATURE_ARCHIVE_MAX, RMB_NATURE_ARCHIVE_MIN,
  rmbBuildingTransform, rmbEulerToMat3, rmbExteriorFlatWorldPos, rmbExteriorModelWorldTransform, rmbMiscFlatWorldPos, rmbMiscModelWorldTransform,
  type ClassicPinComponent, type DocNode, type FlatComponent, type Mat3, type RmbBlockRefComponent, type RmbRecordPath, type Vec3,
} from '@astrolabe/core';

export type RmbJson = Record<string, any>;
type Rec = Record<string, any>;
type Half = 'Exterior' | 'Interior';

export interface RmbStageView {
  id: string;
  name: string;
  kind?: string;
  nodes: Record<string, DocNode>;
}

/** One use of an imported block in a stage: its exterior placement, or one building's interior. */
export interface RmbPlacement {
  stage: RmbStageView;
  key: string;
  blockName: string;
  root: DocNode;
  /** Set for an interior stage. */
  building?: number;
  owned: DocNode[];
}

const MOVED_METRES = 0.005;
const TURNED = 2e-3;
const BLOCK_TILES = 16;
const EDITOR_FLATS = 199;
const DOOR_MODEL_BASE = 9000;
const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const LISTS = {
  models: ['Block3dObjectRecords', 'Num3dObjectRecords'],
  flats: ['BlockFlatObjectRecords', 'NumFlatObjectRecords'],
  people: ['BlockPeopleRecords', 'NumPeopleRecords'],
  doors: ['BlockDoorRecords', 'NumDoorRecords'],
} as const;

const comp = <K extends DocNode['components'][number]['kind']>(n: DocNode, kind: K) =>
  n.components.find((c): c is Extract<DocNode['components'][number], { kind: K }> => c.kind === kind);
const isNature = (archive: number): boolean => archive >= RMB_NATURE_ARCHIVE_MIN && archive <= RMB_NATURE_ARCHIVE_MAX;
const transpose = (m: Mat3): Mat3 => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
const minus = (a: readonly number[], b: readonly number[]): Vec3 => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
const moved = (d: Vec3): boolean => d.some((v) => Math.abs(v) > MOVED_METRES);
const turned = (a: Mat3, b: Mat3): boolean => a.some((v, i) => Math.abs(v - b[i]!) > TURNED);
const pathKey = (p: RmbRecordPath): string =>
  'x' in p ? `${p.section}:${p.x}:${p.z}` : 'list' in p ? `${p.section}:${p.buildingIndex}:${p.list}:${p.recordIndex}` : `${p.section}:${p.recordIndex}`;

/** The pin that ties a node to a record of an imported block. */
export function rmbPin(node: DocNode, key?: string): (ClassicPinComponent & { rmbPath: RmbRecordPath; snapshotKey: string }) | undefined {
  const pin = comp(node, 'classicPin');
  return pin?.rmbPath && pin.snapshotKey && (key === undefined || pin.snapshotKey === key) ? (pin as ReturnType<typeof rmbPin>) : undefined;
}

function rootAt(node: DocNode, roots: readonly RmbPlacement[]): RmbPlacement | undefined {
  const cell = (v: number): number => Math.floor(v / RMB_BLOCK_METRES);
  return roots.find((p) => {
    const at = minus(node.t, p.root.t);
    return cell(at[0]) === 0 && cell(at[2]) === 0;
  });
}

/** Every use of an imported block in a stage, with the nodes that belong to it. */
export function rmbPlacements(stage: RmbStageView): RmbPlacement[] {
  const nodes = Object.values(stage.nodes);
  const byRoot = new Map<string, RmbPlacement>();
  for (const root of nodes) {
    const ref: RmbBlockRefComponent | undefined = comp(root, 'rmbBlockRef');
    if (ref?.snapshotKey) byRoot.set(root.id, { stage, key: ref.snapshotKey, blockName: ref.blockName.toUpperCase(), root, owned: [] });
    else if (root.parentId === null && typeof root.meta?.rmbSnapshotKey === 'string' && typeof root.meta.buildingIndex === 'number') {
      byRoot.set(root.id, { stage, key: root.meta.rmbSnapshotKey, blockName: String(root.meta.rmbBlockName).toUpperCase(), root, building: root.meta.buildingIndex, owned: [] });
    }
  }
  if (byRoot.size === 0) return [];
  const all = [...byRoot.values()];
  const exteriors = all.filter((p) => p.building === undefined);
  for (const node of nodes) {
    let owner = byRoot.get(node.id);
    for (let cur = node, hops = 0; !owner && cur.parentId && hops < 256; hops++) {
      const parent = stage.nodes[cur.parentId];
      if (!parent) break;
      owner = byRoot.get(parent.id);
      cur = parent;
    }
    if (!owner) {
      const pin = rmbPin(node);
      const same = pin ? all.filter((p) => p.key === pin.snapshotKey && (p.building !== undefined) === (pin.rmbPath.section === 'buildingInterior')) : [];
      owner = rootAt(node, same) ?? same[0] ?? (all.length === 1 && all[0]!.building !== undefined ? all[0] : stage.kind === 'classic_exterior' ? rootAt(node, exteriors) : undefined);
    }
    owner?.owned.push(node);
  }
  return all;
}

/** Points a record at the node's position, keeping the file's numbers when the node did not move. */
function place(rec: Rec, node: DocNode, origin: Vec3, expected: Vec3, frame: Mat3, yUp = false): void {
  const delta = minus(minus(node.t, origin), expected);
  if (!moved(delta)) return;
  const local = applyMat3(transpose(frame), delta).map((v) => v / METRES_PER_UNIT);
  rec.XPos = Math.round((rec.XPos ?? 0) + local[0]!);
  rec.YPos = Math.round((rec.YPos ?? 0) + (yUp ? local[1]! : -local[1]!));
  rec.ZPos = Math.round((rec.ZPos ?? 0) + local[2]!);
}

function turn(rec: Rec, node: DocNode, expected: Mat3, frame: Mat3, yawOnly = false): void {
  const mat = nodeRotationMat3(node);
  if (!turned(mat, expected)) return;
  const [x, y, z] = mat3ToRmbEuler(mulMat3(transpose(frame), mat)).map((v) => v & 2047) as [number, number, number];
  rec.YRotation = y;
  if (yawOnly) return;
  rec.XRotation = x;
  rec.ZRotation = z;
}

const xyz = (rec: Rec) => ({ xPos: rec.XPos ?? 0, yPos: rec.YPos ?? 0, zPos: rec.ZPos ?? 0 });
const spin = (rec: Rec) => ({ xRotation: rec.XRotation ?? 0, yRotation: rec.YRotation ?? 0, zRotation: rec.ZRotation ?? 0 });

function setModel(rec: Rec, node: DocNode): void {
  const id = comp(node, 'archRef')?.modelId;
  if (id !== undefined && id !== (rec.ModelIdNum || Number(rec.ModelId))) {
    rec.ModelId = String(id);
    rec.ModelIdNum = id;
  }
  (['XScale', 'YScale', 'ZScale'] as const).forEach((k, i) => {
    if (Math.abs((rec[k] || 1) - node.s[i]!) > 1e-4) rec[k] = node.s[i];
  });
}

/** Nature sprites are shown in the stage's climate and swapped again by the game, so only a real change is written. */
function setFlat(rec: Rec, flat: FlatComponent | undefined): void {
  if (!flat) return;
  const archive = isNature(flat.textureArchive) && isNature(rec.TextureArchive ?? 0) ? rec.TextureArchive : flat.textureArchive;
  if (archive !== rec.TextureArchive || flat.textureRecord !== rec.TextureRecord) {
    rec.TextureArchive = archive;
    rec.TextureRecord = flat.textureRecord;
    if ('TextureBitfield' in rec) rec.TextureBitfield = (archive << 7) | (flat.textureRecord & 0x7f);
  }
  if ((flat.flags ?? 0) !== (rec.Flags ?? 0)) rec.Flags = flat.flags ?? 0;
}

const newModel = (): Rec => ({ ModelId: '', ModelIdNum: 0, ObjectType: 0, XPos: 0, YPos: 0, ZPos: 0, XRotation: 0, YRotation: 0, ZRotation: 0 });
const newFlat = (flat: FlatComponent): Rec => ({ Position: 0, XPos: 0, YPos: 0, ZPos: 0, TextureArchive: flat.textureArchive, TextureRecord: flat.textureRecord, FactionID: 0, Flags: flat.flags ?? 0 });

function setCount(header: Rec | undefined, name: string, before: number, after: number): void {
  if (header && name in header && before !== after) header[name] = after;
}

/** Splits owned nodes into the one that stands for each record, and everything the user added. */
function claimRecords(nodes: readonly DocNode[], key: string, wanted: (p: RmbRecordPath) => boolean) {
  const claims = new Map<string, DocNode>();
  const added: DocNode[] = [];
  for (const node of nodes) {
    const pin = rmbPin(node, key);
    const id = pin && wanted(pin.rmbPath) ? pathKey(pin.rmbPath) : undefined;
    if (id && !claims.has(id)) claims.set(id, node);
    else added.push(node);
  }
  return { claims, added };
}

export const hidden = (node: DocNode): boolean => ['hide', 'detach'].includes(comp(node, 'classicPin')?.mode ?? '');

/** Drops deleted records and rewrites edited ones; records that never had a node stay as they are. */
function editRecords(list: Rec[], shown: (rec: Rec) => boolean, nodeFor: (index: number) => DocNode | undefined, edit: (rec: Rec, node: DocNode) => void): Rec[] {
  return list.flatMap((rec, i) => {
    if (!shown(rec)) return [rec];
    const node = nodeFor(i);
    if (!node || hidden(node)) return [];
    edit(rec, node);
    return [rec];
  });
}

function editHalf(half: Rec, list: keyof typeof LISTS, shown: (rec: Rec) => boolean, nodeFor: (i: number) => DocNode | undefined, edit: (rec: Rec, node: DocNode) => void, extra: Rec[] = []): void {
  const [name, count] = LISTS[list];
  const before: Rec[] = half[name] ?? [];
  const length = before.length;
  const after = [...editRecords(before, shown, nodeFor, edit), ...extra];
  if (half[name] || after.length > 0) half[name] = after;
  setCount(half.Header, count, length, after.length);
}

function addedRecords(nodes: readonly DocNode[], fill: (rec: Rec, node: DocNode, kind: 'model' | 'flat') => void): { models: Rec[]; flats: Rec[]; people: Rec[] } {
  const out = { models: [] as Rec[], flats: [] as Rec[], people: [] as Rec[] };
  for (const node of nodes) {
    if (hidden(node)) continue;
    const flat = comp(node, 'flat');
    if (comp(node, 'archRef')) {
      const rec = newModel();
      setModel(rec, node);
      fill(rec, node, 'model');
      out.models.push(rec);
    } else if (flat) {
      const rec = newFlat(flat);
      fill(rec, node, 'flat');
      (flat.npcProfile ? out.people : out.flats).push(rec);
    }
  }
  return out;
}

const EVERY = (): boolean => true;
const building = (rec: Rec) => ({ xPos: rec.XPos ?? 0, zPos: rec.ZPos ?? 0, yRotation: rec.YRotation ?? 0 });

function editBuilding(sub: Rec, bi: number, node: DocNode | undefined, claims: ReadonlyMap<string, DocNode>, origin: Vec3): void {
  if (node) {
    const base = rmbBuildingTransform(building(sub));
    const delta = minus(minus(node.t, origin), base.origin);
    const mat = nodeRotationMat3(node);
    if (moved([delta[0], 0, delta[2]])) {
      sub.XPos = Math.round((node.t[0] - origin[0]) / METRES_PER_UNIT);
      sub.ZPos = Math.round(RMB_BLOCK_UNITS - (node.t[2] - origin[2]) / METRES_PER_UNIT);
    }
    if (turned(mat, base.mat)) sub.YRotation = mat3ToRmbEuler(mat)[1] & 2047;
  }
  const at = building(sub);
  const frame = rmbBuildingTransform(at).mat;
  const half: Rec = (sub.Exterior ??= {});
  const nodeFor = (list: string) => (i: number) => claims.get(`buildingExterior:${bi}:${list}:${i}`);
  const flat = (rec: Rec, n: DocNode): void => {
    setFlat(rec, comp(n, 'flat'));
    place(rec, n, origin, rmbExteriorFlatWorldPos(at, { ...xyz(rec), textureArchive: rec.TextureArchive ?? 0 }), frame);
  };
  editHalf(half, 'models', EVERY, nodeFor('models'), (rec, n) => {
    const base = rmbExteriorModelWorldTransform(at, { ...xyz(rec), ...spin(rec) });
    setModel(rec, n);
    place(rec, n, origin, base.t, frame);
    turn(rec, n, base.mat, frame);
  });
  editHalf(half, 'flats', (rec) => rec.TextureArchive !== EDITOR_FLATS, nodeFor('flats'), flat);
  editHalf(half, 'people', EVERY, nodeFor('people'), flat);
}

function editScenery(scenery: Rec[], claims: ReadonlyMap<string, DocNode>, origin: Vec3): DocNode[] {
  const loose: DocNode[] = [];
  const tile = RMB_BLOCK_METRES / BLOCK_TILES;
  for (let i = 0; i < scenery.length; i++) {
    const rec = scenery[i];
    if (!rec || !(rec.TextureRecord >= 1)) continue;
    const x = i % BLOCK_TILES;
    const z = BLOCK_TILES - 1 - Math.floor(i / BLOCK_TILES);
    const node = claims.get(`groundScenery:${x}:${z}`);
    const flat = node && comp(node, 'flat');
    const stays = node && flat && !hidden(node) && isNature(flat.textureArchive) && !moved(minus(minus(node.t, origin), [x * tile, 0, (z + 1) * tile]));
    if (stays) rec.TextureRecord = flat.textureRecord;
    else {
      rec.TextureRecord = -1;
      // A plant off its tile has no place in the tile list, so it becomes a loose sprite.
      if (node && !hidden(node)) loose.push(node);
    }
  }
  return loose;
}

export function applyExteriorEdits(block: Rec, p: RmbPlacement): void {
  const origin = p.root.t;
  const fld: Rec = (block.FldHeader ??= {});
  const buildings = p.owned.filter((n) => n.meta?.rmbSnapshotKey === p.key && typeof n.meta.buildingIndex === 'number');
  const originals = new Map<number, DocNode>();
  const copies: DocNode[] = [];
  for (const n of buildings) {
    const bi = n.meta!.buildingIndex as number;
    if (originals.has(bi)) copies.push(n);
    else originals.set(bi, n);
  }
  const copyOf = (n: DocNode): DocNode | undefined => {
    for (let cur: DocNode | undefined = n, hops = 0; cur && hops < 256; cur = cur.parentId ? p.stage.nodes[cur.parentId] : undefined, hops++) if (copies.includes(cur)) return cur;
    return undefined;
  };
  const inCopy = new Map<DocNode, DocNode[]>(copies.map((c) => [c, []]));
  const rest: DocNode[] = [];
  for (const n of p.owned) {
    const copy = copies.length > 0 ? copyOf(n) : undefined;
    if (copy) inCopy.get(copy)!.push(n);
    else rest.push(n);
  }
  const { claims, added } = claimRecords(rest, p.key, (path) => path.section !== 'buildingInterior');

  const subs: Rec[] = block.SubRecords ?? [];
  const placedAt = new Map(subs.map((s, bi) => [bi, JSON.stringify(building(s))]));
  const pristine = copies.length > 0 ? structuredClone(subs) : [];
  const kept = subs.map((_s, bi) => originals.has(bi) || [...claims.keys()].some((k) => k.startsWith(`buildingExterior:${bi}:`)));
  subs.forEach((sub, bi) => kept[bi] && editBuilding(sub, bi, originals.get(bi), claims, origin));
  const from = [...kept.keys()].filter((bi) => kept[bi]);
  const out = from.map((bi) => subs[bi]!);
  for (const copy of copies) {
    const bi = copy.meta!.buildingIndex as number;
    if (!pristine[bi]) continue;
    const sub = structuredClone(pristine[bi]!);
    const own = claimRecords(inCopy.get(copy)!, p.key, (path) => path.section === 'buildingExterior' && path.buildingIndex === bi);
    editBuilding(sub, bi, copy, own.claims, origin);
    added.push(...own.added);
    out.push(sub);
    from.push(bi);
  }
  if (from.length !== subs.length || from.some((bi, i) => bi !== i)) {
    for (const name of ['BuildingDataList', 'BlockPositions', 'BlockDataSizes']) {
      if (Array.isArray(fld[name]) && fld[name].length >= subs.length) fld[name] = from.map((bi) => structuredClone(fld[name][bi]));
    }
    setCount(fld, 'NumBlockDataRecords', subs.length, out.length);
    block.SubRecords = out;
  }
  out.forEach((s, i) => {
    const pos = Array.isArray(fld.BlockPositions) ? fld.BlockPositions[i] : undefined;
    if (pos && placedAt.get(from[i]!) !== JSON.stringify(building(s))) Object.assign(pos, { XPos: s.XPos, ZPos: s.ZPos, YRotation: s.YRotation });
  });

  const loose = editScenery(fld.GroundData?.GroundScenery ?? [], claims, origin);
  const fresh = addedRecords([...added, ...loose], (rec, n, kind) => {
    if (kind === 'flat') return place(rec, n, origin, rmbMiscFlatWorldPos(xyz(rec)), IDENTITY);
    place(rec, n, origin, rmbMiscModelWorldTransform({ ...xyz(rec), ...spin(rec) }).t, IDENTITY);
    turn(rec, n, IDENTITY, IDENTITY);
  });
  const misc = (name: string, count: string, nodeFor: (i: number) => DocNode | undefined, edit: (rec: Rec, n: DocNode) => void, extra: Rec[]): void => {
    const before: Rec[] = block[name] ?? [];
    const length = before.length;
    block[name] = [...editRecords(before, EVERY, nodeFor, edit), ...extra];
    setCount(fld, count, length, block[name].length);
  };
  misc('Misc3dObjectRecords', 'NumMisc3dObjectRecords', (i) => claims.get(`miscModel:${i}`), (rec, n) => {
    const base = rmbMiscModelWorldTransform({ ...xyz(rec), ...spin(rec) });
    setModel(rec, n);
    place(rec, n, origin, base.t, IDENTITY);
    turn(rec, n, base.mat, IDENTITY);
  }, fresh.models);
  misc('MiscFlatObjectRecords', 'NumMiscFlatObjectRecords', (i) => claims.get(`miscFlat:${i}`), (rec, n) => {
    setFlat(rec, comp(n, 'flat'));
    place(rec, n, origin, rmbMiscFlatWorldPos(xyz(rec)), IDENTITY);
  }, [...fresh.flats, ...fresh.people]);
}

const PROP_TYPE = 3;
const FLOOR_TYPE = 5;

export function applyInteriorEdits(block: Rec, p: RmbPlacement): void {
  const bi = p.building!;
  const sub: Rec | undefined = block.SubRecords?.[bi];
  if (!sub) return;
  const half: Rec = (sub.Interior ??= {});
  const origin = p.root.t;
  const { claims, added } = claimRecords(p.owned, p.key, (path) => path.section === 'buildingInterior' && path.buildingIndex === bi);
  const at = (rec: Rec): Vec3 => [(rec.XPos ?? 0) * METRES_PER_UNIT, -(rec.YPos ?? 0) * METRES_PER_UNIT, (rec.ZPos ?? 0) * METRES_PER_UNIT];
  const nodeFor = (list: string) => (i: number) => claims.get(`buildingInterior:${bi}:${list}:${i}`);
  const fresh = addedRecords(added, (rec, n, kind) => {
    place(rec, n, origin, at(rec), IDENTITY);
    if (kind === 'model') turn(rec, n, IDENTITY, IDENTITY);
  });
  editHalf(half, 'models', EVERY, nodeFor('models'), (rec, n) => {
    const expected = at(rec);
    if (rec.ObjectType === PROP_TYPE || rec.ObjectType === FLOOR_TYPE) {
      const start = comp(n, 'classicPin')?.fields?._origT;
      expected[1] = Array.isArray(start) && typeof start[1] === 'number' ? start[1] : n.t[1] - origin[1];
    }
    const mat = rmbEulerToMat3([rec.XRotation ?? 0, rec.YRotation ?? 0, rec.ZRotation ?? 0]);
    setModel(rec, n);
    place(rec, n, origin, expected, IDENTITY, rec.ObjectType === PROP_TYPE);
    turn(rec, n, mat, IDENTITY);
  }, fresh.models);
  const flat = (rec: Rec, n: DocNode): void => {
    setFlat(rec, comp(n, 'flat'));
    place(rec, n, origin, at(rec), IDENTITY);
  };
  editHalf(half, 'flats', EVERY, nodeFor('flats'), flat, fresh.flats);
  editHalf(half, 'people', EVERY, nodeFor('people'), flat, fresh.people);
  editHalf(half, 'doors', EVERY, nodeFor('doors'), (rec, n) => {
    const id = comp(n, 'archRef')?.modelId;
    const index = id === undefined ? -1 : id - DOOR_MODEL_BASE;
    if (index >= 0 && index !== Math.abs(rec.DoorModelIndex ?? 0) % 5) rec.DoorModelIndex = index;
    place(rec, n, origin, at(rec), IDENTITY);
    turn(rec, n, rmbEulerToMat3([0, rec.YRotation ?? 0, 0]), IDENTITY, true);
  });
}
