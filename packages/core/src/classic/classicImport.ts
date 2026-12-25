import type { AstrolabeDocument, ClassicObjectSnapshot, DocNode } from '../schema.ts';
import { AUTHORING_SCHEMA_VERSION } from '../schema.ts';
import { isClassicRotateAction } from '../classicActionRules.ts';
import { classicLightRadiusToMetres, METRES_PER_UNIT } from '../math.ts';
import { ByteReader, type ClassicBsa } from './bsaReader.ts';

const RDB_HEADER = 20;
const RDB_SLOTS = 750;
const RDB_ROOT_OFFSET = RDB_HEADER + RDB_SLOTS * 8 + RDB_SLOTS * 4 + 512;
const AXIS_LABELS: Readonly<Record<number, string>> = { 1: '-X', 2: '+X', 3: '-Y', 4: '+Y', 5: '-Z', 6: '+Z' };
const ACTION_VERBS: Readonly<Record<number, string>> = {
  0: 'Action Chain',
  0x01: 'Slide',
  0x08: 'Rotate',
  0x09: 'Cast Spell',
  0x0b: 'Show Text',
  0x0c: 'Text Prompt',
  0x0e: 'Teleport',
  0x10: 'Lock Door',
  0x11: 'Unlock Door',
  0x12: 'Open Door',
  0x14: 'Close Door',
  0x15: 'Hazard',
  0x16: 'Hazard',
  0x17: 'Hazard',
  0x18: 'Hazard',
  0x19: 'Hazard',
  0x1a: 'Poison',
  0x1e: 'Activate',
};

/** Formats classic RDB action metadata into a concise label. */
export function describeClassicAction(axis: number, actionFlag: number, magnitude: number, duration?: number): string {
  const ax = AXIS_LABELS[axis] ?? '';
  const verb = ACTION_VERBS[actionFlag] ?? `Action 0x${actionFlag.toString(16)}`;
  const unit =
    isClassicRotateAction(actionFlag)
      ? magnitude > 0 ? `${Math.round((magnitude / 512) * 90)}deg` : ''
      : actionFlag === 0x01 && magnitude > 0 ? `${(magnitude * 0.025).toFixed(1)}m` : '';
  const dur = duration !== undefined && duration > 0 ? ` (${duration}t)` : '';
  return [verb, ax, unit].filter(Boolean).join(' ') + dur;
}

function emptyAction() {
  return { position: 0, axis: 0, duration: 0, magnitude: 0, nextObjectOffset: 0, flags: 0, previousObjectOffset: -1, nextObjectIndex: -1 };
}

function addRepairModel(root: ClassicObjectSnapshot['roots'][number], x: number, y: number, z: number, modelIndex: number, yRotation: number): void {
  root.objects.push({
    position: 0, index: root.objects.length, x, y, z, type: 'Model',
    model: { xRotation: 0, yRotation, zRotation: 0, modelIndex, triggerFlagStartingLock: 0, soundIndex: 0, actionOffset: 0, action: emptyAction() },
  });
}

