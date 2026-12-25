import {
  AUTHORING_SCHEMA_VERSION,
  AUTHORING_SCHEMA_VERSION_V4,
  buildRoomFromRdbSnapshot,
  CLASSIC_BLOCK_METRES,
  RMB_BLOCK_METRES,
  viewStage,
  type AstrolabeDocument,
  type AstrolabeProjectV4,
  type ClassicObjectSnapshot,
  type DocNode,
} from '@astrolabe/core';
import { asObj, normalizeBlockName, num, readRmbJson, requireRecordList, str, type RmbJsonAsset } from './rmbJson.ts';
import { createStageFromClassicRmbBlock, rmbInsertNodes, type StageSkyboxId } from './rmbScene.ts';

export function detectWorldDataJsonKind(raw: unknown, filename?: string): 'rdb' | 'rmb' | null {
  const obj = asObj(raw);
  if (!obj) return null;
  const rdb = asObj(obj.RdbBlock);
  if (rdb && (Array.isArray(rdb.ModelReferenceList) || Array.isArray(rdb.ObjectRootList))) return 'rdb';
  if (Array.isArray(obj.ModelReferenceList) && Array.isArray(obj.ObjectRootList)) return 'rdb';

  const rmb = asObj(obj.RmbBlock);
  if (rmb && (asObj(rmb.FldHeader) || Array.isArray(rmb.SubRecords))) return 'rmb';
  if (asObj(obj.FldHeader) && Array.isArray(obj.SubRecords)) return 'rmb';

  const low = (filename ?? '').toLowerCase();
  if (low.includes('.rdb')) return 'rdb';
  if (low.includes('.rmb')) return 'rmb';
  return null;
}

export function parseWorldDataRdbJson(
  raw: unknown,
  fallbackName = 'IMPORT01.RDB',
): { blockName: string; bsaIndex: number; snapshot: ClassicObjectSnapshot } {
  const root = asObj(raw);
  if (!root) throw new Error('RDB JSON must be a JSON object.');
  const rdb = asObj(root.RdbBlock) ?? root;
  const rawRefs = requireRecordList(rdb.ModelReferenceList, 'ModelReferenceList');
  const rawRoots = requireRecordList(rdb.ObjectRootList, 'ObjectRootList');

  const modelRefs = rawRefs.map((entry) => {
    const r = asObj(entry) ?? {};
    const idNum = Math.round(num(r.ModelIdNum, 0));
    const modelId = str(r.ModelId, idNum > 0 ? String(idNum) : '00000');
    return {
      modelId,
      modelIdNum: idNum || (/^\d+$/.test(modelId) ? Number.parseInt(modelId, 10) : 0),
      description: str(r.Description, '   '),
    };
  });

  const roots: ClassicObjectSnapshot['roots'] = rawRoots.map((entry) => {
    const rObj = asObj(entry) ?? {};
    const rawList = Array.isArray(rObj.RdbObjects) ? rObj.RdbObjects : [];
    const objects: ClassicObjectSnapshot['roots'][number]['objects'] = [];
    for (let i = 0; i < rawList.length; i++) {
      const o = asObj(rawList[i]);
      if (!o) continue;
      const res = asObj(o.Resources) ?? {};
      const typeStr = str(o.Type, 'Model');
      const base = {
        position: Math.round(num(o.Position, i + 1)),
        index: Math.round(num(o.Index, i)),
        x: num(o.XPos, 0),
        y: num(o.YPos, 0),
        z: num(o.ZPos, 0),
      };
      if (typeStr === 'Light' || res.LightResource) {
        const l = asObj(res.LightResource) ?? {};
        objects.push({
          ...base,
          type: 'Light',
          light: {
            unknown1: Math.round(num(l.Unknown1, 0)),
            unknown2: Math.round(num(l.Unknown2, 0)),
            radius: Math.round(num(l.Radius, 0)),
          },
        });
      } else if (typeStr === 'Flat' || res.FlatResource) {
        const f = asObj(res.FlatResource) ?? {};
        const personEntry = Object.entries(f).find(([k]) => /person$/i.test(k));
        const bf = personEntry ? asObj(personEntry[1]) : null;
        const magnitude = Math.round(num(f.Magnitude, 0));
        const soundIndex = Math.round(num(f.SoundIndex, 0));
        const personLines = bf && Array.isArray(bf.Lines)
          ? bf.Lines.filter((line): line is string => typeof line === 'string')
          : [];
        const personName = bf ? str(bf.Name, '') : '';
        objects.push({
          ...base,
          type: 'Flat',
          flat: {
            position: Math.round(num(f.Position, 0)),
            textureArchive: Math.round(num(f.TextureArchive, 0)),
            textureRecord: Math.round(num(f.TextureRecord, 0)),
            flags: Math.round(num(f.Flags, 0)),
            magnitude,
            soundIndex,
            factionOrMobileId: Math.round(num(f.FactionOrMobileId, (magnitude & 0xff) | ((soundIndex & 0xff) << 8))),
            nextObjectOffset: Math.round(num(f.NextObjectOffset, -1)),
            action: Math.round(num(f.Action, 0)),
            ...(bf && (personName || personLines.length > 0)
              ? { npcPerson: { Name: personName || 'NPC', Lines: personLines } }
              : {}),
          },
        });
      } else {
        const m = asObj(res.ModelResource) ?? {};
        const a = asObj(m.ActionResource) ?? {};
        objects.push({
          ...base,
          type: 'Model',
          model: {
            xRotation: Math.round(num(m.XRotation, 0)),
            yRotation: Math.round(num(m.YRotation, 0)),
            zRotation: Math.round(num(m.ZRotation, 0)),
            modelIndex: Math.round(num(m.ModelIndex, 0)),
            triggerFlagStartingLock: Math.round(num(m.TriggerFlag_StartingLock, 0)),
            soundIndex: Math.round(num(m.SoundIndex, 0)),
            actionOffset: Math.round(num(a.Position, 0)),
            action: {
              position: Math.round(num(a.Position, 0)),
              axis: Math.round(num(a.Axis, 0)),
              duration: Math.round(num(a.Duration, 0)),
              magnitude: Math.round(num(a.Magnitude, 0)),
              nextObjectOffset: Math.round(num(a.NextObjectOffset, -1)),
              flags: Math.round(num(a.Flags, 0)),
              previousObjectOffset: Math.round(num(a.PreviousObjectOffset, -1)),
              nextObjectIndex: Math.round(num(a.NextObjectIndex, -1)),
            },
          },
        });
      }
    }
    return { offset: objects[0]?.position ?? -1, objects };
  });

  const blockName = normalizeBlockName(str(root.Name, fallbackName), 'rdb');
  const bsaIndex = Math.round(num(root.Index, -1));
  const snapshot: ClassicObjectSnapshot = {
    source: 'json',
    bsaIndex: bsaIndex >= 0 ? bsaIndex : undefined,
    bsaPosition: Math.round(num(root.Position, 0)),
    modelRefs,
    roots,
    width: Math.max(1, Math.round(num(root.Width, 1))),
    height: Math.max(1, Math.round(num(root.Height, 1))),
  };
  return { blockName, bsaIndex, snapshot };
}

