import {
  CLASSIC_SOUND_ID_MAX,
  degToFileRot,
  type ActionLinkComponent,
  type AmbientSoundComponent,
  type ArchRefComponent,
  type ClassicPinComponent,
  rotationFields,
  type DocComponent,
  type DocNode,
  type DoorSocketComponent,
  type EncounterComponent,
  type ExitComponent,
  type FlatComponent,
  type GridPlacementComponent,
  type LightComponent,
  type LootComponent,
  type MeshComponent,
  type MeshFace,
  type NpcDialogueChoice,
  type NpcDialogueNode,
  type PoimMeshComponent,
  type PortalLinkComponent,
  type PrimComponent,
  type RmbBlockRefComponent,
  type ScenarioBeatComponent,
  type ScriptRuleAction,
  type ScriptRuleComponent,
  type SpawnComponent,
  type TriggerComponent,
  type WaypointPathComponent,
} from '@astrolabe/core';
import { parseItemRequirementSpec } from '@astrolabe/simulation';
import type { AuthoringToolHost } from './authoringToolHost.ts';
import {
  HEX_COLOR_RE,
  isPlainObject,
  optionalInt,
  optionalStringOrClear,
  parseConditionalLines,
  PIN_MODES,
  PRIM_SHAPES,
  requireBool,
  requireEnum,
  requireFinite,
  requireInt,
  requireIntIn,
  requireNonEmptyString,
  requirePair,
  requireTuple,
  requireVec3List,
  textureIndices,
} from './toolValidation.ts';

export const ENCOUNTER_BEHAVIORS = new Set(['guard', 'patrol', 'ambush', 'boss', 'rush']);
export const LOOT_TABLES = new Set(['gold', 'potion', 'weapon', 'armor', 'artifact', 'key']);
const BEAT_KINDS = new Set(['entryMessage', 'objective', 'unlockGate', 'bossDefeat', 'exitUnlock']);
const SCRIPT_EVENTS = new Set(['onEnter', 'onInteract', 'onKill', 'onKeyUsed', 'onTimer']);
const SCRIPT_ACTION_TYPES = new Set(['unlock', 'activate', 'spawn', 'message', 'grantKey', 'completeBeat', 'grantItem', 'takeItem']);
const TRIGGER_SHAPES = new Set(['box', 'sphere']);
const TRIGGER_ACTION_KINDS = new Set(['door', 'trap', 'message', 'script', 'portal']);
const PRIM_SURFACES = new Set(['floor', 'wall', 'ceiling']);
const EDGES = new Set(['N', 'E', 'S', 'W']);
const PORTAL_KINDS = new Set(['dungeon_door', 'building_door', 'gate', 'ladder', 'teleporter']);
const POIM_SHAPES = new Set(['prim', 'convex', 'box', 'none']);
const MAX_DELAY_SEC = 86_400;

function parseDialogueNodesPatch(raw: unknown): NpcDialogueNode[] {
  if (!Array.isArray(raw)) throw new Error('dialogueNodes must be an array or null');
  return raw.map((entry, ni) => {
    if (!isPlainObject(entry)) throw new Error(`dialogueNodes[${ni}] must be an object`);
    const id = requireNonEmptyString(entry.id, `dialogueNodes[${ni}].id`);
    if (typeof entry.text !== 'string') throw new Error(`dialogueNodes[${ni}].text must be a string`);
    if (!Array.isArray(entry.choices)) throw new Error(`dialogueNodes[${ni}].choices must be an array`);
    const choices: NpcDialogueChoice[] = entry.choices.map((rawCh, ci) => {
      if (!isPlainObject(rawCh)) throw new Error(`dialogueNodes[${ni}].choices[${ci}] must be an object`);
      const ch: NpcDialogueChoice = { label: requireNonEmptyString(rawCh.label, `dialogueNodes[${ni}].choices[${ci}].label`) };
      for (const k of ['whenKeyId', 'whenBeatId', 'unlessBeatId', 'grantKeyId', 'completeBeatId', 'spawnNodeId', 'nextNodeId'] as const) {
        if (rawCh[k] !== undefined) {
          const v = optionalStringOrClear(rawCh[k], `dialogueNodes[${ni}].choices[${ci}].${k}`);
          if (v) ch[k] = v;
        }
      }
      for (const k of ['whenItem', 'takeItem', 'grantItem'] as const) {
        if (rawCh[k] !== undefined && rawCh[k] !== null) {
          ch[k] = parseItemRequirementSpec(rawCh[k], `dialogueNodes[${ni}].choices[${ci}].${k}`);
        }
      }
      for (const k of ['whenItems', 'takeItems'] as const) {
        if (rawCh[k] !== undefined && rawCh[k] !== null) {
          if (!Array.isArray(rawCh[k])) throw new Error(`dialogueNodes[${ni}].choices[${ci}].${k} must be an array`);
          ch[k] = rawCh[k].map((item, ii) => parseItemRequirementSpec(item, `dialogueNodes[${ni}].choices[${ci}].${k}[${ii}]`));
        }
      }
      if (rawCh.grantGold !== undefined && rawCh.grantGold !== null) {
        ch.grantGold = requireInt(rawCh.grantGold, `dialogueNodes[${ni}].choices[${ci}].grantGold`, 0);
      }
      if (rawCh.takeGold !== undefined && rawCh.takeGold !== null) {
        ch.takeGold = requireInt(rawCh.takeGold, `dialogueNodes[${ni}].choices[${ci}].takeGold`, 0);
      }
      if (rawCh.openShop !== undefined) {
        if (typeof rawCh.openShop !== 'boolean') throw new Error(`dialogueNodes[${ni}].choices[${ci}].openShop must be a boolean`);
        ch.openShop = rawCh.openShop;
      }
      return ch;
    });
    return { id, text: entry.text, choices };
  });
}

