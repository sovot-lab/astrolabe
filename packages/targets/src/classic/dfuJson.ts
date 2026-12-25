import {
  RDB_MODEL_REF_SLOTS,
  UNUSED_MODEL_DESCRIPTION,
  UNUSED_MODEL_ID,
  type RdbAction,
  type RdbBlockData,
  type RdbFlatResource,
  type RdbLightResource,
  type RdbModelRef,
  type RdbModelResource,
  type RdbObject,
  type RdbRoot,
} from '@astrolabe/core';
import {
  type BunnyfallPersonData,
  type DfuActionResourceJson,
  type DfuFlatResourceJson,
  type DfuLightResourceJson,
  type DfuModelResourceJson,
  type DfuRdbBlockJson,
  type DfuRdbObjectJson,
} from './classicTypes.ts';

/** Rounds to a whole number inside the reader's range so a stray fraction or overflow never reaches disk. */
const whole = (v: number, min: number, max: number): number => (Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : 0);
const i32 = (v: number): number => whole(v, -2147483648, 2147483647);
const u32 = (v: number): number => whole(v, 0, 4294967295);
const u16 = (v: number): number => whole(v, 0, 65535);
const u8 = (v: number): number => whole(v, 0, 255);

function modelResourceToJson(m: RdbModelResource): DfuModelResourceJson {
  const a = m.action;
  const actionResource: DfuActionResourceJson = {
    Position: u32(a.position),
    Axis: u8(a.axis),
    Duration: u16(a.duration),
    Magnitude: u16(a.magnitude),
    NextObjectOffset: i32(a.nextObjectOffset),
    PreviousObjectOffset: i32(a.previousObjectOffset),
    NextObjectIndex: i32(a.nextObjectIndex),
    Flags: u8(a.flags),
  };
  return {
    XRotation: i32(m.xRotation),
    YRotation: i32(m.yRotation),
    ZRotation: i32(m.zRotation),
    ModelIndex: u16(m.modelIndex),
    TriggerFlag_StartingLock: u32(m.triggerFlagStartingLock),
    SoundIndex: u8(m.soundIndex),
    ActionResource: actionResource,
  };
}

function flatResourceToJson(f: RdbFlatResource): DfuFlatResourceJson {
  const magnitude = u8(f.magnitude);
  const soundIndex = u8(f.soundIndex);
  const json: DfuFlatResourceJson = {
    Position: u32(f.position),
    TextureArchive: u16(f.textureArchive),
    TextureRecord: u16(f.textureRecord),
    Flags: u16(f.flags),
    Magnitude: magnitude,
    SoundIndex: soundIndex,
    FactionOrMobileId: magnitude | (soundIndex << 8),
    NextObjectOffset: i32(f.nextObjectOffset),
    Action: u8(f.action),
  };
  if (f.npcPerson) {
    const lines = f.npcPerson.Lines.filter((line) => /[^ \t]/.test(line));
    const name = f.npcPerson.Name ?? '';
    const dialogueNodes = f.npcPerson.DialogueNodes;
    if (name.length > 0 || lines.length > 0 || (dialogueNodes && dialogueNodes.length > 0)) {
      json.BunnyfallPerson = {
        Name: name,
        Lines: lines,
        ...(dialogueNodes?.length ? { DialogueNodes: dialogueNodes } : {}),
      };
    }
  }
  return json;
}

function lightResourceToJson(l: RdbLightResource): DfuLightResourceJson {
  return {
    Unknown1: u32(l.unknown1),
    Unknown2: u32(l.unknown2),
    Radius: u16(l.radius),
  };
}

function objectToJson(o: RdbObject): DfuRdbObjectJson {
  const resources: DfuRdbObjectJson['Resources'] = {};
  let type: DfuRdbObjectJson['Type'] = 'Model';
  if (o.type === 'Model' && o.model) {
    type = 'Model';
    resources.ModelResource = modelResourceToJson(o.model);
  } else if (o.type === 'Light' && o.light) {
    type = 'Light';
    resources.LightResource = lightResourceToJson(o.light);
  } else if (o.type === 'Flat' && o.flat) {
    type = 'Flat';
    resources.FlatResource = flatResourceToJson(o.flat);
  }
  return {
    Position: i32(o.position),
    Index: i32(o.index),
    XPos: i32(o.x),
    YPos: i32(o.y),
    ZPos: i32(o.z),
    Type: type,
    Resources: resources,
  };
}