function uniqueRootId(existing: Record<string, DocNode>, stem: string): string {
  const clean = stem.replace(/\.(rdb|rmb)(\.json)?$/i, '').replace(/[^a-z0-9_-]+/gi, '-').toLowerCase() || 'import';
  let candidate = `json-${clean}`;
  let idx = 2;
  while (existing[candidate]) candidate = `json-${clean}-${idx++}`;
  return candidate;
}

function nextFreeGridCell(doc: AstrolabeDocument): [number, number] {
  const used = new Set<string>();
  let maxX = -1;
  for (const n of Object.values(doc.nodes)) {
    const gc = n.components.find((c) => c.kind === 'gridCell');
    if (gc?.kind === 'gridCell') {
      used.add(`${gc.x},${gc.z}`);
      if (gc.x > maxX) maxX = gc.x;
    }
  }
  const startX = Math.max(0, maxX + 1);
  if (!used.has(`${startX},0`)) return [startX, 0];
  for (let x = 0; x < 64; x++) {
    for (let z = 0; z < 64; z++) {
      if (!used.has(`${x},${z}`)) return [x, z];
    }
  }
  return [startX, 0];
}

/** The first 102.4 m exterior cell that no RMB block or dungeon block covers. */
function nextFreeRmbCell(doc: AstrolabeDocument): [number, number] {
  const used = new Set<string>();
  for (const n of Object.values(doc.nodes)) {
    for (const c of n.components) {
      if (c.kind === 'rmbBlockRef') used.add(`${c.gridX},${c.gridZ}`);
      if (c.kind === 'gridCell') {
        const per = RMB_BLOCK_METRES / CLASSIC_BLOCK_METRES;
        used.add(`${Math.floor(c.x / per)},${Math.floor(c.z / per)}`);
      }
    }
  }
  for (let z = 0; z < 64; z++) {
    for (let x = 0; x < 64; x++) {
      if (!used.has(`${x},${z}`)) return [x, z];
    }
  }
  return [0, 0];
}