export function patchEncounter(
  host: AuthoringToolHost,
  existing: EncounterComponent,
  patch: Record<string, unknown>,
): EncounterComponent {
  const next: EncounterComponent = { ...existing };
  if (patch.enemyId !== undefined) next.enemyId = requireInt(patch.enemyId, 'enemyId', 0);
  if (patch.enemyName !== undefined) next.enemyName = requireNonEmptyString(patch.enemyName, 'enemyName');
  if (patch.count !== undefined) next.count = requireInt(patch.count, 'count', 1);
  if (patch.levelTier !== undefined) next.levelTier = requireInt(patch.levelTier, 'levelTier', 1);
  if (patch.respawn !== undefined) {
    if (typeof patch.respawn !== 'boolean') throw new Error('Invalid respawn: expected boolean');
    next.respawn = patch.respawn;
  }
  if (patch.displayName !== undefined) next.displayName = optionalStringOrClear(patch.displayName, 'displayName');
  if (patch.hp !== undefined) next.hp = patch.hp === null ? undefined : requireInt(patch.hp, 'hp', 1);
  if (patch.damageMin !== undefined) next.damageMin = patch.damageMin === null ? undefined : requireInt(patch.damageMin, 'damageMin', 0);
  if (patch.damageMax !== undefined) next.damageMax = patch.damageMax === null ? undefined : requireInt(patch.damageMax, 'damageMax', 0);
  if (next.damageMin !== undefined && next.damageMax !== undefined && next.damageMax < next.damageMin) {
    throw new Error('Invalid damage bounds: damageMax must be >= damageMin');
  }
  if (patch.speed !== undefined) next.speed = patch.speed === null ? undefined : requireFinite(patch.speed, 'speed', 0, true);
  if (patch.behavior !== undefined) {
    next.behavior = patch.behavior === null
      ? undefined
      : requireEnum<NonNullable<EncounterComponent['behavior']>>(patch.behavior, ENCOUNTER_BEHAVIORS, 'behavior');
  }
  if (patch.aggroRadius !== undefined) {
    next.aggroRadius = patch.aggroRadius === null ? undefined : requireFinite(patch.aggroRadius, 'aggroRadius', 1, false);
  }
  if (patch.dropsGold !== undefined) {
    next.dropsGold = patch.dropsGold === null ? undefined : requireInt(patch.dropsGold, 'dropsGold', 0);
  }
  if (patch.dropsKeyId !== undefined) next.dropsKeyId = optionalStringOrClear(patch.dropsKeyId, 'dropsKeyId');
  if (patch.patrolPathId !== undefined) {
    const pathId = optionalStringOrClear(patch.patrolPathId, 'patrolPathId');
    if (pathId) {
      const pNode = host.getNode(pathId);
      if (!pNode.components.some((c) => c.kind === 'waypointPath')) {
        throw new Error(`Node '${pathId}' does not have a waypointPath component`);
      }
    }
    next.patrolPathId = pathId;
  }
  if (patch.customTags !== undefined) {
    if (patch.customTags === null) {
      next.customTags = undefined;
    } else if (!Array.isArray(patch.customTags) || patch.customTags.some((t) => typeof t !== 'string')) {
      throw new Error('Invalid customTags: expected array of strings or null');
    } else {
      next.customTags = patch.customTags.map(String);
    }
  }
  return next;
}

export function patchLoot(existing: LootComponent, patch: Record<string, unknown>): LootComponent {
  const next: LootComponent = { ...existing };
  if (patch.containerName !== undefined) next.containerName = requireNonEmptyString(patch.containerName, 'containerName');
  if (patch.lootTable !== undefined) next.lootTable = requireEnum(patch.lootTable, LOOT_TABLES, 'lootTable');
  if (patch.lockLevel !== undefined) next.lockLevel = patch.lockLevel === null ? undefined : requireInt(patch.lockLevel, 'lockLevel', 0);
  if (patch.keyId !== undefined) next.keyId = optionalStringOrClear(patch.keyId, 'keyId');
  if (patch.grantsKeyId !== undefined) next.grantsKeyId = optionalStringOrClear(patch.grantsKeyId, 'grantsKeyId');
  if (patch.grantsItem !== undefined) {
    next.grantsItem = patch.grantsItem === null ? undefined : parseItemRequirementSpec(patch.grantsItem, 'grantsItem');
  }
  if (patch.grantsGold !== undefined) {
    next.grantsGold = patch.grantsGold === null ? undefined : requireInt(patch.grantsGold, 'grantsGold', 0);
  }
  return next;
}