function emptyRmbJson(): DfuRdbBlockJson['RmbBlock'] {
  return {
    FldHeader: {
      NumBlockDataRecords: 0,
      NumMisc3dObjectRecords: 0,
      NumMiscFlatObjectRecords: 0,
      BlockPositions: null,
      BuildingDataList: null,
      BlockDataSizes: null,
      GroundData: {},
      AutoMapData: null,
      Name: null,
      OtherNames: null,
    },
    SubRecords: null,
    Misc3dObjectRecords: null,
    MiscFlatObjectRecords: null,
  };
}

/**
 * Serializes an RDB block into Daggerfall Unity / Bunnyfall world-data JSON format,
 * matching `dfu_json.cpp::rdbBlockToJson` byte-for-byte.
 */
export function rdbBlockToJson(
  block: RdbBlockData,
  name: string,
  index = 0,
  position = 0,
): DfuRdbBlockJson {
  const refs: DfuRdbBlockJson['RdbBlock']['ModelReferenceList'] = [];
  for (let i = 0; i < block.modelRefs.length && i < RDB_MODEL_REF_SLOTS; ++i) {
    const ref = block.modelRefs[i]!;
    if (ref.description === UNUSED_MODEL_DESCRIPTION) {
      break;
    }
    refs.push({
      ModelId: ref.modelId,
      ModelIdNum: ref.modelIdNum,
      Description: ref.description,
    });
  }

  const roots: DfuRdbBlockJson['RdbBlock']['ObjectRootList'] = [];
  for (const root of block.roots) {
    if (!root.objects || root.objects.length === 0) {
      roots.push({ RdbObjects: null });
    } else {
      roots.push({
        RdbObjects: root.objects.map(objectToJson),
      });
    }
  }

  return {
    Position: position,
    Index: index,
    Name: name,
    Type: 'Rdb',
    RmbBlock: emptyRmbJson(),
    RdbBlock: {
      ModelReferenceList: refs,
      ObjectRootList: roots,
    },
    RdiBlock: {
      Data: null,
    },
  };
}

function unusedModelRef(): RdbModelRef {
  return {
    modelId: UNUSED_MODEL_ID,
    modelIdNum: 0,
    description: UNUSED_MODEL_DESCRIPTION,
  };
}

function readInt(
  obj: Record<string, unknown>,
  key: string,
  where: string,
  min: number,
  max: number,
): number {
  const val = obj[key];
  if (typeof val !== 'number' || !Number.isInteger(val)) {
    throw new Error(`${where}: ${key} missing or not a whole number`);
  }
  if (val < min || val > max) {
    throw new Error(`${where}: ${key} out of range (${val})`);
  }
  return val;
}

const I32_MIN = -2147483648;
const I32_MAX = 2147483647;
const U32_MAX = 4294967295;
const U16_MAX = 65535;
const U8_MAX = 255;

