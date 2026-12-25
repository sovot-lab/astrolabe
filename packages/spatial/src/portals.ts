import {
  CLASSIC_BLOCK_METRES,
  EDGE_DIR,
  EDGE_OPPOSITE,
  listDescendants,
  type AstrolabeDocument,
  type DocNode,
  type DoorSocketComponent,
  type EdgeAxis,
  type GridPlacementComponent,
  type Vec3,
} from '@astrolabe/core';
import type {
  ClassicStitchCandidate,
  DoorwayPortal,
  SpatialConnectivityReport,
  SpatialSocketPair,
} from './types.ts';
import type { SpatialWorld } from './world.ts';

export function oppositeEdge(edge: EdgeAxis): EdgeAxis {
  return EDGE_OPPOSITE[edge];
}

/** Grid step for a grid-local edge label; see EDGE_DIR in @astrolabe/core for the N = -Z convention. */
export function edgeOffset(edge: EdgeAxis): { dx: number; dz: number } {
  const dir = EDGE_DIR[edge];
  return { dx: dir[0], dz: dir[2] };
}

function classifySlot(posAlongEdge: number, edgeOrigin: number, span: number): 0 | 1 {
  return posAlongEdge - edgeOrigin >= span * 0.5 ? 1 : 0;
}

/** How far apart two facing sockets may be when either has no grid cell: the largest modular piece. */
const SOCKET_REACH_M = 32;

export interface DoorwayEnd {
  edge: EdgeAxis;
  slot: 0 | 1;
  pos: Readonly<Vec3>;
  cell?: { x: number; z: number };
}

export function gridCellOfNode(node: DocNode | undefined): GridPlacementComponent | undefined {
  return node?.components.find((c) => c.kind === 'gridCell') as GridPlacementComponent | undefined;
}

/** True when two doorways can lead into each other: facing edges, the same slot, and neighboring rooms. */
export function doorwaysAdjacent(a: DoorwayEnd, b: DoorwayEnd): boolean {
  if (oppositeEdge(a.edge) !== b.edge || a.slot !== b.slot) return false;
  const { dx, dz } = edgeOffset(a.edge);
  if (a.cell && b.cell) return b.cell.x - a.cell.x === dx && b.cell.z - a.cell.z === dz;
  const gapX = b.pos[0] - a.pos[0];
  const gapZ = b.pos[2] - a.pos[2];
  return Math.hypot(gapX, gapZ) <= SOCKET_REACH_M && gapX * dx + gapZ * dz >= -6;
}

/** Every pair of doorways from different rooms that face each other; aligned when their floors are within 4 m. */
export function pairDoorways(ends: ReadonlyArray<DoorwayEnd & { roomNodeId: string }>) {
  const pairs: Array<{ i: number; j: number; distanceM: number; deltaY: number; aligned: boolean }> = [];
  for (let i = 0; i < ends.length; i++) {
    const a = ends[i]!;
    for (let j = i + 1; j < ends.length; j++) {
      const b = ends[j]!;
      if (a.roomNodeId === b.roomNodeId || !doorwaysAdjacent(a, b)) continue;
      const distanceM = Number(Math.hypot(a.pos[0] - b.pos[0], a.pos[2] - b.pos[2]).toFixed(2));
      const deltaY = Number(Math.abs(a.pos[1] - b.pos[1]).toFixed(2));
      pairs.push({ i, j, distanceM, deltaY, aligned: deltaY <= 4.0 });
    }
  }
  return pairs;
}