export function applyClassicBlockRepairs(block: ClassicObjectSnapshot, bsaIndex: number): void {
  switch (bsaIndex) {
    case 994: {
      const o4 = block.roots[4]?.objects[18];
      const m5 = block.roots[5]?.objects[8]?.model;
      if (o4?.model && m5) { o4.model.modelIndex = 10; o4.x = 640; m5.modelIndex = 11; }
      break;
    }
    case 945:
    case 946:
      if (block.roots[2]) block.roots[2].objects = [];
      break;
    case 958: {
      const o = block.roots[0]?.objects[36];
      if (o) o.y = -300;
      break;
    }
    case 975: {
      const o = block.roots[0]?.objects[24];
      if (o) o.x = 543;
      break;
    }
    case 1025: {
      let wall = 0;
      for (let i = 0; i < block.modelRefs.length; i++) {
        if (block.modelRefs[i]!.modelIdNum === 0) {
          block.modelRefs[i] = { modelId: '72100', modelIdNum: 72100, description: 'DOR' };
          wall = i;
          break;
        }
      }
      const cornerObj = block.roots[5]?.objects[39];
      const exitObj = block.roots[8]?.objects[0];
      const startObj = block.roots[4]?.objects[5];
      const root8 = block.roots[8];
      if (cornerObj?.model && exitObj && startObj && root8) {
        cornerObj.x += 64; cornerObj.z -= 64;
        cornerObj.model.modelIndex = 35; cornerObj.model.yRotation = -512;
        exitObj.x = cornerObj.x; exitObj.z = cornerObj.z + 126;
        startObj.x = cornerObj.x; startObj.z = cornerObj.z;
        addRepairModel(root8, cornerObj.x, cornerObj.y, cornerObj.z + 128, wall, -512);
      }
      break;
    }
    case 1034: {
      const a = block.roots[4]?.objects[38]?.model;
      const c = block.roots[5]?.objects[40]?.model;
      const door = block.roots[2]?.objects[0]?.model;
      if (a && c && door && block.roots[6]) {
        a.modelIndex = 10; a.yRotation = -512;
        c.modelIndex = 10; c.yRotation = -2560;
        addRepairModel(block.roots[6], 1152, -1792, 1920, 11, -512);
        door.modelIndex = 23;
      }
      break;
    }
    case 1036: {
      const a = block.roots[4]?.objects[15]?.model;
      const c = block.roots[5]?.objects[34]?.model;
      const root5 = block.roots[5];
      if (a && c && root5) {
        a.modelIndex = 5; c.modelIndex = 7; c.yRotation = -512;
        addRepairModel(root5, 1152, -384, 1408, 4, 512);
      }
      break;
    }
    default:
      break;
  }
}

export function parseClassicRdbBytes(bytes: Uint8Array, bsaIndex = -1): ClassicObjectSnapshot {
  const v = new ByteReader(bytes);
  const width = v.u32(4);
  const height = v.u32(8);
  const rootOffset = v.u32(12);
  if (rootOffset !== RDB_ROOT_OFFSET) throw new Error(`Invalid RDB root offset ${rootOffset}`);
  const modelRefs: ClassicObjectSnapshot['modelRefs'] = [];
  for (let i = 0; i < RDB_SLOTS; i++) {
    const at = RDB_HEADER + i * 8;
    const modelId = v.textField(at, 5);
    const description = v.textField(at + 5, 3);
    modelRefs.push({ modelId, modelIdNum: /^\d+$/.test(modelId) ? Number.parseInt(modelId, 10) : 0, description });
  }
  const rootCount = width * height;
  const roots: ClassicObjectSnapshot['roots'] = [];
  for (let i = 0; i < rootCount; i++) {
    const offset = v.i32(rootOffset + i * 4);
    const objects: ClassicObjectSnapshot['roots'][number]['objects'] = [];
    if (offset >= 0) {
      let pos = offset;
      const seen = new Set<number>();
      while (!seen.has(pos)) {
        seen.add(pos);
        const next = v.i32(pos);
        const x = v.i32(pos + 8);
        const y = v.i32(pos + 12);
        const z = v.i32(pos + 16);
        const rawType = v.u8(pos + 20);
        const res = v.u32(pos + 21);
        const idx = objects.length;
        if (rawType === 0x01) {
          const actionOffset = v.i32(res + 19);
          const action = emptyAction();
          if (actionOffset > 0) {
            action.position = actionOffset;
            action.axis = v.u8(actionOffset);
            action.duration = v.u16(actionOffset + 1);
            action.magnitude = v.u16(actionOffset + 3);
            action.nextObjectOffset = v.i32(actionOffset + 5);
            action.flags = v.u8(actionOffset + 9);
          }
          objects.push({
            position: pos, index: idx, x, y, z, type: 'Model',
            model: {
              xRotation: v.i32(res), yRotation: v.i32(res + 4), zRotation: v.i32(res + 8),
              modelIndex: v.u16(res + 12), triggerFlagStartingLock: v.u32(res + 14),
              soundIndex: v.u8(res + 18), actionOffset, action,
            },
          });
        } else if (rawType === 0x02) {
          objects.push({
            position: pos, index: idx, x, y, z, type: 'Light',
            light: { unknown1: v.u32(res), unknown2: v.u32(res + 4), radius: v.u16(res + 8) },
          });
        } else if (rawType === 0x03) {
          const bf = v.u16(res);
          const flags = v.u16(res + 2);
          const magnitude = v.u8(res + 4);
          const soundIndex = v.u8(res + 5);
          objects.push({
            position: pos, index: idx, x, y, z, type: 'Flat',
            flat: {
              position: res, textureArchive: bf >> 7, textureRecord: bf & 0x7f, flags, magnitude, soundIndex,
              factionOrMobileId: (magnitude | (soundIndex << 8)) & 0xffff,
              nextObjectOffset: v.i32(res + 6), action: v.u8(res + 10),
            },
          });
        }
        if (next < 0) break;
        pos = next;
      }
      for (const obj of objects) {
        const m = obj.model;
        if (!m || m.actionOffset <= 0 || m.action.nextObjectOffset < 0) continue;
        for (let k = 0; k < objects.length; k++) {
          const target = objects[k]!;
          if (target.position !== m.action.nextObjectOffset) continue;
          m.action.nextObjectIndex = k;
          if (target.model) target.model.action.previousObjectOffset = obj.position;
          break;
        }
      }
    }
    roots.push({ offset, objects });
  }
  const snapshot: ClassicObjectSnapshot = { modelRefs, roots, width, height };
  if (bsaIndex >= 0) applyClassicBlockRepairs(snapshot, bsaIndex);
  return snapshot;
}

