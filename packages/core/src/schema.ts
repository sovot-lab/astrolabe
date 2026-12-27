export const AUTHORING_SCHEMA_VERSION = 'astrolabe-doc/3';
export const AUTHORING_SCHEMA_VERSION_V4 = 'astrolabe-doc/4';
export type HistoryOrigin = 'human' | 'agent';

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
export type FileRotation = [number, number, number];

export type PrimShape = 'box' | 'cylinder' | 'wedge' | 'prism' | 'cone' | 'archway';
export type EdgeAxis = 'N' | 'E' | 'S' | 'W';
export type AssetMode = 'arena2' | 'fallback';
export type AuthoringMode = 'dungeonOnly' | 'dungeonAndScenario';

export type NodeKind =
  | 'stage' | 'room' | 'block' | 'mesh' | 'prim' | 'light' | 'flat' | 'trigger'
  | 'spawn' | 'exit' | 'pin' | 'encounter' | 'loot' | 'scenario' | 'waypoint' | 'script'
  | 'rmbBlock' | 'portal' | 'poim' | 'sound';

export interface FaceUvAlign {
  scale?: [number, number];
  offset?: [number, number];
  angle?: number;
}

export interface MeshFace {
  points: number[];
  texture: [number, number];
  uv?: FaceUvAlign;
}

export interface ClassicObjectSnapshot {
  /** Set when the block came from an imported file instead of BLOCKS.BSA. */
  source?: 'json';
  bsaIndex?: number;
  bsaPosition?: number;
  modelRefs: Array<{ modelId: string; modelIdNum: number; description: string }>;
  roots: Array<{
    offset: number;
    objects: Array<{
      position: number;
      index: number;
      x: number;
      y: number;
      z: number;
      type: 'Model' | 'Light' | 'Flat';
      model?: {
        xRotation: number;
        yRotation: number;
        zRotation: number;
        modelIndex: number;
        triggerFlagStartingLock: number;
        soundIndex: number;
        actionOffset: number;
        action: {
          position: number;
          axis: number;
          duration: number;
          magnitude: number;
          nextObjectOffset: number;
          flags: number;
          previousObjectOffset: number;
          nextObjectIndex: number;
        };
      };
      flat?: {
        position: number;
        textureArchive: number;
        textureRecord: number;
        flags: number;
        magnitude: number;
        soundIndex: number;
        factionOrMobileId: number;
        nextObjectOffset: number;
        action: number;
        npcPerson?: { Name: string; Lines: string[] };
      };
      light?: {
        unknown1: number;
        unknown2: number;
        radius: number;
      };
    }>;
  }>;
  width: number;
  height: number;
}

export interface PrimComponent {
  kind: 'prim';
  shape: PrimShape;
  size: Vec3;
  hollow?: number;
  taper?: [number, number];
  twist?: number;
  slice?: [number, number];
  shear?: [number, number];
  textureArchive: number;
  textureRecord: number;
  faceTextures?: Record<number, [number, number]>;
  faceUvs?: Record<number, FaceUvAlign>;
  /** Architectural shell role: shells skip editor picking, and ceilings exist only in Walk Mode. */
  surface?: 'floor' | 'wall' | 'ceiling';
}

export interface MeshComponent {
  kind: 'mesh';
  points: Vec3[];
  faces: MeshFace[];
  textureArchive: number;
  textureRecord: number;
}

export interface ArchRefComponent {
  kind: 'archRef';
  modelId: number;
  description?: string;
}

export interface LightComponent {
  kind: 'light';
  /** Meters (typically 8.0 to 10.5). Classic RDB radii convert at import and export; see classicLightRadiusToMetres. */
  radius: number;
  color?: string;
  unknown1?: number;
  unknown2?: number;
}

export interface NpcShopItem {
  id: string;
  name: string;
  priceGold: number;
  itemSpec: ItemRequirementSpec;
  stockCount?: number;
  description?: string;
}

export interface NpcShopProfile {
  shopName: string;
  unlockKeyId?: string;
  unlockBeatId?: string;
  lockedMessage?: string;
  stock: NpcShopItem[];
}

export interface NpcDialogueChoice {
  label: string;
  whenKeyId?: string; whenBeatId?: string; unlessBeatId?: string;
  whenItem?: ItemRequirementSpec; whenItems?: ItemRequirementSpec[];
  grantKeyId?: string; completeBeatId?: string;
  grantGold?: number; takeGold?: number; openShop?: boolean;
  takeItem?: ItemRequirementSpec; takeItems?: ItemRequirementSpec[];
  grantItem?: ItemRequirementSpec;
  spawnNodeId?: string;
  nextNodeId?: string;
}

