import type { McpToolDef } from './mcpToolDefsCore.ts';

/** MCP schemas for the parity tools; update_node_component keeps its definition in mcpServer.ts. */
export const PARITY_TOOL_DEFS: McpToolDef[] = [
  {
    name: 'delete_nodes',
    description: 'Delete nodes and their subtrees in one undoable step; clears dangling references and one-member link groups and reports what changed.',
    inputSchema: {
      type: 'object',
      required: ['nodeIds'],
      properties: {
        nodeIds: { type: 'array', items: { type: 'string' } },
        stageId: { type: 'string', description: 'Stage to edit; defaults to the active stage.' },
      },
    },
  },
  {
    name: 'delete_stage',
    description: 'Delete a non-entry stage; the entry stage and the last remaining stage are protected, and a non-empty stage requires confirm: true.',
    inputSchema: {
      type: 'object',
      required: ['stageId'],
      properties: { stageId: { type: 'string' }, confirm: { type: 'boolean' } },
    },
  },
  {
    name: 'open_classic_dungeon',
    description: 'Load a classic multi-block dungeon from mounted BLOCKS.BSA into the active (or named) stage as one undoable step.',
    inputSchema: {
      type: 'object',
      properties: {
        blocks: {
          type: 'array',
          items: {
            type: 'object',
            required: ['blockName'],
            properties: { blockName: { type: 'string' }, x: { type: 'number' }, z: { type: 'number' }, isStartingBlock: { type: 'boolean' } },
          },
        },
        blockNames: { type: 'array', items: { type: 'string' }, description: 'Shorthand: blocks laid out along +X.' },
        name: { type: 'string' },
        regionIndex: { type: 'number' },
        locationIndex: { type: 'number' },
        stageId: { type: 'string' },
        switchTo: { type: 'boolean' },
      },
    },
  },
  {
    name: 'set_prim_face_uvs',
    description: 'Set per-face UV scale, offset, and angle and/or the face texture slot on a prim component, with finite numeric validation.',
    inputSchema: {
      type: 'object',
      required: ['nodeId'],
      properties: {
        nodeId: { type: 'string' },
        faceIndex: { type: 'number' },
        faceIndices: { type: 'array', items: { type: 'number' } },
        uv: {
          type: 'object',
          properties: {
            scale: { type: 'array', items: { type: 'number' } },
            offset: { type: 'array', items: { type: 'number' } },
            angle: { type: 'number' },
          },
        },
        textureArchive: { type: 'number' },
        textureRecord: { type: 'number' },
        clear: { type: 'boolean' },
      },
    },
  },
  {
    name: 'import_worlddata_json',
    description: 'Import a loose DFU or Bunnyfall .RDB.json or .RMB.json WorldData block as a new document or insert it into the active stage.',
    inputSchema: {
      type: 'object',
      required: ['json'],
      properties: {
        json: { description: 'Parsed JSON object or UTF-8 JSON string of the .RDB.json or .RMB.json block.' },
        filename: { type: 'string' },
        mode: { type: 'string', enum: ['new', 'insert'] },
        gridX: { type: 'number' },
        gridZ: { type: 'number' },
      },
    },
  },
  {
    name: 'set_dungeon_texture_table',
    description: 'Update the active stage classic dungeon textureTable using a preset name, DFU Location ID seed, or explicit 6-slot archive array.',
    inputSchema: {
      type: 'object',
      properties: {
        preset: { type: 'string', enum: ['default', 'crypt', 'desert', 'swamp', 'castle', 'mine'] },
        locationSeed: { type: 'number' },
        textureTable: { type: 'array', items: { type: 'number' } },
      },
    },
  },
  {
    name: 'list_kits',
    description: 'List bundled and session-saved reusable sub-graph kits (.astrolabe-kit.json).',
    inputSchema: {
      type: 'object',
      properties: {
        category: { type: 'string', enum: ['Mechanism', 'Encounter', 'Trap', 'Portal', 'Custom'] },
      },
    },
  },
  {
    name: 'save_kit',
    description: 'Capture selected node subtrees as a portable centered .astrolabe-kit.json kit saved in the session.',
    inputSchema: {
      type: 'object',
      required: ['nodeIds', 'name'],
      properties: {
        nodeIds: { type: 'array', items: { type: 'string' } },
        name: { type: 'string' },
        id: { type: 'string' },
        category: { type: 'string', enum: ['Mechanism', 'Encounter', 'Trap', 'Portal', 'Custom'] },
        description: { type: 'string' },
      },
    },
  },
  {
    name: 'stamp_kit',
    description: 'Stamp a bundled, session-saved, or inline .astrolabe-kit.json kit into the active stage with remapped IDs.',
    inputSchema: {
      type: 'object',
      properties: {
        kitId: { type: 'string' },
        kit: { description: 'Inline astrolabe-kit/1 object to parse and stamp.' },
        position: { type: 'array', items: { type: 'number' } },
        parentId: { type: ['string', 'null'] },
      },
    },
  },
  {
    name: 'add_road_spline',
    description: 'Add or update a terrain-hugging road spline on the active stage, optionally baking heights and splats into ALND land.',
    inputSchema: {
      type: 'object',
      required: ['points'],
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        surface: { type: 'string', enum: ['road', 'track', 'stone'] },
        widthM: { type: 'number' },
        blendWidthM: { type: 'number' },
        points: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
        bakeToLand: { type: 'boolean' },
      },
    },
  },
  {
    name: 'blend_foundation_skirt',
    description: 'Flatten ALND land under a node or explicit footprint and smoothly blend surrounding terrain via a cosine skirt.',
    inputSchema: {
      type: 'object',
      properties: {
        nodeId: { type: 'string' },
        bounds: {
          type: 'object',
          properties: {
            minX: { type: 'number' },
            maxX: { type: 'number' },
            minZ: { type: 'number' },
            maxZ: { type: 'number' },
            targetY: { type: 'number' },
          },
        },
        skirtWidthM: { type: 'number' },
      },
    },
  },
  {
    name: 'batch_layout_nodes',
    description: 'Align selected nodes to a floor or outer wall plane, ground-snap to stage terrain, or mirror positions and rotations across X or Z.',
    inputSchema: {
      type: 'object',
      required: ['nodeIds', 'operation'],
      properties: {
        nodeIds: { type: 'array', items: { type: 'string' } },
        operation: {
          type: 'string',
          enum: ['align_floor', 'align_min_x', 'align_max_x', 'align_min_z', 'align_max_z', 'ground_snap', 'mirror_x', 'mirror_z'],
        },
        floorY: { type: 'number' },
      },
    },
  },
];