export function buildRoomFromRdbSnapshot(
  snapshot: ClassicObjectSnapshot,
  blockName: string,
  bsaIndex: number,
  options?: { id?: string; gridX?: number; gridZ?: number; isStartingBlock?: boolean },
): { roomNode: DocNode; children: DocNode[]; bsaIndex: number; blockName: string; snapshot: ClassicObjectSnapshot } {
  const gx = options?.gridX ?? 0;
  const gz = options?.gridZ ?? 0;
  const offsetX = gx * 51.2;
  const offsetZ = gz * 51.2;
  let waterLevel = 10000;
  let castleBlock = false;
  for (const r of snapshot.roots) {
    const startObj = r.objects.find((o) => o.type === 'Flat' && o.flat?.textureArchive === 199 && o.flat.textureRecord === 10);
    if (startObj?.flat) {
      waterLevel = startObj.flat.soundIndex !== 0 ? -8 * startObj.flat.soundIndex : 10000;
      castleBlock = startObj.flat.magnitude !== 0;
      break;
    }
  }
  const roomId = options?.id ?? `block-${blockName.replace(/\.RDB$/i, '').toLowerCase()}`;
  const pin = (rootIndex: number, objectIndex: number, snapshotKey?: string) => ({
    kind: 'classicPin' as const, bsaIndex, blockName, rootIndex, objectIndex, mode: 'adopt' as const,
    ...(snapshotKey ? { snapshotKey } : {}),
  });
  const roomNode: DocNode = {
    id: roomId, parentId: null, name: bsaIndex >= 0 ? `${blockName} (${bsaIndex})` : blockName,
    kind: 'block', t: [offsetX, 0, offsetZ], r: [0, 0, 0], s: [1, 1, 1],
    components: [
      { kind: 'gridCell', x: gx, z: gz, isStartingBlock: options?.isStartingBlock ?? true, blockName, waterLevel, castleBlock },
      pin(-1, -1, blockName),
    ],
  };

  const children: DocNode[] = [];
  for (let r = 0; r < snapshot.roots.length; r++) {
    const root = snapshot.roots[r]!;
    const posToIdx = new Map<number, number>();
    for (let o = 0; o < root.objects.length; o++) {
      const pos = root.objects[o]!.position;
      if (pos > 0 && !posToIdx.has(pos)) posToIdx.set(pos, o);
    }
    for (let o = 0; o < root.objects.length; o++) {
      const obj = root.objects[o]!;
      const nodeId = `${roomId}-r${r}-o${o}`;
      const t: [number, number, number] = [obj.x * METRES_PER_UNIT + offsetX, -obj.y * METRES_PER_UNIT, obj.z * METRES_PER_UNIT + offsetZ];
      if (obj.type === 'Model' && obj.model) {
        const ref = snapshot.modelRefs[obj.model.modelIndex];
        const m = obj.model;
        const comps: DocNode['components'] = [
          { kind: 'archRef', modelId: ref?.modelIdNum ?? 0, description: ref?.description ?? '' },
          pin(r, o),
        ];
        if (m.actionOffset > 0 || m.triggerFlagStartingLock !== 0) {
          const targetIdx =
            m.action.nextObjectIndex >= 0 && m.action.nextObjectIndex < root.objects.length
              ? m.action.nextObjectIndex
              : m.action.nextObjectOffset > 0 ? posToIdx.get(m.action.nextObjectOffset) : undefined;
          const targetNodeId = targetIdx !== undefined && targetIdx !== o ? `${roomId}-r${r}-o${targetIdx}` : undefined;
          comps.push({
            kind: 'actionLink',
            triggerFlag: m.triggerFlagStartingLock & 0x0f,
            lockLevel: (m.triggerFlagStartingLock >> 4) & 0x0f,
            actionFlag: m.action.flags,
            axis: m.action.axis,
            duration: m.action.duration,
            magnitude: m.action.magnitude,
            ...(m.soundIndex > 0 ? { soundIndex: m.soundIndex } : {}),
            ...(targetNodeId ? { targetNodeId } : {}),
            label: describeClassicAction(m.action.axis, m.action.flags, m.action.magnitude, m.action.duration),
          });
        }
        children.push({
          id: nodeId, parentId: roomId, name: `Model ${ref?.modelId || m.modelIndex}`,
          kind: 'pin', t, r: [m.xRotation, m.yRotation, m.zRotation], s: [1, 1, 1], components: comps,
        });
      } else if (obj.type === 'Light' && obj.light) {
        children.push({
          id: nodeId, parentId: roomId, name: `Light r${obj.light.radius}`,
          kind: 'light', t, r: [0, 0, 0], s: [1, 1, 1],
          components: [{ kind: 'light', radius: classicLightRadiusToMetres(obj.light.radius), unknown1: obj.light.unknown1, unknown2: obj.light.unknown2 }, pin(r, o)],
        });
      } else if (obj.type === 'Flat' && obj.flat) {
        const f = obj.flat;
        const isStart = f.textureArchive === 199 && f.textureRecord === 10;
        const isExit = f.textureArchive === 199 && f.textureRecord === 8;
        const comps: DocNode['components'] = [
          {
            kind: 'flat', textureArchive: f.textureArchive, textureRecord: f.textureRecord,
            flags: f.flags, magnitude: f.magnitude, soundIndex: f.soundIndex,
            nextObjectOffset: f.nextObjectOffset, action: f.action,
            ...(f.npcPerson ? { npcProfile: { name: f.npcPerson.Name, lines: [...f.npcPerson.Lines] } } : {}),
          },
          pin(r, o),
        ];
        if (f.nextObjectOffset > 0) {
          const targetIdx = posToIdx.get(f.nextObjectOffset);
          if (targetIdx !== undefined && targetIdx !== o) {
            comps.push({
              kind: 'actionLink', triggerFlag: 0x02, actionFlag: f.action, axis: 0, duration: 0, magnitude: 0,
              targetNodeId: `${roomId}-r${r}-o${targetIdx}`, label: describeClassicAction(0, f.action, 0),
            });
          }
        }
        children.push({
          id: nodeId, parentId: roomId,
          name: isStart ? 'Classic Start' : isExit ? 'Classic Exit' : `Flat ${f.textureArchive}.${f.textureRecord}`,
          kind: isStart ? 'spawn' : isExit ? 'exit' : 'flat', t, r: [0, 0, 0], s: [1, 1, 1], components: comps,
        });
      }
    }
  }
  return { roomNode, children, bsaIndex, blockName, snapshot };
}