export interface NpcDialogueNode { id: string; text: string; choices: NpcDialogueChoice[]; }

export interface FlatComponent {
  kind: 'flat';
  textureArchive: number;
  textureRecord: number;
  flags?: number;
  magnitude?: number;
  soundIndex?: number;
  nextObjectOffset?: number;
  action?: number;
  npcProfile?: {
    name: string;
    lines: string[];
    routeNodeId?: string;
    heightM?: number;
    yawDeg?: number;
    conditionalLines?: Array<{
      whenKeyId?: string;
      whenBeatId?: string;
      whenKilledId?: string;
      lines: string[];
    }>;
    dialogueNodes?: NpcDialogueNode[];
    shopProfile?: NpcShopProfile;
  };
}

export interface TriggerComponent {
  kind: 'trigger';
  shape: 'box' | 'sphere';
  halfExtents: Vec3;
  radius: number;
  action: {
    kind: 'door' | 'trap' | 'message' | 'script' | 'portal';
    duration?: number;
    magnitude?: number;
    axis?: number;
    flags?: number;
    targetNodeId?: string;
    message?: string;
  };
}

export interface SpawnComponent {
  kind: 'spawn';
  tag: string;
  isStarting: boolean;
}

export interface ExitComponent {
  kind: 'exit';
  tag: string;
}

export interface DoorSocketComponent {
  kind: 'doorSocket';
  edge: EdgeAxis;
  slot: 0 | 1;
}

export type RmbRecordListKind = 'models' | 'flats' | 'section3' | 'people' | 'doors';

export type RmbRecordPath =
  | { section: 'buildingExterior'; buildingIndex: number; list: RmbRecordListKind; recordIndex: number }
  | { section: 'buildingInterior'; buildingIndex: number; list: RmbRecordListKind; recordIndex: number }
  | { section: 'miscModel'; recordIndex: number }
  | { section: 'miscFlat'; recordIndex: number }
  | { section: 'groundTile'; x: number; z: number }
  | { section: 'groundScenery'; x: number; z: number };

export interface ClassicPinComponent {
  kind: 'classicPin';
  bsaIndex: number;
  blockName: string;
  rootIndex: number;
  objectIndex: number;
  mode: 'set' | 'hide' | 'detach' | 'adopt';
  snapshotKey?: string;
  fields?: Record<string, unknown>;
  rmbPath?: RmbRecordPath;
}

export interface RmbBlockRefComponent {
  kind: 'rmbBlockRef';
  blockName: string;
  bsaIndex: number;
  gridX: number;
  gridZ: number;
  snapshotKey?: string;
  buildingCount?: number;
}

export interface PortalLinkComponent {
  kind: 'portalLink';
  targetStageId: string;
  targetSpawnTag?: string;
  portalKind: 'dungeon_door' | 'building_door' | 'gate' | 'ladder' | 'teleporter';
  bidirectional?: boolean;
  lockKeyId?: string;
  buildingIndex?: number;
}

export interface PoimMeshComponent {
  kind: 'poimMesh';
  assetHash: string;
  physicsShape: 'prim' | 'convex' | 'box' | 'none';
  doubleSided?: boolean;
  hiddenFaces?: number[];
  materialOverrides?: Record<number, { tint?: [number, number, number]; alpha?: number; emissive?: number; textureSha?: string; textureArchive?: number; textureRecord?: number }>;
}

export interface GridPlacementComponent {
  kind: 'gridCell';
  x: number;
  z: number;
  isStartingBlock: boolean;
  blockName: string;
  waterLevel?: number;
  castleBlock?: boolean;
}

export interface ActionLinkComponent {
  kind: 'actionLink';
  triggerFlag: number;
  actionFlag: number;
  axis: number;
  duration: number;
  magnitude: number;
  lockLevel?: number;
  targetNodeId?: string;
  soundIndex?: number;
  label?: string;
}

export interface EncounterComponent {
  kind: 'encounter';
  enemyId: number;
  enemyName: string;
  count: number;
  levelTier: number;
  respawn?: boolean;
  displayName?: string;
  hp?: number;
  damageMin?: number;
  damageMax?: number;
  speed?: number;
  behavior?: 'guard' | 'patrol' | 'ambush' | 'boss' | 'rush';
  aggroRadius?: number;
  dropsGold?: number;
  dropsKeyId?: string;
  patrolPathId?: string;
  customTags?: string[];
}