export function patchScenarioBeat(existing: ScenarioBeatComponent, patch: Record<string, unknown>): ScenarioBeatComponent {
  const next: ScenarioBeatComponent = { ...existing };
  if (patch.beatKind !== undefined) next.beatKind = requireEnum(patch.beatKind, BEAT_KINDS, 'beatKind');
  if (patch.order !== undefined) next.order = requireInt(patch.order, 'order');
  if (patch.title !== undefined) next.title = requireNonEmptyString(patch.title, 'title');
  if (patch.text !== undefined) {
    if (typeof patch.text !== 'string') throw new Error('Invalid text: expected string');
    next.text = patch.text;
  }
  if (patch.requiredKeyId !== undefined) next.requiredKeyId = optionalStringOrClear(patch.requiredKeyId, 'requiredKeyId');
  if (patch.targetNodeId !== undefined) next.targetNodeId = optionalStringOrClear(patch.targetNodeId, 'targetNodeId');
  if (patch.questId !== undefined) next.questId = optionalStringOrClear(patch.questId, 'questId');
  if (patch.questTitle !== undefined) next.questTitle = optionalStringOrClear(patch.questTitle, 'questTitle');
  return next;
}

/** Validates a script timer delay in seconds; null clears it. */
export function parseDelaySec(raw: unknown): number | undefined {
  if (raw === null) return undefined;
  const delay = requireFinite(raw, 'delaySec', 0);
  if (delay > MAX_DELAY_SEC) throw new Error(`Invalid delaySec: expected <= ${MAX_DELAY_SEC}`);
  return delay;
}

export function patchScriptRule(existing: ScriptRuleComponent, patch: Record<string, unknown>): ScriptRuleComponent {
  const next: ScriptRuleComponent = { ...existing };
  if (patch.delaySec !== undefined) next.delaySec = parseDelaySec(patch.delaySec);
  if (patch.triggerEvent !== undefined) next.triggerEvent = requireEnum(patch.triggerEvent, SCRIPT_EVENTS, 'triggerEvent');
  if (patch.sourceNodeId !== undefined) next.sourceNodeId = optionalStringOrClear(patch.sourceNodeId, 'sourceNodeId');
  if (patch.conditionKeyId !== undefined) next.conditionKeyId = optionalStringOrClear(patch.conditionKeyId, 'conditionKeyId');
  if (patch.actions !== undefined) {
    if (!Array.isArray(patch.actions) || patch.actions.length === 0) {
      throw new Error('Invalid actions: expected non-empty array');
    }
    next.actions = patch.actions.map((raw, i): ScriptRuleAction => {
      if (!isPlainObject(raw)) throw new Error(`actions[${i}] must be an object`);
      const type = requireEnum<ScriptRuleAction['type']>(raw.type, SCRIPT_ACTION_TYPES, `actions[${i}].type`);
      const action: ScriptRuleAction = { type };
      if (raw.targetNodeId !== undefined) {
        action.targetNodeId = optionalStringOrClear(raw.targetNodeId, `actions[${i}].targetNodeId`);
      }
      if (raw.value !== undefined) {
        if (raw.value !== null && typeof raw.value !== 'string') {
          throw new Error(`Invalid actions[${i}].value: expected string or null`);
        }
        if (typeof raw.value === 'string') action.value = raw.value;
      }
      if (type === 'grantItem' || type === 'takeItem') {
        if (raw.itemSpec === undefined) throw new Error(`actions[${i}] (${type}) requires itemSpec`);
        action.itemSpec = parseItemRequirementSpec(raw.itemSpec, `actions[${i}].itemSpec`);
      } else if (raw.itemSpec !== undefined) {
        throw new Error(`actions[${i}].itemSpec is only valid on grantItem and takeItem actions`);
      }
      return action;
    });
  }
  if (patch.itemRequirement !== undefined) {
    next.itemRequirement = patch.itemRequirement === null ? undefined : parseItemRequirementSpec(patch.itemRequirement);
  }
  if (patch.targetScripts !== undefined) {
    if (patch.targetScripts === null) {
      next.targetScripts = undefined;
    } else if (!isPlainObject(patch.targetScripts)) {
      throw new Error('Invalid targetScripts: expected object mapping strings to strings or null');
    } else {
      const mapped: Record<string, string> = {};
      for (const [k, v] of Object.entries(patch.targetScripts)) {
        if (typeof v !== 'string') throw new Error(`Invalid targetScripts.${k}: expected string`);
        mapped[k] = v;
      }
      next.targetScripts = mapped;
    }
  }
  return next;
}

