/** Release version reported to MCP clients; tests keep it equal to every package.json version. */
export const ASTROLABE_VERSION = '0.1.0';

/** Tools answered by the connected studio; a staged batch cannot run or roll them back. */
export const LIVE_ONLY_TOOLS: ReadonlySet<string> = new Set(['capture_view', 'set_camera', 'set_view_mode', 'select_nodes', 'project_anchors']);

/** Tools that never change the document, so they skip the expectedRevision optimistic lock. */
export const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  'doc_summary',
  'list_nodes',
  'get_door_sockets',
  'check_playability',
  'target_lint',
  'compile_target',
  'pack_archive',
  'query_floors',
  'test_clearance',
  'list_doorway_portals',
  'list_open_sockets',
  'simulate_playthrough',
  'list_stages',
  'list_classic_rmb_blocks',
  'capture_view',
  'set_camera',
  'set_view_mode',
  'select_nodes',
  'project_anchors',
  'list_sounds',
  'preview_dfu_qrc',
  'validate_dfu_qrc',
  'list_terrain_splats',
  'inspect_flow_graph',
  'list_kits',
  'save_kit',
]);