export function createDocumentFromWorldDataJson(
  raw: unknown,
  filename = 'import.json',
):
  | { kind: 'rdb'; blockName: string; doc: AstrolabeDocument }
  | { kind: 'rmb'; blockName: string; doc: AstrolabeDocument; project: AstrolabeProjectV4; asset: RmbJsonAsset } {
  const kind = detectWorldDataJsonKind(raw, filename);
  if (!kind) throw new Error('File is not recognized as a WorldData .RDB.json or .RMB.json block.');

  if (kind === 'rdb') {
    const { blockName, bsaIndex, snapshot } = parseWorldDataRdbJson(raw, filename);
    const imported = buildRoomFromRdbSnapshot(snapshot, blockName, bsaIndex, {
      id: 'classic-root',
      gridX: 0,
      gridZ: 0,
      isStartingBlock: true,
    });
    const nodes: Record<string, DocNode> = { [imported.roomNode.id]: imported.roomNode };
    const childIds: string[] = [];
    for (const ch of imported.children) {
      nodes[ch.id] = ch;
      childIds.push(ch.id);
    }
    return {
      kind: 'rdb',
      blockName,
      doc: {
        schema: AUTHORING_SCHEMA_VERSION,
        id: `rdb-json-${blockName.replace(/\.RDB$/i, '').toLowerCase()}`,
        title: `${blockName} (Imported JSON)`,
        author: 'Astrolabe Author',
        description: `Imported from loose WorldData JSON (${filename}).`,
        assetMode: 'arena2',
        focusNodeId: imported.roomNode.id,
        stage: {
          name: blockName,
          regionIndex: 17,
          locationType: 3,
          dungeonType: 0,
          worldClimate: 231,
          pixelX: 412,
          pixelY: 288,
          discovered: true,
          entranceBlock: 'N0000001.RDB',
          idRange: 0,
          dungeonNumber: 0,
        },
        nodes,
        rootOrder: [imported.roomNode.id],
        children: { [imported.roomNode.id]: childIds },
        blockSnapshots: { [blockName]: snapshot },
        assets: {},
      },
    };
  }

  const asset = readRmbJson(raw, filename);
  const { blockName } = asset.source;
  const stage = createStageFromClassicRmbBlock(asset.source, blockName);
  Object.assign(stage.metadata, { pixelX: 207, pixelY: 213, idRange: 0 });
  const project: AstrolabeProjectV4 = {
    schema: AUTHORING_SCHEMA_VERSION_V4,
    id: `rmb-json-${blockName.replace(/\.RMB$/i, '').toLowerCase()}`,
    title: `${blockName} (Imported RMB JSON)`,
    author: 'Astrolabe Author',
    description: `Imported exterior block from loose WorldData JSON (${filename}).`,
    entryStageId: stage.id,
    stageOrder: [stage.id],
    stages: { [stage.id]: stage },
    assets: {},
  };
  return { kind: 'rmb', blockName, doc: viewStage(project, stage.id, 'arena2'), project, asset };
}

export function buildInsertNodesFromWorldDataJson(
  raw: unknown,
  filename: string,
  targetDoc: AstrolabeDocument,
  opts?: { gridX?: number; gridZ?: number; skybox?: StageSkyboxId },
):
  | { kind: 'rdb'; blockName: string; rootNode: DocNode; children: DocNode[]; snapshot: ClassicObjectSnapshot; snapshotKey: string }
  | { kind: 'rmb'; blockName: string; rootNode: DocNode; children: DocNode[]; asset: RmbJsonAsset } {
  const kind = detectWorldDataJsonKind(raw, filename);
  if (!kind) throw new Error('File is not recognized as a WorldData .RDB.json or .RMB.json block.');

  if (kind === 'rdb') {
    const { blockName, bsaIndex, snapshot } = parseWorldDataRdbJson(raw, filename);
    const [gx, gz] = opts?.gridX !== undefined && opts?.gridZ !== undefined
      ? [opts.gridX, opts.gridZ]
      : nextFreeGridCell(targetDoc);
    const rootId = uniqueRootId(targetDoc.nodes, blockName);
    const imported = buildRoomFromRdbSnapshot(snapshot, blockName, bsaIndex, {
      id: rootId,
      gridX: gx,
      gridZ: gz,
      isStartingBlock: false,
    });
    // A key of its own keeps this block apart from another block with the same name.
    const snapshotKey = `${blockName}#${rootId}`;
    for (const node of [imported.roomNode, ...imported.children]) {
      node.components = node.components.map((c) => (c.kind === 'classicPin' ? { ...c, snapshotKey } : c));
    }
    return { kind: 'rdb', blockName, rootNode: imported.roomNode, children: imported.children, snapshot, snapshotKey };
  }

  const asset = readRmbJson(raw, filename);
  const { blockName } = asset.source;
  const [gx, gz] = opts?.gridX !== undefined || opts?.gridZ !== undefined
    ? [opts.gridX ?? 0, opts.gridZ ?? 0]
    : nextFreeRmbCell(targetDoc);
  const { rootNode, children } = rmbInsertNodes(asset.source, gx, gz, targetDoc.nodes, opts?.skybox);
  return { kind: 'rmb', blockName, rootNode, children, asset };
}

/** Adds the nodes of a built insert to a document, with the source block data that an RDB block's pins point at. */
export function applyWorldDataInsert(doc: AstrolabeDocument, inserted: ReturnType<typeof buildInsertNodesFromWorldDataJson>): void {
  doc.nodes[inserted.rootNode.id] = inserted.rootNode;
  doc.rootOrder.push(inserted.rootNode.id);
  doc.children[inserted.rootNode.id] = [];
  for (const ch of inserted.children) {
    doc.nodes[ch.id] = ch;
    doc.children[ch.id] ??= [];
    (doc.children[ch.parentId ?? inserted.rootNode.id] ??= []).push(ch.id);
  }
  if (inserted.kind === 'rdb') {
    doc.blockSnapshots = { ...(doc.blockSnapshots ?? {}), [inserted.snapshotKey]: inserted.snapshot };
  }
}