export function patchTrigger(
  host: AuthoringToolHost,
  existing: TriggerComponent,
  patch: Record<string, unknown>,
): TriggerComponent {
  const next: TriggerComponent = { ...existing, action: { ...existing.action } };
  if (patch.shape !== undefined) next.shape = requireEnum(patch.shape, TRIGGER_SHAPES, 'shape');
  if (patch.halfExtents !== undefined) next.halfExtents = host.requireVec3(patch.halfExtents, 'halfExtents', true);
  if (patch.radius !== undefined) next.radius = requireFinite(patch.radius, 'radius', 0, true);
  if (patch.action !== undefined) {
    if (!isPlainObject(patch.action)) throw new Error('Invalid action: expected object');
    const ap = patch.action;
    if (ap.kind !== undefined) next.action.kind = requireEnum(ap.kind, TRIGGER_ACTION_KINDS, 'action.kind');
    if (ap.duration !== undefined) {
      if (ap.duration === null) next.action.duration = undefined;
      else {
        const d = requireFinite(ap.duration, 'action.duration', 0);
        if (d > 32767) throw new Error('Invalid action.duration: expected finite number <= 32767');
        next.action.duration = d;
      }
    }
    if (ap.magnitude !== undefined) {
      if (ap.magnitude === null) next.action.magnitude = undefined;
      else {
        const m = requireFinite(ap.magnitude, 'action.magnitude');
        if (Math.abs(m) > 65535) throw new Error('Invalid action.magnitude: |value| must be <= 65535');
        next.action.magnitude = m;
      }
    }
    if (ap.axis !== undefined) next.action.axis = ap.axis === null ? undefined : requireInt(ap.axis, 'action.axis');
    if (ap.flags !== undefined) next.action.flags = ap.flags === null ? undefined : requireInt(ap.flags, 'action.flags');
    if (ap.targetNodeId !== undefined) next.action.targetNodeId = optionalStringOrClear(ap.targetNodeId, 'action.targetNodeId');
    if (ap.message !== undefined) {
      if (ap.message !== null && typeof ap.message !== 'string') {
        throw new Error('Invalid action.message: expected string or null');
      }
      next.action.message = ap.message === null ? undefined : ap.message;
    }
  }
  return next;
}

export function patchLight(existing: LightComponent, patch: Record<string, unknown>): LightComponent {
  const next: LightComponent = { ...existing };
  if (patch.radius !== undefined) {
    const r = requireFinite(patch.radius, 'radius', 0, true);
    next.radius = Math.max(1, Math.min(36, r));
  }
  if (patch.color !== undefined) {
    if (patch.color === null) {
      next.color = undefined;
    } else if (typeof patch.color !== 'string' || !HEX_COLOR_RE.test(patch.color.trim())) {
      throw new Error(`Invalid light color '${String(patch.color)}'; expected hex string like #ffa84c`);
    } else {
      next.color = patch.color.trim();
    }
  }
  if (patch.unknown1 !== undefined) next.unknown1 = patch.unknown1 === null ? undefined : requireInt(patch.unknown1, 'unknown1');
  if (patch.unknown2 !== undefined) next.unknown2 = patch.unknown2 === null ? undefined : requireInt(patch.unknown2, 'unknown2');
  return next;
}

export function patchNpcProfile(
  existing: NonNullable<FlatComponent['npcProfile']>,
  patch: Record<string, unknown>,
): { profile: NonNullable<FlatComponent['npcProfile']>; yawChanged: boolean } {
  const next: NonNullable<FlatComponent['npcProfile']> = { ...existing };
  let yawChanged = false;
  if (patch.name !== undefined) next.name = requireNonEmptyString(patch.name, 'name');
  if (patch.lines !== undefined) {
    if (!Array.isArray(patch.lines) || patch.lines.some((l) => typeof l !== 'string')) {
      throw new Error('Invalid lines: expected array of strings');
    }
    next.lines = patch.lines.map(String);
  }
  if (patch.routeNodeId !== undefined) next.routeNodeId = optionalStringOrClear(patch.routeNodeId, 'routeNodeId');
  if (patch.heightM !== undefined) {
    const h = requireFinite(patch.heightM, 'heightM', 0, true);
    next.heightM = Math.max(0.5, h);
  }
  if (patch.yawDeg !== undefined) {
    next.yawDeg = requireFinite(patch.yawDeg, 'yawDeg');
    yawChanged = true;
  }
  if (patch.conditionalLines !== undefined) {
    next.conditionalLines = patch.conditionalLines === null ? undefined : parseConditionalLines(patch.conditionalLines);
  }
  if (patch.dialogueNodes !== undefined) {
    next.dialogueNodes = patch.dialogueNodes === null ? undefined : parseDialogueNodesPatch(patch.dialogueNodes);
  }
  if (patch.shopProfile !== undefined) {
    if (patch.shopProfile === null) {
      next.shopProfile = undefined;
    } else if (!isPlainObject(patch.shopProfile)) {
      throw new Error('shopProfile must be an object or null');
    } else {
      const sp = patch.shopProfile;
      const shopName = requireNonEmptyString(sp.shopName, 'shopProfile.shopName');
      const unlockKeyId = sp.unlockKeyId !== undefined ? optionalStringOrClear(sp.unlockKeyId, 'shopProfile.unlockKeyId') : undefined;
      const unlockBeatId = sp.unlockBeatId !== undefined ? optionalStringOrClear(sp.unlockBeatId, 'shopProfile.unlockBeatId') : undefined;
      const lockedMessage = sp.lockedMessage !== undefined ? optionalStringOrClear(sp.lockedMessage, 'shopProfile.lockedMessage') : undefined;
      if (!Array.isArray(sp.stock)) throw new Error('shopProfile.stock must be an array');
      const stock = sp.stock.map((rawItem, idx) => {
        if (!isPlainObject(rawItem)) throw new Error(`shopProfile.stock[${idx}] must be an object`);
        const id = requireNonEmptyString(rawItem.id, `shopProfile.stock[${idx}].id`);
        const name = requireNonEmptyString(rawItem.name, `shopProfile.stock[${idx}].name`);
        const priceGold = requireInt(rawItem.priceGold, `shopProfile.stock[${idx}].priceGold`, 0);
        const itemSpec = parseItemRequirementSpec(rawItem.itemSpec, `shopProfile.stock[${idx}].itemSpec`);
        const stockCount = rawItem.stockCount !== undefined && rawItem.stockCount !== null
          ? requireInt(rawItem.stockCount, `shopProfile.stock[${idx}].stockCount`, 1)
          : undefined;
        const description = rawItem.description !== undefined ? optionalStringOrClear(rawItem.description, `shopProfile.stock[${idx}].description`) : undefined;
        return {
          id,
          name,
          priceGold,
          itemSpec,
          ...(stockCount !== undefined ? { stockCount } : {}),
          ...(description ? { description } : {}),
        };
      });
      next.shopProfile = {
        shopName,
        ...(unlockKeyId ? { unlockKeyId } : {}),
        ...(unlockBeatId ? { unlockBeatId } : {}),
        ...(lockedMessage ? { lockedMessage } : {}),
        stock,
      };
    }
  }
  return { profile: next, yawChanged };
}