function objectFromJson(raw: unknown, where: string): RdbObject {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${where}: object entry is not a JSON object`);
  }
  const o = raw as Record<string, unknown>;
  const position = readInt(o, 'Position', where, I32_MIN, I32_MAX);
  const index = readInt(o, 'Index', where, I32_MIN, I32_MAX);
  const x = readInt(o, 'XPos', where, I32_MIN, I32_MAX);
  const y = readInt(o, 'YPos', where, I32_MIN, I32_MAX);
  const z = readInt(o, 'ZPos', where, I32_MIN, I32_MAX);
  const type = typeof o.Type === 'string' ? o.Type : '';
  const res =
    o.Resources && typeof o.Resources === 'object' && !Array.isArray(o.Resources)
      ? (o.Resources as Record<string, unknown>)
      : {};

  if (type === 'Model') {
    const w = `${where} model`;
    const m =
      res.ModelResource && typeof res.ModelResource === 'object' && !Array.isArray(res.ModelResource)
        ? (res.ModelResource as Record<string, unknown>)
        : {};
    const a =
      m.ActionResource && typeof m.ActionResource === 'object' && !Array.isArray(m.ActionResource)
        ? (m.ActionResource as Record<string, unknown>)
        : {};
    const xRotation = readInt(m, 'XRotation', w, I32_MIN, I32_MAX);
    const yRotation = readInt(m, 'YRotation', w, I32_MIN, I32_MAX);
    const zRotation = readInt(m, 'ZRotation', w, I32_MIN, I32_MAX);
    const modelIndex = readInt(m, 'ModelIndex', w, 0, U16_MAX);
    const triggerFlagStartingLock = readInt(m, 'TriggerFlag_StartingLock', w, 0, U32_MAX);
    const soundIndex = readInt(m, 'SoundIndex', w, 0, U8_MAX);

    const apos = readInt(a, 'Position', w, 0, U32_MAX);
    const axis = readInt(a, 'Axis', w, 0, U8_MAX);
    const duration = readInt(a, 'Duration', w, 0, U16_MAX);
    const magnitude = readInt(a, 'Magnitude', w, 0, U16_MAX);
    const nextObjectOffset = readInt(a, 'NextObjectOffset', w, I32_MIN, I32_MAX);
    const previousObjectOffset = readInt(a, 'PreviousObjectOffset', w, I32_MIN, I32_MAX);
    const nextObjectIndex = readInt(a, 'NextObjectIndex', w, I32_MIN, I32_MAX);
    const flags = readInt(a, 'Flags', w, 0, U8_MAX);

    const action: RdbAction = {
      position: apos,
      axis,
      duration,
      magnitude,
      nextObjectOffset,
      flags,
      previousObjectOffset,
      nextObjectIndex,
    };

    return {
      position,
      index,
      x,
      y,
      z,
      type: 'Model',
      model: {
        xRotation,
        yRotation,
        zRotation,
        modelIndex,
        triggerFlagStartingLock,
        soundIndex,
        actionOffset: apos | 0,
        action,
      },
    };
  }

  if (type === 'Flat') {
    const w = `${where} flat`;
    const f =
      res.FlatResource && typeof res.FlatResource === 'object' && !Array.isArray(res.FlatResource)
        ? (res.FlatResource as Record<string, unknown>)
        : {};
    if (f.IsCustomData === true) {
      throw new Error(`${w}: IsCustomData is not supported yet`);
    }
    const fpos = readInt(f, 'Position', w, 0, U32_MAX);
    const textureArchive = readInt(f, 'TextureArchive', w, 0, U16_MAX);
    const textureRecord = readInt(f, 'TextureRecord', w, 0, U16_MAX);
    const flags = readInt(f, 'Flags', w, 0, U16_MAX);
    const magnitude = readInt(f, 'Magnitude', w, 0, U8_MAX);
    const soundIndex = readInt(f, 'SoundIndex', w, 0, U8_MAX);
    const factionOrMobileId = readInt(f, 'FactionOrMobileId', w, 0, U16_MAX);
    const nextObjectOffset = readInt(f, 'NextObjectOffset', w, I32_MIN, I32_MAX);
    const action = readInt(f, 'Action', w, 0, U8_MAX);

    if (textureArchive > 0x1ff || textureRecord > 0x7f) {
      throw new Error(`${w}: texture ${textureArchive}/${textureRecord} does not fit the format`);
    }
    const expectedMobile = (magnitude & 0xff) | ((soundIndex & 0xff) << 8);
    if (expectedMobile !== factionOrMobileId) {
      throw new Error(
        `${w}: FactionOrMobileId ${factionOrMobileId} is not Magnitude and SoundIndex`,
      );
    }

    let npcPerson: BunnyfallPersonData | undefined;
    if ('BunnyfallPerson' in f && f.BunnyfallPerson !== undefined) {
      const person = f.BunnyfallPerson;
      if (
        !person ||
        typeof person !== 'object' ||
        Array.isArray(person) ||
        typeof (person as Record<string, unknown>).Name !== 'string' ||
        !Array.isArray((person as Record<string, unknown>).Lines)
      ) {
        throw new Error(`${w}: BunnyfallPerson needs a Name and Lines`);
      }
      const pObj = person as { Name: string; Lines: unknown[]; DialogueNodes?: unknown };
      const lines: string[] = [];
      for (const line of pObj.Lines) {
        if (typeof line !== 'string') {
          throw new Error(`${w}: a BunnyfallPerson line is not text`);
        }
        lines.push(line);
      }
      const dialogueNodes = Array.isArray(pObj.DialogueNodes) ? (pObj.DialogueNodes as BunnyfallPersonData['DialogueNodes']) : undefined;
      npcPerson = {
        Name: pObj.Name,
        Lines: lines,
        ...(dialogueNodes?.length ? { DialogueNodes: dialogueNodes } : {}),
      };
    }

    const flat: RdbFlatResource = {
      position: fpos,
      textureArchive,
      textureRecord,
      flags,
      magnitude,
      soundIndex,
      factionOrMobileId,
      nextObjectOffset,
      action,
      ...(npcPerson ? { npcPerson } : {}),
    };

    return {
      position,
      index,
      x,
      y,
      z,
      type: 'Flat',
      flat,
    };
  }

  if (type === 'Light') {
    const w = `${where} light`;
    const l =
      res.LightResource && typeof res.LightResource === 'object' && !Array.isArray(res.LightResource)
        ? (res.LightResource as Record<string, unknown>)
        : {};
    const unknown1 = readInt(l, 'Unknown1', w, 0, U32_MAX);
    const unknown2 = readInt(l, 'Unknown2', w, 0, U32_MAX);
    const radius = readInt(l, 'Radius', w, 0, U16_MAX);

    return {
      position,
      index,
      x,
      y,
      z,
      type: 'Light',
      light: {
        unknown1,
        unknown2,
        radius,
      },
    };
  }

  throw new Error(`${where}: unknown object type '${type}'`);
}

/**
 * Deserializes Daggerfall Unity / Bunnyfall world-data JSON back into `RdbBlockData`,
 * matching `dfu_json.cpp::rdbBlockFromJson`.
 */
export function rdbBlockFromJson(json: unknown): RdbBlockData {
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new Error('not an RDB block');
  }
  const rootJson = json as Record<string, unknown>;
  if (rootJson.Type !== 'Rdb') {
    throw new Error('not an RDB block');
  }
  const name = typeof rootJson.Name === 'string' ? rootJson.Name : '?';
  const rdb =
    rootJson.RdbBlock && typeof rootJson.RdbBlock === 'object' && !Array.isArray(rootJson.RdbBlock)
      ? (rootJson.RdbBlock as Record<string, unknown>)
      : {};

  const modelRefs: RdbModelRef[] = [];
  const rawRefs = Array.isArray(rdb.ModelReferenceList) ? rdb.ModelReferenceList : [];
  for (const ref of rawRefs) {
    if (!ref || typeof ref !== 'object' || Array.isArray(ref)) {
      throw new Error(`${name} model list: invalid model reference entry`);
    }
    const rObj = ref as Record<string, unknown>;
    const modelIdNum = readInt(rObj, 'ModelIdNum', `${name} model list`, 0, U32_MAX);
    modelRefs.push({
      modelId: typeof rObj.ModelId === 'string' ? rObj.ModelId : '',
      modelIdNum,
      description: typeof rObj.Description === 'string' ? rObj.Description : '',
    });
  }
  if (modelRefs.length > RDB_MODEL_REF_SLOTS) {
    throw new Error(`${name}: more than ${RDB_MODEL_REF_SLOTS} model references`);
  }
  while (modelRefs.length < RDB_MODEL_REF_SLOTS) {
    modelRefs.push(unusedModelRef());
  }

  const roots: RdbRoot[] = [];
  const rawRoots = Array.isArray(rdb.ObjectRootList) ? rdb.ObjectRootList : [];
  for (let r = 0; r < rawRoots.length; ++r) {
    const rawRoot = rawRoots[r];
    const rObj =
      rawRoot && typeof rawRoot === 'object' && !Array.isArray(rawRoot)
        ? (rawRoot as Record<string, unknown>)
        : {};
    const objects: RdbObject[] = [];
    if (Array.isArray(rObj.RdbObjects)) {
      for (let i = 0; i < rObj.RdbObjects.length; ++i) {
        const obj = objectFromJson(rObj.RdbObjects[i], `${name} object ${r}.${i}`);
        if (obj.model && obj.model.modelIndex >= RDB_MODEL_REF_SLOTS) {
          throw new Error(`${name}: a model names slot ${obj.model.modelIndex}`);
        }
        objects.push(obj);
      }
    }
    roots.push({
      offset: objects.length === 0 ? -1 : 0,
      objects,
    });
  }

  const n = roots.length;
  const side = Math.round(Math.sqrt(n));
  const width = side * side === n ? side : n;
  const height = side * side === n ? side : 1;

  return {
    width,
    height,
    modelRefs,
    roots,
  };
}
