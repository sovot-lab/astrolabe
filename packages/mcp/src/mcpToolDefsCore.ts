import { UPDATE_NODE_COMPONENT_KINDS } from './componentPatchers.ts';

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const CORE_MCP_TOOL_DEFS: McpToolDef[] = [
  { name: 'doc_summary', description: 'Return document title, stage metadata, node counts, and undo state.', inputSchema: { type: 'object', properties: {} } },
  {
    name: 'list_nodes',
    description: 'List scene nodes with optional kind or parentId filters.',
    inputSchema: { type: 'object', properties: { kind: { type: 'string' }, parentId: { type: 'string' } } },
  },
  { name: 'get_door_sockets', description: 'List doorway sockets and world positions.', inputSchema: { type: 'object', properties: {} } },
  { name: 'check_playability', description: 'Verify spawn/exit connectivity, socket alignment, and clearance.', inputSchema: { type: 'object', properties: {} } },
  {
    name: 'target_lint',
    description: 'Compile current document for dfu, dfo, or any added fork and return diagnostics and conservation ledger.',
    inputSchema: { type: 'object', properties: { target: { type: 'string' } } },
  },
  {
    name: 'compile_target',
    description: 'Compile current document for a target fork and list emitted output artifacts.',
    inputSchema: { type: 'object', properties: { target: { type: 'string' } } },
  },
  {
    name: 'place_room_at_socket',
    description: 'Snap a new hollowed stone chamber adjacent to an existing block or room.',
    inputSchema: {
      type: 'object',
      properties: {
        anchorNodeId: { type: 'string' },
        edge: { type: 'string', enum: ['N', 'E', 'S', 'W'] },
        name: { type: 'string' },
        size: { type: 'array', items: { type: 'number' } },
      },
    },
  },
  {
    name: 'add_prim',
    description: 'Add a parametric prim mesh to the dungeon.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        shape: { type: 'string', enum: ['box', 'cylinder', 'wedge', 'prism', 'cone', 'archway'] },
        size: { type: 'array', items: { type: 'number' } },
        t: { type: 'array', items: { type: 'number' } },
        rDeg: { type: 'array', items: { type: 'number' } },
        hollow: { type: 'number' },
        twist: { type: 'number' },
        parentId: { type: 'string' },
      },
    },
  },
  {
    name: 'edit_prim_shape',
    description: 'Modify Advanced Shape parameters (shape, hollow, taper, twist, size) of an existing prim.',
    inputSchema: {
      type: 'object',
      required: ['nodeId'],
      properties: {
        nodeId: { type: 'string' },
        shape: { type: 'string' },
        hollow: { type: 'number' },
        twist: { type: 'number' },
        taper: { type: 'array', items: { type: 'number' } },
        size: { type: 'array', items: { type: 'number' } },
      },
    },
  },
  {
    name: 'add_trigger',
    description: 'Insert a volumetric trigger zone.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        t: { type: 'array', items: { type: 'number' } },
        shape: { type: 'string', enum: ['box', 'sphere'] },
        radius: { type: 'number', description: 'Trigger radius in meters (defaults to halfExtents[0]).' },
        halfExtents: { type: 'array', items: { type: 'number' } },
        actionKind: { type: 'string', enum: ['door', 'trap', 'message', 'script', 'portal'] },
        targetNodeId: { type: 'string' },
        message: { type: 'string' },
        parentId: { type: 'string' },
      },
    },
  },
  {
    name: 'patch_classic_pin',
    description: 'Set, hide, detach, or adopt (revert) a classic ARENA2 block element.',
    inputSchema: {
      type: 'object',
      required: ['nodeId', 'mode'],
      properties: {
        nodeId: { type: 'string' },
        mode: { type: 'string', enum: ['set', 'hide', 'detach', 'adopt'] },
        t: { type: 'array', items: { type: 'number' } },
        fields: { type: 'object' },
      },
    },
  },
  {
    name: 'apply_remediation',
    description: 'Apply a 1-click target compiler fix to resolve a diagnostic.',
    inputSchema: {
      type: 'object',
      properties: {
        target: { type: 'string' },
        code: { type: 'string' },
        nodeId: { type: 'string' },
      },
    },
  },
  {
    name: 'open_classic_block',
    description: 'Open a named .RDB block from mounted BLOCKS.BSA into the active document.',
    inputSchema: { type: 'object', required: ['blockName'], properties: { blockName: { type: 'string' } } },
  },
  {
    name: 'wire_action_chain',
    description: 'Attach or update an ActionLinkComponent on sourceNodeId pointing to targetNodeId.',
    inputSchema: {
      type: 'object',
      required: ['sourceNodeId'],
      properties: {
        sourceNodeId: { type: 'string' },
        targetNodeId: { type: 'string' },
        triggerFlag: { type: 'number' },
        actionFlag: { type: 'number' },
        axis: { type: 'number' },
        duration: { type: 'number' },
        magnitude: { type: 'number' },
        lockLevel: { type: 'number' },
        label: { type: 'string' },
      },
    },
  },
  {
    name: 'link_nodes',
    description: 'Group multiple nodeIds into a shared linkGroupId.',
    inputSchema: { type: 'object', required: ['nodeIds'], properties: { nodeIds: { type: 'array', items: { type: 'string' } } } },
  },
  {
    name: 'duplicate_node',
    description: 'Duplicate a node cleanly inside the scene.',
    inputSchema: { type: 'object', required: ['nodeId'], properties: { nodeId: { type: 'string' } } },
  },
  {
    name: 'add_encounter',
    description: 'Place an enemy encounter spawn in the active dungeon.',
    inputSchema: {
      type: 'object',
      properties: {
        parentId: { type: 'string' },
        name: { type: 'string' },
        enemyId: { type: 'number' },
        enemyName: { type: 'string' },
        count: { type: 'number' },
        levelTier: { type: 'number' },
        t: { type: 'array', items: { type: 'number' } },
      },
    },
  },
  {
    name: 'add_loot',
    description: 'Place a loot container or key source in the active dungeon.',
    inputSchema: {
      type: 'object',
      properties: {
        parentId: { type: 'string' },
        containerName: { type: 'string' },
        lootTable: { type: 'string', enum: ['gold', 'potion', 'weapon', 'armor', 'artifact', 'key'] },
        lockLevel: { type: 'number' },
        keyId: { type: 'string' },
        grantsKeyId: { type: 'string' },
        t: { type: 'array', items: { type: 'number' } },
      },
    },
  },
  {
    name: 'add_scenario_beat',
    description: 'Place a quest beat or key objective marker in the active dungeon.',
    inputSchema: {
      type: 'object',
      properties: {
        parentId: { type: 'string' },
        beatKind: { type: 'string', enum: ['entryMessage', 'objective', 'unlockGate', 'bossDefeat', 'exitUnlock'] },
        order: { type: 'number' },
        title: { type: 'string' },
        text: { type: 'string' },
        requiredKeyId: { type: 'string' },
        targetNodeId: { type: 'string' },
        t: { type: 'array', items: { type: 'number' } },
      },
    },
  },
  {
    name: 'paint_prim_face',
    description: 'Assign an ARENA2 texture archive and record to one face of a prim node.',
    inputSchema: {
      type: 'object',
      required: ['nodeId', 'faceIndex', 'textureArchive', 'textureRecord'],
      properties: {
        nodeId: { type: 'string' },
        faceIndex: { type: 'number' },
        textureArchive: { type: 'number' },
        textureRecord: { type: 'number' },
      },
    },
  },
  { name: 'undo', description: 'Undo the previous transactional change.', inputSchema: { type: 'object', properties: {} } },
  { name: 'redo', description: 'Redo a previously undone change.', inputSchema: { type: 'object', properties: {} } },
  { name: 'pack_archive', description: 'Serialize the full multi-stage project into a SHA-verified astrolabe-doc/4 .astrolabe archive.', inputSchema: { type: 'object', properties: {} } },
  {
    name: 'set_authoring_mode',
    description: 'Switch document authoring mode between dungeonOnly and dungeonAndScenario.',
    inputSchema: {
      type: 'object',
      required: ['mode'],
      properties: { mode: { type: 'string', enum: ['dungeonOnly', 'dungeonAndScenario'] } },
    },
  },
  {
    name: 'add_custom_monster',
    description: 'Place a customized monster encounter with HP, damage bounds, speed, behavior, key drop, and optional patrol link.',
    inputSchema: {
      type: 'object',
      required: ['name', 't', 'enemyId'],
      properties: {
        name: { type: 'string' },
        parentId: { type: 'string' },
        t: { type: 'array', items: { type: 'number' } },
        enemyId: { type: 'number' },
        count: { type: 'number' },
        levelTier: { type: 'number' },
        displayName: { type: 'string' },
        hp: { type: 'number' },
        damageMin: { type: 'number' },
        damageMax: { type: 'number' },
        speed: { type: 'number' },
        behavior: { type: 'string', enum: ['guard', 'patrol', 'ambush', 'boss', 'rush'] },
        aggroRadius: { type: 'number' },
        dropsGold: { type: 'number' },
        dropsKeyId: { type: 'string' },
        patrolPathId: { type: 'string' },
      },
    },
  },
  {
    name: 'create_waypoint_path',
    description: 'Create an ordered 3D waypoint patrol path node.',
    inputSchema: {
      type: 'object',
      required: ['name', 'points'],
      properties: {
        name: { type: 'string' },
        parentId: { type: 'string' },
        points: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
        loop: { type: 'boolean' },
        waitSec: { type: 'number' },
        speed: { type: 'number' },
      },
    },
  },
  {
    name: 'attach_patrol',
    description: 'Attach an existing encounter node to a waypointPath node for patrol movement.',
    inputSchema: {
      type: 'object',
      required: ['monsterNodeId', 'waypointPathId'],
      properties: {
        monsterNodeId: { type: 'string' },
        waypointPathId: { type: 'string' },
      },
    },
  },
  {
    name: 'edit_waypoint_point',
    description: 'Add, move, remove, reorder points, or update settings on a waypointPath node.',
    inputSchema: {
      type: 'object',
      required: ['nodeId', 'op'],
      properties: {
        nodeId: { type: 'string' },
        op: { type: 'string', enum: ['add', 'move', 'remove', 'reorder', 'settings'] },
        index: { type: 'number' },
        toIndex: { type: 'number' },
        position: { type: 'array', items: { type: 'number' } },
        waitSec: { type: 'number' },
        speed: { type: 'number' },
        loop: { type: 'boolean' },
      },
    },
  },
  {
    name: 'update_node_component',
    description: 'Patch structured fields on any node component kind while validating types, enums, and field names and preserving unspecified fields.',
    inputSchema: {
      type: 'object',
      required: ['nodeId', 'componentKind', 'patch'],
      properties: {
        nodeId: { type: 'string' },
        componentKind: { type: 'string', enum: [...UPDATE_NODE_COMPONENT_KINDS] },
        patch: { type: 'object' },
        componentIndex: { type: 'number', description: 'Absolute component index when a node carries several components of the kind.' },
      },
    },
  },
  {
    name: 'add_script_rule',
    description: 'Create a portable ScriptRuleComponent node with trigger event, actions, and optional target runtime scripts.',
    inputSchema: {
      type: 'object',
      required: ['name', 'triggerEvent', 'actions'],
      properties: {
        name: { type: 'string' },
        parentId: { type: 'string' },
        triggerEvent: { type: 'string', enum: ['onEnter', 'onInteract', 'onKill', 'onKeyUsed', 'onTimer'] },
        sourceNodeId: { type: 'string' },
        conditionKeyId: { type: 'string' },
        delaySec: { type: 'number', description: 'Seconds before an onTimer rule fires (0 to 86400).' },
        actions: {
          type: 'array',
          items: { type: 'object' },
          description: "Each action has type (unlock, activate, spawn, message, grantKey, completeBeat, grantItem, takeItem), optional targetNodeId and value; grantItem and takeItem require itemSpec.",
        },
        targetScripts: { type: 'object' },
        itemRequirement: {
          type: 'object',
          description: "Items the player must hand over before the rule fires: matchMode 'exact' (itemId), 'template' (templateId, optional itemGroup), or 'family' (familyId western-sword, all-swords, axe, blunt, bow); optional material (0 Iron .. 9 Daedric), count, allowEnchanted (default false), allowDamaged (default true), allowQuestItems (default false except exact), consume (default true), label.",
        },
      },
    },
  },
  {
    name: 'build_multipart_dungeon',
    description: 'Generate a complete connected multi-room dungeon with optional patrols, custom boss, scripts, and scenario.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        rooms: { type: 'number' },
        theme: { type: 'string', enum: ['crypt', 'vault', 'citadel', 'catacomb'] },
        authoringMode: { type: 'string', enum: ['dungeonOnly', 'dungeonAndScenario'] },
        includePatrols: { type: 'boolean' },
        includeCustomBoss: { type: 'boolean' },
        includeScripts: { type: 'boolean' },
        includeScenario: { type: 'boolean' },
      },
    },
  },
  {
    name: 'query_floors',
    description: 'Query walkable floor heights at (x, z) and compute stacked dungeon floor level bookmarks.',
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number' },
        z: { type: 'number' },
        maxY: { type: 'number' },
      },
    },
  },
  {
    name: 'test_clearance',
    description: 'Test humanoid capsule clearance against wall and prop triangles at [x, footY, z].',
    inputSchema: {
      type: 'object',
      required: ['pos'],
      properties: {
        pos: { type: 'array', items: { type: 'number' } },
        radius: { type: 'number' },
        bodyHeight: { type: 'number' },
      },
    },
  },
  {
    name: 'list_doorway_portals',
    description: 'Extract doorway portals across all dungeon blocks and report spatial connectivity alignment.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'stitch_classic_block',
    description: 'Stitch a real BLOCKS.BSA classic .RDB block onto an open edge without generating prim geometry.',
    inputSchema: {
      type: 'object',
      properties: {
        anchorNodeId: { type: 'string' },
        edge: { type: 'string', enum: ['N', 'E', 'S', 'W'] },
        blockName: { type: 'string' },
      },
    },
  },
  {
    name: 'place_on_floor',
    description: 'Snap a flat, archRef, encounter, loot, light, or trigger onto a verified clear floor; rejects wall clipping unless force is true.',
    inputSchema: {
      type: 'object',
      required: ['x', 'z', 'kind'],
      properties: {
        x: { type: 'number' },
        z: { type: 'number' },
        maxY: { type: 'number' },
        radius: { type: 'number' },
        force: { type: 'boolean' },
        kind: { type: 'string', enum: ['encounter', 'loot', 'light', 'trigger', 'archRef', 'flat'] },
        name: { type: 'string' },
        parentId: { type: 'string' },
        enemyId: { type: 'number' },
        enemyName: { type: 'string' },
        displayName: { type: 'string' },
        hp: { type: 'number' },
        behavior: { type: 'string', enum: ['guard', 'patrol', 'ambush', 'boss', 'rush'] },
        dropsKeyId: { type: 'string' },
        containerName: { type: 'string' },
        lootTable: { type: 'string', enum: ['gold', 'potion', 'weapon', 'armor', 'artifact', 'key'] },
        grantsKeyId: { type: 'string' },
        keyId: { type: 'string' },
        modelId: { type: 'number' },
        textureArchive: { type: 'number' },
        textureRecord: { type: 'number' },
        message: { type: 'string' },
      },
    },
  },
  {
    name: 'batch_transact',
    description: 'Execute multiple mutation tools atomically as one revision and undo step, rolling back cleanly if any operation fails.',
    inputSchema: {
      type: 'object',
      required: ['operations'],
      properties: {
        label: { type: 'string' },
        operations: {
          type: 'array',
          items: {
            type: 'object',
            required: ['tool'],
            properties: {
              tool: { type: 'string' },
              args: { type: 'object' },
            },
          },
        },
      },
    },
  },
  {
    name: 'simulate_playthrough',
    description: 'Run deterministic headless simulation playthrough to verify spawns, keys, doors, encounters, triggers, scripts, item deliveries, and beats.',
    inputSchema: {
      type: 'object',
      properties: {
        steps: { type: 'array', items: { type: 'object' } },
        initialInventory: {
          type: 'array',
          items: { type: 'object' },
          description: 'Starting items: { uid?, itemId?, itemGroup?, templateId?, material?, name?, conditionPct?, enchanted?, isQuestItem?, count? }.',
        },
      },
    },
  },
  {
    name: 'set_document_metadata',
    description: 'Update document title, description, or author metadata.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
        author: { type: 'string' },
      },
    },
  },
  {
    name: 'new_document',
    description: 'Reset the active workspace to a blank zero-node dungeon canvas.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        author: { type: 'string' },
        description: { type: 'string' },
        assetMode: { type: 'string', enum: ['arena2', 'fallback'] },
        authoringMode: { type: 'string', enum: ['dungeonOnly', 'dungeonAndScenario'] },
      },
    },
  },
  {
    name: 'add_arch_model',
    description: 'Place an individual ARCH3D.BSA 3D architectural model or prop on the dungeon canvas.',
    inputSchema: {
      type: 'object',
      required: ['modelId', 't'],
      properties: {
        modelId: { type: 'number' },
        name: { type: 'string' },
        description: { type: 'string' },
        t: { type: 'array', items: { type: 'number' } },
        rDeg: { type: 'array', items: { type: 'number' } },
        s: { type: 'array', items: { type: 'number' } },
        parentId: { type: 'string' },
      },
    },
  },
  {
    name: 'add_spawn',
    description: 'Place a player spawn marker (199.10) at exact world coordinates.',
    inputSchema: {
      type: 'object',
      required: ['t'],
      properties: {
        name: { type: 'string' },
        t: { type: 'array', items: { type: 'number' } },
        parentId: { type: 'string' },
      },
    },
  },
  {
    name: 'add_exit',
    description: 'Place a dungeon exit marker (199.8) at exact world coordinates.',
    inputSchema: {
      type: 'object',
      required: ['t'],
      properties: {
        name: { type: 'string' },
        t: { type: 'array', items: { type: 'number' } },
        parentId: { type: 'string' },
      },
    },
  },
  {
    name: 'add_light',
    description: 'Place an amber or custom-colored point light at exact world coordinates.',
    inputSchema: {
      type: 'object',
      required: ['t'],
      properties: {
        name: { type: 'string' },
        t: { type: 'array', items: { type: 'number' } },
        radius: { type: 'number', description: 'Light radius in meters, clamped to [1, 36] (default 9; typical 8.0 to 10.5).' },
        color: { type: 'string', description: 'Hex color string such as #ffa84c.' },
        parentId: { type: 'string' },
      },
    },
  },
  {
    name: 'list_open_sockets',
    description: 'List all unpaired open doorway sockets across modular ARCH3D.BSA pieces.',
    inputSchema: {
      type: 'object',
      properties: {
        kit: { type: 'string', enum: ['crypt', 'halls', 'cavern', 'exterior', 'all'] },
      },
    },
  },
  {
    name: 'snap_arch_piece',
    description: 'Snap a modular ARCH3D.BSA piece seamlessly onto an open doorway socket (or blank starter grid) with collision checking.',
    inputSchema: {
      type: 'object',
      required: ['modelId'],
      properties: {
        modelId: { type: 'number' },
        targetSocketId: { type: 'string' },
        attachSocketIndex: { type: 'number' },
        name: { type: 'string' },
        autoLight: { type: 'boolean' },
        allowOverlap: { type: 'boolean' },
        parentId: { type: 'string' },
      },
    },
  },
  {
    name: 'seal_open_ends',
    description: 'Cap remaining unpaired open doorway sockets with dead-end alcove pieces matching each socket kit.',
    inputSchema: {
      type: 'object',
      properties: {
        allowOverlap: { type: 'boolean' },
        parentId: { type: 'string' },
      },
    },
  },
];