export function patchAmbientSound(existing: AmbientSoundComponent, patch: Record<string, unknown>): AmbientSoundComponent {
  const next: AmbientSoundComponent = { ...existing };
  if (patch.soundIndex !== undefined) next.soundIndex = requireIntIn(patch.soundIndex, 'soundIndex', 0, CLASSIC_SOUND_ID_MAX);
  if (patch.soundName !== undefined) next.soundName = optionalStringOrClear(patch.soundName, 'soundName');
  if (patch.radius !== undefined) {
    const r = requireFinite(patch.radius, 'radius', 0, true);
    next.radius = Math.max(1, Math.min(120, r));
  }
  if (patch.volume !== undefined) {
    const v = requireFinite(patch.volume, 'volume');
    next.volume = Math.max(0, Math.min(1, v));
  }
  if (patch.loop !== undefined) {
    if (typeof patch.loop !== 'boolean') throw new Error('Invalid loop: expected boolean');
    next.loop = patch.loop;
  }
  return next;
}

/** Every component kind update_node_component can patch; 'npcProfile' targets the profile on a flat. */
export const UPDATE_NODE_COMPONENT_KINDS = [
  'encounter', 'loot', 'scenarioBeat', 'scriptRule', 'trigger', 'light', 'npcProfile', 'ambientSound',
  'prim', 'mesh', 'archRef', 'flat', 'spawn', 'exit', 'doorSocket', 'classicPin', 'gridCell', 'actionLink',
  'waypointPath', 'rmbBlockRef', 'portalLink', 'poimMesh',
] as const;
export type UpdatableComponentKind = (typeof UPDATE_NODE_COMPONENT_KINDS)[number];

/** Patch keys each kind accepts; anything else is rejected so typos never silently no-op. */
const PATCH_KEYS: Record<UpdatableComponentKind, readonly string[]> = {
  encounter: ['enemyId', 'enemyName', 'count', 'levelTier', 'respawn', 'displayName', 'hp', 'damageMin', 'damageMax', 'speed', 'behavior', 'aggroRadius', 'dropsGold', 'dropsKeyId', 'patrolPathId', 'customTags'],
  loot: ['containerName', 'lootTable', 'lockLevel', 'keyId', 'grantsKeyId', 'grantsItem', 'grantsGold'],
  scenarioBeat: ['beatKind', 'order', 'title', 'text', 'requiredKeyId', 'targetNodeId', 'questId', 'questTitle'],
  scriptRule: ['triggerEvent', 'sourceNodeId', 'conditionKeyId', 'actions', 'targetScripts', 'delaySec', 'itemRequirement'],
  trigger: ['shape', 'halfExtents', 'radius', 'action'],
  light: ['radius', 'color', 'unknown1', 'unknown2'],
  npcProfile: ['name', 'lines', 'routeNodeId', 'heightM', 'yawDeg', 'conditionalLines', 'dialogueNodes', 'shopProfile'],
  ambientSound: ['soundIndex', 'soundName', 'radius', 'volume', 'loop'],
  prim: ['shape', 'size', 'hollow', 'taper', 'twist', 'slice', 'shear', 'textureArchive', 'textureRecord', 'surface'],
  mesh: ['points', 'faces', 'textureArchive', 'textureRecord'],
  archRef: ['modelId', 'description'],
  flat: ['textureArchive', 'textureRecord', 'flags', 'magnitude', 'soundIndex', 'nextObjectOffset', 'action'],
  spawn: ['tag', 'isStarting'],
  exit: ['tag'],
  doorSocket: ['edge', 'slot'],
  classicPin: ['mode', 'fields'],
  gridCell: ['x', 'z', 'isStartingBlock', 'blockName', 'waterLevel', 'castleBlock'],
  actionLink: ['triggerFlag', 'actionFlag', 'axis', 'duration', 'magnitude', 'lockLevel', 'targetNodeId', 'soundIndex', 'label'],
  waypointPath: ['points', 'loop', 'waitSec', 'speed'],
  rmbBlockRef: ['blockName', 'bsaIndex', 'gridX', 'gridZ', 'buildingCount'],
  portalLink: ['targetStageId', 'targetSpawnTag', 'portalKind', 'bidirectional', 'lockKeyId', 'buildingIndex'],
  poimMesh: ['physicsShape', 'doubleSided', 'hiddenFaces'],
};