export function importClassicBlockAsRoom(
  bsa: ClassicBsa,
  blockNameOrIndex: string | number,
  options?: { id?: string; gridX?: number; gridZ?: number; isStartingBlock?: boolean },
): { roomNode: DocNode; children: DocNode[]; bsaIndex: number; blockName: string; snapshot: ClassicObjectSnapshot } {
  const bsaIndex = typeof blockNameOrIndex === 'number' ? blockNameOrIndex : bsa.findByName(blockNameOrIndex);
  if (bsaIndex === undefined || bsaIndex < 0 || bsaIndex >= bsa.count) {
    throw new Error(`Classic block '${String(blockNameOrIndex)}' not found in BSA`);
  }
  const entry = bsa.entries[bsaIndex]!;
  const snapshot = parseClassicRdbBytes(bsa.record(bsaIndex), bsaIndex);
  snapshot.bsaIndex = bsaIndex;
  snapshot.bsaPosition = entry.offset;
  return buildRoomFromRdbSnapshot(snapshot, entry.name, bsaIndex, options);
}

function appendImportedRoom(
  imported: { roomNode: DocNode; children: DocNode[] },
  nodes: Record<string, DocNode>,
  children: Record<string, string[]>,
): void {
  nodes[imported.roomNode.id] = imported.roomNode;
  children[imported.roomNode.id] = imported.children.map((ch) => {
    nodes[ch.id] = ch;
    return ch.id;
  });
}