export interface LootComponent {
  kind: 'loot';
  containerName: string;
  lootTable: 'gold' | 'potion' | 'weapon' | 'armor' | 'artifact' | 'key';
  lockLevel?: number;
  keyId?: string;
  grantsKeyId?: string;
  grantsItem?: ItemRequirementSpec;
  grantsGold?: number;
}

export interface ScenarioBeatComponent {
  kind: 'scenarioBeat';
  beatKind: 'entryMessage' | 'objective' | 'unlockGate' | 'bossDefeat' | 'exitUnlock';
  order: number;
  title: string;
  text: string;
  requiredKeyId?: string;
  targetNodeId?: string;
  questId?: string;
  questTitle?: string;
}

export interface WaypointPathComponent {
  kind: 'waypointPath';
  points: Vec3[];
  loop: boolean;
  waitSec: number;
  speed: number;
}

/** How an item requirement matches inventory: one exact item ID, one template plus material, or a weapon family plus material. */
export type ItemMatchMode = 'exact' | 'template' | 'family';

export interface ItemRequirementSpec {
  matchMode: ItemMatchMode;
  itemId?: string;
  itemGroup?: string;
  templateId?: number;
  familyId?: string;
  /** Weapon material index; omitted means any material. */
  material?: number;
  allowEnchanted?: boolean;
  allowDamaged?: boolean;
  allowQuestItems?: boolean;
  consume?: boolean;
  count?: number;
  label?: string;
}

export interface ScriptRuleAction {
  type: 'unlock' | 'activate' | 'spawn' | 'message' | 'grantKey' | 'completeBeat' | 'grantItem' | 'takeItem';
  targetNodeId?: string;
  value?: string;
  itemSpec?: ItemRequirementSpec;
}

export interface ScriptRuleComponent {
  kind: 'scriptRule';
  triggerEvent: 'onEnter' | 'onInteract' | 'onKill' | 'onKeyUsed' | 'onTimer';
  sourceNodeId?: string;
  conditionKeyId?: string;
  delaySec?: number;
  actions: ScriptRuleAction[];
  targetScripts?: Record<string, string>;
  /** Items the player must hand over before the rule fires. */
  itemRequirement?: ItemRequirementSpec;
}

export interface AmbientSoundComponent {
  kind: 'ambientSound';
  soundIndex: number;
  soundName?: string;
  radius: number;
  volume: number;
  loop: boolean;
}

export type DocComponent =
  | PrimComponent | MeshComponent | ArchRefComponent | LightComponent | FlatComponent
  | TriggerComponent | SpawnComponent | ExitComponent | DoorSocketComponent
  | ClassicPinComponent | GridPlacementComponent | ActionLinkComponent
  | EncounterComponent | LootComponent | ScenarioBeatComponent
  | WaypointPathComponent | ScriptRuleComponent | AmbientSoundComponent
  | RmbBlockRefComponent | PortalLinkComponent | PoimMeshComponent;

export interface DocNode {
  id: string;
  parentId: string | null;
  name: string;
  kind: NodeKind;
  t: Vec3;
  r: FileRotation;
  q?: Quat;
  s: Vec3;
  visible?: boolean;
  locked?: boolean;
  linkGroupId?: string;
  components: DocComponent[];
  meta?: Record<string, unknown>;
}

export interface StageLocation {
  name: string;
  regionIndex: number;
  locationType: number;
  dungeonType: number;
  worldClimate: number;
  pixelX: number;
  pixelY: number;
  discovered: boolean;
  entranceBlock: string;
  idRange: number;
  dungeonNumber: number;
  textureTable?: number[];
}

export interface AssetBlobRef {
  id: string;
  mime: string;
  path: string;
  size: number;
  sha256?: string;
}

export interface AstrolabeDocument {
  schema: typeof AUTHORING_SCHEMA_VERSION;
  id: string;
  title: string;
  author: string;
  description: string;
  assetMode: AssetMode;
  authoringMode?: AuthoringMode;
  focusNodeId?: string;
  stage: StageLocation;
  nodes: Record<string, DocNode>;
  rootOrder: string[];
  children: Record<string, string[]>;
  blockSnapshots?: Record<string, ClassicObjectSnapshot>;
  qrcOverride?: string;
  assets: Record<string, AssetBlobRef>;
}