function patchPrim(existing: PrimComponent, p: Record<string, unknown>, host: AuthoringToolHost): PrimComponent {
  const next: PrimComponent = { ...existing };
  if (p.shape !== undefined) next.shape = requireEnum(p.shape, PRIM_SHAPES, 'shape');
  if (p.size !== undefined) next.size = host.requireVec3(p.size, 'size', true);
  if (p.hollow !== undefined) {
    const h = requireFinite(p.hollow, 'hollow', 0);
    if (h > 0.85) throw new Error('Invalid hollow: expected finite number <= 0.85');
    next.hollow = h;
  }
  if (p.taper !== undefined) next.taper = p.taper === null ? undefined : requirePair(p.taper, 'taper', { maxAbs: 0.8 });
  if (p.twist !== undefined) next.twist = requireFinite(p.twist, 'twist');
  if (p.slice !== undefined) next.slice = p.slice === null ? undefined : (requireTuple(p.slice, 2, 'slice', { min: 0, max: 360 }) as [number, number]);
  if (p.shear !== undefined) next.shear = p.shear === null ? undefined : requirePair(p.shear, 'shear', { maxAbs: 1 });
  if (p.surface !== undefined) next.surface = p.surface === null ? undefined : requireEnum<NonNullable<PrimComponent['surface']>>(p.surface, PRIM_SURFACES, 'surface');
  textureIndices(next, p);
  return next;
}

function patchMesh(existing: MeshComponent, p: Record<string, unknown>): MeshComponent {
  const next: MeshComponent = { ...existing };
  if (p.points !== undefined) next.points = requireVec3List(p.points, 'points', 3);
  if (p.faces !== undefined) {
    if (!Array.isArray(p.faces) || p.faces.length === 0) throw new Error('Invalid faces: expected a non-empty array');
    next.faces = p.faces.map((f, i): MeshFace => {
      if (!isPlainObject(f) || !Array.isArray(f.points) || f.points.length < 3) throw new Error(`Invalid faces[${i}]: expected { points: >= 3 indices, texture }`);
      const pts = f.points.map((idx, k) => requireIntIn(idx, `faces[${i}].points[${k}]`, 0, Math.max(0, next.points.length - 1)));
      const tex = requirePair(f.texture ?? [next.textureArchive, next.textureRecord], `faces[${i}].texture`);
      return { points: pts, texture: [requireIntIn(tex[0], `faces[${i}].texture[0]`, 0, 510), requireIntIn(tex[1], `faces[${i}].texture[1]`, 0, 255)] };
    });
  } else if (p.points !== undefined && next.faces.some((f) => f.points.some((i) => i >= next.points.length))) {
    throw new Error('Invalid points: existing faces reference indices past the new point count; patch faces too');
  }
  textureIndices(next, p);
  return next;
}

function patchFlat(existing: FlatComponent, p: Record<string, unknown>): FlatComponent {
  const next: FlatComponent = { ...existing };
  textureIndices(next, p);
  if (p.flags !== undefined) next.flags = optionalInt(p.flags, 'flags', 0);
  if (p.magnitude !== undefined) next.magnitude = optionalInt(p.magnitude, 'magnitude', 0, 65535);
  if (p.soundIndex !== undefined) next.soundIndex = optionalInt(p.soundIndex, 'soundIndex', 0, 255);
  if (p.nextObjectOffset !== undefined) next.nextObjectOffset = optionalInt(p.nextObjectOffset, 'nextObjectOffset', -1);
  if (p.action !== undefined) next.action = optionalInt(p.action, 'action', 0);
  return next;
}

export function patchGridCell(existing: GridPlacementComponent, p: Record<string, unknown>): GridPlacementComponent {
  const next: GridPlacementComponent = { ...existing };
  if (p.x !== undefined) next.x = requireIntIn(p.x, 'x', -64, 64);
  if (p.z !== undefined) next.z = requireIntIn(p.z, 'z', -64, 64);
  if (p.isStartingBlock !== undefined) next.isStartingBlock = requireBool(p.isStartingBlock, 'isStartingBlock');
  if (p.blockName !== undefined) {
    const name = requireNonEmptyString(p.blockName, 'blockName').toUpperCase();
    if (!/^[A-Z0-9_]{1,12}\.RDB$/.test(name)) throw new Error(`Invalid blockName '${name}': expected an .RDB block name`);
    next.blockName = name;
  }
  if (p.waterLevel !== undefined) next.waterLevel = p.waterLevel === null ? undefined : requireIntIn(p.waterLevel, 'waterLevel', -32768, 32767);
  if (p.castleBlock !== undefined) next.castleBlock = p.castleBlock === null ? undefined : requireBool(p.castleBlock, 'castleBlock');
  return next;
}