export function createDocumentFromClassicBlock(bsa: ClassicBsa, blockNameOrIndex: string | number): AstrolabeDocument {
  const imported = importClassicBlockAsRoom(bsa, blockNameOrIndex, { id: 'classic-root', gridX: 0, gridZ: 0, isStartingBlock: true });
  const nodes: Record<string, DocNode> = {};
  const children: Record<string, string[]> = {};
  appendImportedRoom(imported, nodes, children);
  return {
    schema: AUTHORING_SCHEMA_VERSION, id: `classic-${imported.bsaIndex}`, title: `${imported.blockName} Remix`,
    author: 'Astrolabe Author', description: `Classic block remix based on ${imported.blockName}`,
    assetMode: 'arena2', focusNodeId: imported.roomNode.id,
    stage: {
      name: `${imported.blockName} Crypt`, regionIndex: 17, locationType: 3, dungeonType: 0,
      worldClimate: 231, pixelX: 412, pixelY: 288, discovered: true,
      entranceBlock: 'N0000001.RDB', idRange: 0, dungeonNumber: 0,
    },
    nodes, rootOrder: [imported.roomNode.id], children,
    blockSnapshots: { [imported.blockName]: imported.snapshot }, assets: {},
  };
}

export interface ClassicDungeonPlacementSpec {
  x: number;
  z: number;
  blockName: string;
  isStartingBlock: boolean;
}

export interface ClassicDungeonMetaSpec {
  name: string;
  regionIndex: number;
  locationIndex: number;
  locationType?: number;
  dungeonType?: number;
  discovered?: boolean;
}

export function createDocumentFromClassicDungeon(
  bsa: ClassicBsa,
  meta: ClassicDungeonMetaSpec,
  placements: readonly ClassicDungeonPlacementSpec[],
): AstrolabeDocument {
  const nodes: Record<string, DocNode> = {};
  const rootOrder: string[] = [];
  const children: Record<string, string[]> = {};
  const blockSnapshots: Record<string, ClassicObjectSnapshot> = {};
  for (let i = 0; i < placements.length; i++) {
    const p = placements[i]!;
    const roomId = `cell-${i}-${p.blockName.replace(/\.RDB$/i, '').toLowerCase()}`;
    const imported = importClassicBlockAsRoom(bsa, p.blockName, { id: roomId, gridX: p.x, gridZ: p.z, isStartingBlock: p.isStartingBlock });
    if (!blockSnapshots[imported.blockName]) blockSnapshots[imported.blockName] = imported.snapshot;
    appendImportedRoom(imported, nodes, children);
    rootOrder.push(roomId);
  }
  const focusNodeId = rootOrder.find((id) => {
    const gc = nodes[id]?.components.find((c) => c.kind === 'gridCell');
    return gc?.kind === 'gridCell' && gc.isStartingBlock;
  }) ?? rootOrder[0];
  const startPlacement = placements.find((p) => p.isStartingBlock) ?? placements[0];
  return {
    schema: AUTHORING_SCHEMA_VERSION, id: `dungeon-r${meta.regionIndex}-l${meta.locationIndex}`,
    title: meta.name, author: 'Astrolabe Author',
    description: `Classic dungeon remix (${placements.length} blocks) in region ${meta.regionIndex}`,
    assetMode: 'arena2', focusNodeId,
    stage: {
      name: meta.name, regionIndex: meta.regionIndex, locationType: meta.locationType ?? 3,
      dungeonType: meta.dungeonType ?? 0, worldClimate: 231, pixelX: 412, pixelY: 288,
      discovered: meta.discovered ?? true, entranceBlock: startPlacement?.blockName ?? 'N0000001.RDB',
      idRange: 0, dungeonNumber: 0,
    },
    nodes, rootOrder, children, blockSnapshots, assets: {},
  };
}