export function extractBlockPortals(
  doc: AstrolabeDocument,
  roomNodeId: string,
  spatial?: SpatialWorld,
): DoorwayPortal[] {
  const room = doc.nodes[roomNodeId];
  if (!room) return [];

  const gridComp = room.components.find((c) => c.kind === 'gridCell') as GridPlacementComponent | undefined;
  const blockName = gridComp?.blockName ?? room.name;
  const isBorderBlock = blockName.toUpperCase().startsWith('B');
  const descendants = listDescendants(doc, roomNodeId);
  const portals: DoorwayPortal[] = [];
  const seenKeys = new Set<string>();

  const addPortal = (p: DoorwayPortal): void => {
    const key = `${p.edge}:${p.slot}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    portals.push(p);
  };

  for (const n of descendants) {
    for (const c of n.components) {
      if (c.kind !== 'doorSocket') continue;
      const ds = c as DoorSocketComponent;
      addPortal({
        edge: ds.edge,
        slot: ds.slot,
        blockName,
        roomNodeId,
        worldPos: [...n.t],
        floorY: n.t[1],
        widthM: 3.2,
        heightM: 3.2,
        source: 'doorSocket',
      });
    }
  }

  if (portals.length > 0 || !gridComp || isBorderBlock) {
    return portals;
  }

  // Infer open RDB doorways from boundary children within 5m of each block edge.
  const x0 = gridComp.x * CLASSIC_BLOCK_METRES;
  const z0 = gridComp.z * CLASSIC_BLOCK_METRES;
  const x1 = x0 + CLASSIC_BLOCK_METRES;
  const z1 = z0 + CLASSIC_BLOCK_METRES;
  const margin = 5.0;

  for (const child of descendants) {
    if (child.id === roomNodeId || child.visible === false) continue;
    const isDoorOrGuide =
      child.kind === 'exit' ||
      child.kind === 'spawn' ||
      /door|arch|passage|corridor|hall/i.test(child.name) ||
      child.components.some((c) => c.kind === 'actionLink' || (c.kind === 'archRef' && /door|arch/i.test(c.description ?? '')));
    if (!isDoorOrGuide) continue;

    const px = child.t[0];
    const py = child.t[1];
    const pz = child.t[2];
    if (Math.abs(px - x0) <= margin) {
      const slot = classifySlot(pz, z0, CLASSIC_BLOCK_METRES);
      const floorY = spatial?.floorsAt(px, pz, { maxY: py + 1.5 })[0]?.y ?? py;
      addPortal({ edge: 'W', slot, blockName, roomNodeId, worldPos: [x0, floorY, pz], floorY, widthM: 3.2, heightM: 3.2, source: 'rdbEdge' });
    }
    if (Math.abs(px - x1) <= margin) {
      const slot = classifySlot(pz, z0, CLASSIC_BLOCK_METRES);
      const floorY = spatial?.floorsAt(px, pz, { maxY: py + 1.5 })[0]?.y ?? py;
      addPortal({ edge: 'E', slot, blockName, roomNodeId, worldPos: [x1, floorY, pz], floorY, widthM: 3.2, heightM: 3.2, source: 'rdbEdge' });
    }
    if (Math.abs(pz - z0) <= margin) {
      const slot = classifySlot(px, x0, CLASSIC_BLOCK_METRES);
      const floorY = spatial?.floorsAt(px, pz, { maxY: py + 1.5 })[0]?.y ?? py;
      addPortal({ edge: 'N', slot, blockName, roomNodeId, worldPos: [px, floorY, z0], floorY, widthM: 3.2, heightM: 3.2, source: 'rdbEdge' });
    }
    if (Math.abs(pz - z1) <= margin) {
      const slot = classifySlot(px, x0, CLASSIC_BLOCK_METRES);
      const floorY = spatial?.floorsAt(px, pz, { maxY: py + 1.5 })[0]?.y ?? py;
      addPortal({ edge: 'S', slot, blockName, roomNodeId, worldPos: [px, floorY, z1], floorY, widthM: 3.2, heightM: 3.2, source: 'rdbEdge' });
    }
  }

  // Fallback corridor probes if spatial mesh data exists without named doorway props.
  if (portals.length === 0 && spatial) {
    const probes: Array<{ edge: EdgeAxis; slot: 0 | 1; x: number; z: number }> = [
      { edge: 'N', slot: 0, x: x0 + 12.8, z: z0 + 2.5 },
      { edge: 'N', slot: 1, x: x0 + 38.4, z: z0 + 2.5 },
      { edge: 'S', slot: 0, x: x0 + 12.8, z: z1 - 2.5 },
      { edge: 'S', slot: 1, x: x0 + 38.4, z: z1 - 2.5 },
      { edge: 'W', slot: 0, x: x0 + 2.5, z: z0 + 12.8 },
      { edge: 'W', slot: 1, x: x0 + 2.5, z: z0 + 38.4 },
      { edge: 'E', slot: 0, x: x1 - 2.5, z: z0 + 12.8 },
      { edge: 'E', slot: 1, x: x1 - 2.5, z: z0 + 38.4 },
    ];
    for (const p of probes) {
      const floors = spatial.floorsAt(p.x, p.z, { includeShell: true });
      const open = floors.find((f) => !spatial.testClearance(p.x, f.y, p.z).blocked);
      if (open) {
        addPortal({
          edge: p.edge,
          slot: p.slot,
          blockName,
          roomNodeId,
          worldPos: [p.x, open.y, p.z],
          floorY: open.y,
          widthM: 3.2,
          heightM: 3.2,
          source: 'rdbEdge',
        });
      }
    }
  }

  return portals;
}

export function findBlockStitchCandidates(
  doc: AstrolabeDocument,
  anchorRoomId: string,
  edge: EdgeAxis,
  availableBlocks: readonly string[],
  inspectBlockPortals?: (blockName: string) => DoorwayPortal[],
): ClassicStitchCandidate[] {
  const anchor = doc.nodes[anchorRoomId];
  if (!anchor) return [];

  const anchorGrid = anchor.components.find((c) => c.kind === 'gridCell') as GridPlacementComponent | undefined;
  const baseX = anchorGrid ? anchorGrid.x : Math.floor(anchor.t[0] / CLASSIC_BLOCK_METRES);
  const baseZ = anchorGrid ? anchorGrid.z : Math.floor(anchor.t[2] / CLASSIC_BLOCK_METRES);
  const { dx, dz } = edgeOffset(edge);
  const targetX = baseX + dx;
  const targetZ = baseZ + dz;

  const occupied = new Set<string>();
  for (const id of doc.rootOrder) {
    const n = doc.nodes[id];
    const gc = n?.components.find((c) => c.kind === 'gridCell') as GridPlacementComponent | undefined;
    if (gc) occupied.add(`${gc.x},${gc.z}`);
  }
  if (occupied.has(`${targetX},${targetZ}`)) {
    return [];
  }

  const anchorPortals = extractBlockPortals(doc, anchorRoomId);
  const matchingAnchor = anchorPortals.filter((p) => p.edge === edge);
  const neededOpposite = oppositeEdge(edge);

  const candidates: ClassicStitchCandidate[] = [];
  for (const blockName of availableBlocks) {
    const upper = blockName.toUpperCase();
    const roleChar = upper.charAt(0);
    const isInterior = roleChar === 'N' || roleChar === 'W' || roleChar === 'M' || roleChar === 'S';
    const isBorder = roleChar === 'B';
    if (!isInterior && !isBorder) continue;

    let score = isInterior ? 60 : 20;
    let bestSlot: 0 | 1 = matchingAnchor[0]?.slot ?? 0;
    let deltaY = 0;

    if (inspectBlockPortals && isInterior) {
      const blockPortals = inspectBlockPortals(blockName);
      const compat = blockPortals.filter((p) => p.edge === neededOpposite);
      if (compat.length > 0) {
        score += 30;
        const matchedSlot = matchingAnchor.find((ap) => compat.some((cp) => cp.slot === ap.slot));
        if (matchedSlot) {
          score += 20;
          bestSlot = matchedSlot.slot;
          const cp = compat.find((c) => c.slot === matchedSlot.slot)!;
          deltaY = Number((cp.floorY - matchedSlot.floorY).toFixed(2));
          score -= Math.min(20, Math.abs(deltaY) * 2);
        }
      } else if (matchingAnchor.length > 0) {
        continue;
      }
    }

    candidates.push({
      blockName,
      gridX: targetX,
      gridZ: targetZ,
      sharedEdge: edge,
      oppositeEdge: neededOpposite,
      slot: bestSlot,
      deltaY,
      score,
    });
  }

  candidates.sort((a, b) => b.score - a.score || a.blockName.localeCompare(b.blockName));
  return candidates;
}

export function validateSpatialConnectivity(
  doc: AstrolabeDocument,
  spatial?: SpatialWorld,
): SpatialConnectivityReport {
  const portals: DoorwayPortal[] = [];
  for (const rootId of doc.rootOrder) {
    const root = doc.nodes[rootId];
    if (!root) continue;
    if (root.kind === 'block' || root.kind === 'room' || root.components.some((c) => c.kind === 'gridCell' || c.kind === 'doorSocket')) {
      portals.push(...extractBlockPortals(doc, rootId, spatial));
    }
  }

  const pairs: SpatialSocketPair[] = [];
  const pairedIdx = new Set<number>();
  const ends = portals.map((d) => ({ ...d, pos: [d.worldPos[0], d.floorY, d.worldPos[2]] as Vec3, cell: gridCellOfNode(doc.nodes[d.roomNodeId]) }));
  for (const { i, j, distanceM, deltaY, aligned } of pairDoorways(ends)) {
    const a = portals[i]!;
    const b = portals[j]!;
    pairs.push({ aRoomId: a.roomNodeId, bRoomId: b.roomNodeId, edgeA: a.edge, edgeB: b.edge, slot: a.slot, distanceM, deltaY, aligned });
    if (aligned) {
      pairedIdx.add(i);
      pairedIdx.add(j);
    }
  }

  const openPortals = portals.filter((_, idx) => !pairedIdx.has(idx));
  const warnings: string[] = [];
  for (const p of pairs) {
    if (!p.aligned) {
      warnings.push(`Doorway pair ${p.aRoomId} (${p.edgeA}) <-> ${p.bRoomId} (${p.edgeB}) is misaligned (dist ${p.distanceM}m, dY ${p.deltaY}m).`);
    }
  }
  return { portals, pairs, openPortals, warnings };
}