function patchActionLink(existing: ActionLinkComponent, p: Record<string, unknown>, host: AuthoringToolHost): ActionLinkComponent {
  const next: ActionLinkComponent = { ...existing };
  if (p.triggerFlag !== undefined) next.triggerFlag = requireIntIn(p.triggerFlag, 'triggerFlag', 0, 255);
  if (p.actionFlag !== undefined) next.actionFlag = requireIntIn(p.actionFlag, 'actionFlag', 0, 255);
  if (p.axis !== undefined) next.axis = requireIntIn(p.axis, 'axis', 0, 255);
  if (p.duration !== undefined) {
    const d = requireFinite(p.duration, 'duration', 0);
    if (d > 32767) throw new Error('Invalid duration: expected finite number <= 32767');
    next.duration = d;
  }
  if (p.magnitude !== undefined) {
    const m = requireFinite(p.magnitude, 'magnitude');
    if (Math.abs(m) > 65535) throw new Error('Invalid magnitude: |value| must be <= 65535');
    next.magnitude = m;
  }
  if (p.lockLevel !== undefined) next.lockLevel = p.lockLevel === null ? undefined : requireIntIn(p.lockLevel, 'lockLevel', 0, 15);
  if (p.soundIndex !== undefined) next.soundIndex = optionalInt(p.soundIndex, 'soundIndex', 0, 255);
  if (p.label !== undefined) next.label = optionalStringOrClear(p.label, 'label');
  if (p.targetNodeId !== undefined) {
    const target = optionalStringOrClear(p.targetNodeId, 'targetNodeId');
    if (target) host.getNode(target);
    next.targetNodeId = target;
  }
  return next;
}

function patchWaypointPath(existing: WaypointPathComponent, p: Record<string, unknown>): WaypointPathComponent {
  const next: WaypointPathComponent = { ...existing };
  if (p.points !== undefined) next.points = requireVec3List(p.points, 'points', 2);
  if (p.loop !== undefined) next.loop = requireBool(p.loop, 'loop');
  if (p.waitSec !== undefined) next.waitSec = requireFinite(p.waitSec, 'waitSec', 0);
  if (p.speed !== undefined) next.speed = requireFinite(p.speed, 'speed', 0, true);
  return next;
}

function patchRmbBlockRef(existing: RmbBlockRefComponent, p: Record<string, unknown>): RmbBlockRefComponent {
  const next: RmbBlockRefComponent = { ...existing };
  if (p.blockName !== undefined) {
    const name = requireNonEmptyString(p.blockName, 'blockName').toUpperCase();
    if (!/^[A-Z0-9_]{1,12}\.RMB$/.test(name)) throw new Error(`Invalid blockName '${name}': expected an .RMB block name`);
    next.blockName = name;
  }
  if (p.bsaIndex !== undefined) next.bsaIndex = requireInt(p.bsaIndex, 'bsaIndex', 0);
  if (p.gridX !== undefined) next.gridX = requireIntIn(p.gridX, 'gridX', -64, 64);
  if (p.gridZ !== undefined) next.gridZ = requireIntIn(p.gridZ, 'gridZ', -64, 64);
  if (p.buildingCount !== undefined) next.buildingCount = optionalInt(p.buildingCount, 'buildingCount', 0);
  return next;
}

function patchPortalLink(existing: PortalLinkComponent, p: Record<string, unknown>, host: AuthoringToolHost): PortalLinkComponent {
  const next: PortalLinkComponent = { ...existing };
  if (p.targetStageId !== undefined) {
    const stageId = requireNonEmptyString(p.targetStageId, 'targetStageId');
    if (!Object.hasOwn(host.projectStore.snapshot.stages, stageId)) throw new Error(`Invalid targetStageId: stage '${stageId}' is not part of the project`);
    next.targetStageId = stageId;
  }
  if (p.portalKind !== undefined) next.portalKind = requireEnum(p.portalKind, PORTAL_KINDS, 'portalKind');
  if (p.targetSpawnTag !== undefined) next.targetSpawnTag = optionalStringOrClear(p.targetSpawnTag, 'targetSpawnTag');
  if (p.bidirectional !== undefined) next.bidirectional = requireBool(p.bidirectional, 'bidirectional');
  if (p.lockKeyId !== undefined) next.lockKeyId = optionalStringOrClear(p.lockKeyId, 'lockKeyId');
  if (p.buildingIndex !== undefined) next.buildingIndex = optionalInt(p.buildingIndex, 'buildingIndex', 0);
  return next;
}

function patchPoimMesh(existing: PoimMeshComponent, p: Record<string, unknown>): PoimMeshComponent {
  const next: PoimMeshComponent = { ...existing };
  if (p.physicsShape !== undefined) next.physicsShape = requireEnum(p.physicsShape, POIM_SHAPES, 'physicsShape');
  if (p.doubleSided !== undefined) next.doubleSided = requireBool(p.doubleSided, 'doubleSided');
  if (p.hiddenFaces !== undefined) {
    if (p.hiddenFaces === null) next.hiddenFaces = undefined;
    else if (!Array.isArray(p.hiddenFaces)) throw new Error('Invalid hiddenFaces: expected an array of face indices or null');
    else next.hiddenFaces = [...new Set(p.hiddenFaces.map((f, i) => requireInt(f, `hiddenFaces[${i}]`, 0)))].sort((a, b) => a - b);
  }
  return next;
}

/** Applies one validated patch to a component of the named kind; npcProfile is handled by the caller. */
function patchComponent(host: AuthoringToolHost, kind: Exclude<UpdatableComponentKind, 'npcProfile'>, c: DocComponent, p: Record<string, unknown>): DocComponent {
  switch (kind) {
    case 'encounter': return patchEncounter(host, c as EncounterComponent, p);
    case 'loot': return patchLoot(c as LootComponent, p);
    case 'scenarioBeat': return patchScenarioBeat(c as ScenarioBeatComponent, p);
    case 'scriptRule': return patchScriptRule(c as ScriptRuleComponent, p);
    case 'trigger': return patchTrigger(host, c as TriggerComponent, p);
    case 'light': return patchLight(c as LightComponent, p);
    case 'ambientSound': return patchAmbientSound(c as AmbientSoundComponent, p);
    case 'prim': return patchPrim(c as PrimComponent, p, host);
    case 'mesh': return patchMesh(c as MeshComponent, p);
    case 'archRef': {
      const next: ArchRefComponent = { ...(c as ArchRefComponent) };
      if (p.modelId !== undefined) next.modelId = requireIntIn(p.modelId, 'modelId', 0, 999_999);
      if (p.description !== undefined) next.description = optionalStringOrClear(p.description, 'description');
      return next;
    }
    case 'flat': return patchFlat(c as FlatComponent, p);
    case 'spawn': {
      const next: SpawnComponent = { ...(c as SpawnComponent) };
      if (p.tag !== undefined) next.tag = requireNonEmptyString(p.tag, 'tag');
      if (p.isStarting !== undefined) next.isStarting = requireBool(p.isStarting, 'isStarting');
      return next;
    }
    case 'exit': {
      const next: ExitComponent = { ...(c as ExitComponent) };
      if (p.tag !== undefined) next.tag = requireNonEmptyString(p.tag, 'tag');
      return next;
    }
    case 'doorSocket': {
      const next: DoorSocketComponent = { ...(c as DoorSocketComponent) };
      if (p.edge !== undefined) next.edge = requireEnum(p.edge, EDGES, 'edge');
      if (p.slot !== undefined) next.slot = requireIntIn(p.slot, 'slot', 0, 1) as 0 | 1;
      return next;
    }
    case 'classicPin': {
      const next: ClassicPinComponent = { ...(c as ClassicPinComponent) };
      if (p.mode !== undefined) next.mode = requireEnum(p.mode, PIN_MODES, 'mode');
      if (p.fields !== undefined) {
        if (p.fields !== null && !isPlainObject(p.fields)) throw new Error('Invalid fields: expected object or null');
        next.fields = p.fields === null ? undefined : { ...(next.fields ?? {}), ...p.fields };
      }
      return next;
    }
    case 'gridCell': return patchGridCell(c as GridPlacementComponent, p);
    case 'actionLink': return patchActionLink(c as ActionLinkComponent, p, host);
    case 'waypointPath': return patchWaypointPath(c as WaypointPathComponent, p);
    case 'rmbBlockRef': return patchRmbBlockRef(c as RmbBlockRefComponent, p);
    case 'portalLink': return patchPortalLink(c as PortalLinkComponent, p, host);
    case 'poimMesh': return patchPoimMesh(c as PoimMeshComponent, p);
  }
}

export function updateNodeComponent(host: AuthoringToolHost, args: Record<string, unknown>) {
  const nodeId = String(args.nodeId ?? '');
  const existing = host.getNode(nodeId);
  const kind = requireEnum<UpdatableComponentKind>(args.componentKind, new Set(UPDATE_NODE_COMPONENT_KINDS), 'componentKind');
  if (!isPlainObject(args.patch)) throw new Error('update_node_component requires patch to be a plain object');
  const patch = args.patch;
  const unknown = Object.keys(patch).filter((k) => !PATCH_KEYS[kind].includes(k));
  if (unknown.length > 0) {
    throw new Error(`Unknown ${kind} patch field(s) ${unknown.join(', ')}; allowed: ${PATCH_KEYS[kind].join(', ')}`);
  }
  const wanted = args.componentIndex === undefined ? undefined : requireInt(args.componentIndex, 'componentIndex', 0);
  const matches = (c: DocComponent) => (kind === 'npcProfile' ? c.kind === 'flat' && Boolean(c.npcProfile) : c.kind === kind);
  const index = wanted ?? existing.components.findIndex(matches);
  const target = index >= 0 ? existing.components[index] : undefined;
  if (!target || !matches(target)) {
    throw new Error(wanted === undefined
      ? `Node '${nodeId}' does not have component '${kind}'`
      : `Node '${nodeId}' component ${wanted} does not have component '${kind}'`);
  }
  let rotation: Partial<Pick<DocNode, 'r' | 'q'>> = {};
  let result: unknown;
  let replacement: DocComponent;
  if (kind === 'npcProfile') {
    const flat = target as FlatComponent;
    const { profile, yawChanged } = patchNpcProfile(flat.npcProfile!, patch);
    if (yawChanged && profile.yawDeg !== undefined) rotation = rotationFields(degToFileRot([0, profile.yawDeg, 0]));
    replacement = { ...flat, npcProfile: profile };
    result = profile;
  } else {
    replacement = patchComponent(host, kind, target, patch);
    result = replacement;
  }
  const components = existing.components.map((c, i) => (i === index ? replacement : c));
  host.projectStore.updateNode(
    nodeId,
    { components, ...rotation },
    `Update ${kind} on ${existing.name}`,
    { origin: 'agent' },
  );
  return { ok: true, nodeId, componentKind: kind, componentIndex: index, component: result, revision: host.projectStore.version };
}
