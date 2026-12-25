import type { FlowGraphEdge, FlowGraphNode } from '@astrolabe/simulation';

/** Flow card geometry shared by the modal renderer and the edge router. */
export const NODE_W = 196;
export const NODE_H = 54;
/** Direction 1 corner radius for flow cards and edge label pills. */
export const CARD_RADIUS = 2;
export const LABEL_PILL_H = 16;
export const TITLE_MAX_CHARS = 26;
export const DETAIL_MAX_CHARS = 30;
export const EDGE_LABEL_MAX_CHARS = 22;

const OBSTACLE_PAD_X = 4;
const OBSTACLE_PAD_Y = 6;
const CORRIDOR_CLEARANCE = 10;
const MIN_GAP_FOR_CORRIDOR = 22;
const MIN_GAP_FOR_SPLIT = 30;
const CORRIDOR_SPLIT_OFFSET = 6;
const FALLBACK_OFFSET = 20;
const FALLBACK_STEP = 14;
const UNDER_CHANNEL_BASE = 20;
const LANE_STEP = 16;
const LABEL_NODE_PAD = 3;
const LABEL_LABEL_PAD = 2;
const LABEL_PATH_SAMPLES = 16;

export interface NodeRect {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LabelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RoutedEdge {
  d: string;
  lx: number;
  ly: number;
  routeKind: 'direct' | 'skip-above' | 'skip-below' | 'backward' | 'self' | 'dangling';
  points: Array<[number, number]>;
}

interface UsedCorridor {
  minX: number;
  maxX: number;
  y: number;
}

export interface RoutingLanes {
  backward: number;
  usedCorridors: UsedCorridor[];
}

export function createRoutingLanes(): RoutingLanes {
  return { backward: 0, usedCorridors: [] };
}

export function r1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}...`;
}

export function computeLayoutPositions(nodes: readonly FlowGraphNode[]): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  const used = new Set<string>();
  let needsFallback = false;
  for (const n of nodes) {
    if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) {
      needsFallback = true;
      break;
    }
    const key = `${Math.round(n.x)}:${Math.round(n.y)}`;
    if (used.has(key)) {
      needsFallback = true;
      break;
    }
    used.add(key);
  }
  if (!needsFallback) {
    for (const n of nodes) positions.set(n.id, { x: n.x, y: n.y });
    return positions;
  }
  const byLayer = new Map<number, FlowGraphNode[]>();
  for (const n of nodes) {
    const arr = byLayer.get(n.layer) ?? [];
    arr.push(n);
    byLayer.set(n.layer, arr);
  }
  const sortedLayers = [...byLayer.keys()].sort((a, b) => a - b);
  sortedLayers.forEach((layer, col) => {
    const colNodes = byLayer.get(layer) ?? [];
    colNodes.forEach((n, row) => {
      positions.set(n.id, { x: col * (NODE_W + 84), y: row * (NODE_H + 34) });
    });
  });
  return positions;
}

function cubicPoint(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

function curveHitsObstacle(
  x1: number,
  y1: number,
  c1x: number,
  c1y: number,
  c2x: number,
  c2y: number,
  x2: number,
  y2: number,
  obstacles: readonly NodeRect[],
): boolean {
  const steps = 24;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const bx = cubicPoint(x1, c1x, c2x, x2, t);
    const by = cubicPoint(y1, c1y, c2y, y2, t);
    for (const m of obstacles) {
      if (
        bx > m.x - OBSTACLE_PAD_X
        && bx < m.x + m.w + OBSTACLE_PAD_X
        && by > m.y - OBSTACLE_PAD_Y
        && by < m.y + m.h + OBSTACLE_PAD_Y
      ) {
        return true;
      }
    }
  }
  return false;
}

function mergeIntervals(rects: readonly NodeRect[]): Array<[number, number]> {
  if (rects.length === 0) return [];
  const sorted = rects.map((r): [number, number] => [r.y, r.y + r.h]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [sorted[0]!];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i]!;
    const last = merged[merged.length - 1]!;
    if (cur[0] <= last[1]) last[1] = Math.max(last[1], cur[1]);
    else merged.push([cur[0], cur[1]]);
  }
  return merged;
}

function isCorridorClear(
  candY: number,
  spanMinX: number,
  spanMaxX: number,
  blocking: readonly NodeRect[],
  used: readonly UsedCorridor[],
): boolean {
  if (blocking.some((m) => candY > m.y - CORRIDOR_CLEARANCE && candY < m.y + m.h + CORRIDOR_CLEARANCE)) return false;
  return !used.some((u) => u.minX < spanMaxX && u.maxX > spanMinX && Math.abs(u.y - candY) < CORRIDOR_CLEARANCE);
}

function findClearCorridorY(
  spanMinX: number,
  spanMaxX: number,
  y1: number,
  y2: number,
  allRects: readonly NodeRect[],
  excludeIds: ReadonlySet<string>,
  usedCorridors: UsedCorridor[],
): number {
  const spanAll = allRects.filter((m) => m.x < spanMaxX && m.x + m.w > spanMinX);
  const spanObstacles = spanAll.filter((m) => !excludeIds.has(m.id));
  const candidates: Array<{ y: number; priority: number }> = [];
  for (const intervals of [mergeIntervals(spanObstacles), mergeIntervals(allRects)]) {
    for (let i = 0; i + 1 < intervals.length; i++) {
      const gap = intervals[i + 1]![0] - intervals[i]![1];
      if (gap < MIN_GAP_FOR_CORRIDOR) continue;
      const mid = (intervals[i]![1] + intervals[i + 1]![0]) / 2;
      if (gap >= 42) candidates.push({ y: mid, priority: 0 }, { y: mid - 12, priority: 0 }, { y: mid + 12, priority: 0 });
      // Sub-lanes keep two edges in a 30-41px gap separated by >= 10px.
      else if (gap >= MIN_GAP_FOR_SPLIT) candidates.push({ y: mid - CORRIDOR_SPLIT_OFFSET, priority: 0 }, { y: mid + CORRIDOR_SPLIT_OFFSET, priority: 0 });
      else candidates.push({ y: mid, priority: 0 });
    }
  }

  const globalMinTop = allRects.length > 0 ? Math.min(...allRects.map((m) => m.y)) : Math.min(y1, y2) - NODE_H / 2;
  const topSource = spanAll.length > 0 ? spanAll : allRects;
  const spanMinTop = topSource.length > 0 ? Math.min(...topSource.map((m) => m.y)) : globalMinTop;
  const spanMaxBottom = topSource.length > 0 ? Math.max(...topSource.map((m) => m.y + m.h)) : Math.max(y1, y2) + NODE_H / 2;
  if (Math.max(y1, y2) <= globalMinTop + NODE_H) {
    for (let lane = 0; lane < 6; lane++) {
      const aboveY = spanMinTop - FALLBACK_OFFSET - lane * FALLBACK_STEP;
      if (isCorridorClear(aboveY, spanMinX, spanMaxX, spanAll, usedCorridors)) {
        candidates.push({ y: aboveY, priority: lane === 0 ? -24 : 2 });
        break;
      }
    }
  }

  let bestY: number | null = null;
  let bestScore = Infinity;
  for (const blocking of [spanAll, spanObstacles]) {
    for (const cand of candidates) {
      if (!isCorridorClear(cand.y, spanMinX, spanMaxX, blocking, usedCorridors)) continue;
      const score = Math.abs(y1 - cand.y) + Math.abs(y2 - cand.y) + cand.priority + Math.abs(y1 - cand.y) * 0.01;
      if (score < bestScore) {
        bestScore = score;
        bestY = cand.y;
      }
    }
    if (bestY !== null) break;
  }

  if (bestY === null) {
    for (let lane = 0; lane < 12; lane++) {
      const options = [spanMinTop - FALLBACK_OFFSET - lane * FALLBACK_STEP, spanMaxBottom + UNDER_CHANNEL_BASE + lane * LANE_STEP]
        .filter((cy) => isCorridorClear(cy, spanMinX, spanMaxX, spanAll, usedCorridors));
      if (options.length > 0) {
        options.sort((a, b) => (Math.abs(y1 - a) + Math.abs(y2 - a)) - (Math.abs(y1 - b) + Math.abs(y2 - b)));
        bestY = options[0]!;
        break;
      }
    }
  }

  const chosenY = bestY ?? (spanMaxBottom + UNDER_CHANNEL_BASE);
  usedCorridors.push({ minX: spanMinX, maxX: spanMaxX, y: chosenY });
  return chosenY;
}

function pickClearLabelX(minX: number, maxX: number, y: number, allRects: readonly NodeRect[]): number {
  const lo = Math.min(minX, maxX);
  const hi = Math.max(minX, maxX);
  const blocked = allRects
    .filter((m) => y > m.y - CORRIDOR_CLEARANCE && y < m.y + m.h + CORRIDOR_CLEARANCE && m.x < hi && m.x + m.w > lo)
    .map((m): [number, number] => [Math.max(lo, m.x - 4), Math.min(hi, m.x + m.w + 4)])
    .sort((a, b) => a[0] - b[0]);
  if (blocked.length === 0) return (lo + hi) / 2;
  let cursor = lo;
  let bestStart = lo;
  let bestLen = -1;
  for (const [bStart, bEnd] of blocked) {
    if (bStart - cursor > bestLen) { bestLen = bStart - cursor; bestStart = cursor; }
    cursor = Math.max(cursor, bEnd);
  }
  if (hi - cursor > bestLen) { bestLen = hi - cursor; bestStart = cursor; }
  return bestLen > 0 ? bestStart + bestLen / 2 : (lo + hi) / 2;
}

export function routeEdgePath(
  edge: FlowGraphEdge,
  srcPos: { x: number; y: number },
  tgtPos: { x: number; y: number } | undefined,
  allRects: readonly NodeRect[],
  lanes: RoutingLanes,
): RoutedEdge {
  const x1 = srcPos.x + NODE_W;
  const y1 = srcPos.y + NODE_H / 2;

  if (!tgtPos) {
    const x2 = x1 + 60;
    return {
      d: `M ${r1(x1)} ${r1(y1)} C ${r1(x1 + 24)} ${r1(y1)}, ${r1(x2 - 24)} ${r1(y1)}, ${r1(x2)} ${r1(y1)}`,
      lx: (x1 + x2) / 2,
      ly: y1 - 14,
      routeKind: 'dangling',
      points: [[x1, y1], [x1 + 24, y1], [x2 - 24, y1], [x2, y1]],
    };
  }

  const x2 = tgtPos.x;
  const y2 = tgtPos.y + NODE_H / 2;

  if (edge.sourceId === edge.targetId) {
    const peakY = srcPos.y - 26;
    // Choose symmetric control Y so the cubic Bezier reaches peakY at t = 0.5.
    const cpY = (4 * peakY - y1) / 3;
    return {
      d: `M ${r1(x1)} ${r1(y1)} C ${r1(x1 + 32)} ${r1(cpY)}, ${r1(x2 - 32)} ${r1(cpY)}, ${r1(x2)} ${r1(y1)}`,
      lx: srcPos.x + NODE_W / 2,
      ly: peakY,
      routeKind: 'self',
      points: [[x1, y1], [x1 + 32, cpY], [x2 - 32, cpY], [x2, y1], [srcPos.x + NODE_W / 2, peakY]],
    };
  }

  const excludeIds = new Set<string>([edge.sourceId, edge.targetId]);

  if (tgtPos.x <= srcPos.x + 1) {
    const laneIdx = lanes.backward++;
    const stub = 18 + Math.min(laneIdx * 6, 18);
    const rightX = x1 + stub;
    const leftX = x2 - stub;
    const spanMinX = Math.min(leftX, srcPos.x, tgtPos.x);
    const spanMaxX = Math.max(rightX, srcPos.x + NODE_W, tgtPos.x + NODE_W);
    const corridorY = findClearCorridorY(
      spanMinX,
      spanMaxX,
      y1,
      y2,
      allRects,
      excludeIds,
      lanes.usedCorridors,
    );
    const dirR = corridorY >= y1 ? 1 : -1;
    const dirL = y2 >= corridorY ? 1 : -1;
    const rR = Math.min(12, Math.abs(corridorY - y1) * 0.45, stub);
    const rL = Math.min(12, Math.abs(y2 - corridorY) * 0.45, stub);
    const d = [
      `M ${r1(x1)} ${r1(y1)}`,
      `C ${r1(x1 + stub * 0.55)} ${r1(y1)}, ${r1(rightX)} ${r1(y1 + dirR * rR * 0.45)}, ${r1(rightX)} ${r1(y1 + dirR * rR)}`,
      `L ${r1(rightX)} ${r1(corridorY - dirR * rR)}`,
      `C ${r1(rightX)} ${r1(corridorY)}, ${r1(rightX - rR * 0.45)} ${r1(corridorY)}, ${r1(rightX - rR)} ${r1(corridorY)}`,
      `L ${r1(leftX + rL)} ${r1(corridorY)}`,
      `C ${r1(leftX)} ${r1(corridorY)}, ${r1(leftX)} ${r1(corridorY + dirL * rL * 0.45)}, ${r1(leftX)} ${r1(corridorY + dirL * rL)}`,
      `L ${r1(leftX)} ${r1(y2 - dirL * rL)}`,
      `C ${r1(leftX)} ${r1(y2)}, ${r1(x2 - stub * 0.55)} ${r1(y2)}, ${r1(x2)} ${r1(y2)}`,
    ].join(' ');
    return {
      d,
      lx: pickClearLabelX(leftX, rightX, corridorY, allRects),
      ly: corridorY,
      routeKind: 'backward',
      points: [[x1, y1], [rightX, y1], [rightX, corridorY], [leftX, corridorY], [leftX, y2], [x2, y2]],
    };
  }

  const dx = Math.max(48, Math.abs(x2 - x1) * 0.48);
  const c1x = x1 + dx;
  const c2x = x2 - dx;
  const obstacles = allRects.filter(
    (m) => m.id !== edge.sourceId && m.id !== edge.targetId && m.x < x2 - 2 && m.x + m.w > x1 + 2,
  );

  if (obstacles.length === 0 || !curveHitsObstacle(x1, y1, c1x, y1, c2x, y2, x2, y2, obstacles)) {
    return {
      d: `M ${r1(x1)} ${r1(y1)} C ${r1(c1x)} ${r1(y1)}, ${r1(c2x)} ${r1(y2)}, ${r1(x2)} ${r1(y2)}`,
      lx: (x1 + x2) / 2,
      ly: (y1 + y2) / 2,
      routeKind: 'direct',
      points: [[x1, y1], [c1x, y1], [c2x, y2], [x2, y2]],
    };
  }

  const railY = findClearCorridorY(x1, x2, y1, y2, allRects, excludeIds, lanes.usedCorridors);
  const isAbove = railY <= (y1 + y2) / 2;

  const firstObsLeft = Math.min(...obstacles.map((m) => m.x));
  const lastObsRight = Math.max(...obstacles.map((m) => m.x + m.w));
  const railStartX = x1 + Math.max(18, Math.min(54, firstObsLeft - x1 - 10));
  const railEndX = x2 - Math.max(18, Math.min(54, x2 - lastObsRight - 10));

  if (railStartX < railEndX) {
    const k1 = Math.max(14, (railStartX - x1) * 0.52);
    const k2 = Math.max(14, (x2 - railEndX) * 0.52);
    const d = [
      `M ${r1(x1)} ${r1(y1)}`,
      `C ${r1(x1 + k1)} ${r1(y1)}, ${r1(railStartX - k1)} ${r1(railY)}, ${r1(railStartX)} ${r1(railY)}`,
      `L ${r1(railEndX)} ${r1(railY)}`,
      `C ${r1(railEndX + k2)} ${r1(railY)}, ${r1(x2 - k2)} ${r1(y2)}, ${r1(x2)} ${r1(y2)}`,
    ].join(' ');
    return {
      d,
      lx: pickClearLabelX(railStartX, railEndX, railY, allRects),
      ly: railY,
      routeKind: isAbove ? 'skip-above' : 'skip-below',
      points: [
        [x1, y1],
        [x1 + k1, y1],
        [railStartX - k1, railY],
        [railStartX, railY],
        [railEndX, railY],
        [railEndX + k2, railY],
        [x2 - k2, y2],
        [x2, y2],
      ],
    };
  }

  const midY = (y1 + y2) / 2;
  const cpY = (4 * railY - midY) / 3;
  const archDx = Math.max(48, Math.abs(x2 - x1) * 0.42);
  return {
    d: `M ${r1(x1)} ${r1(y1)} C ${r1(x1 + archDx)} ${r1(cpY)}, ${r1(x2 - archDx)} ${r1(cpY)}, ${r1(x2)} ${r1(y2)}`,
    lx: pickClearLabelX(x1, x2, railY, allRects),
    ly: railY,
    routeKind: isAbove ? 'skip-above' : 'skip-below',
    points: [[x1, y1], [x1 + archDx, cpY], [x2 - archDx, cpY], [x2, y2], [(x1 + x2) / 2, railY]],
  };
}

function linePoint(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Samples points along an SVG path built from absolute M, L, and C commands. */
export function samplePath(d: string, stepsPerSegment = LABEL_PATH_SAMPLES): Array<[number, number]> {
  const tokens = d.match(/[MLC]|-?\d+(?:\.\d+)?/g) ?? [];
  const out: Array<[number, number]> = [];
  let cx = 0;
  let cy = 0;
  let i = 0;
  const num = (): number => Number(tokens[i++]);
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === 'M') {
      cx = num();
      cy = num();
      out.push([cx, cy]);
    } else if (cmd === 'L') {
      const x = num();
      const y = num();
      for (let s = 1; s <= stepsPerSegment; s++) out.push([linePoint(cx, x, s / stepsPerSegment), linePoint(cy, y, s / stepsPerSegment)]);
      cx = x;
      cy = y;
    } else if (cmd === 'C') {
      const c1x = num();
      const c1y = num();
      const c2x = num();
      const c2y = num();
      const x = num();
      const y = num();
      for (let s = 1; s <= stepsPerSegment; s++) {
        const t = s / stepsPerSegment;
        out.push([cubicPoint(cx, c1x, c2x, x, t), cubicPoint(cy, c1y, c2y, y, t)]);
      }
      cx = x;
      cy = y;
    } else {
      break;
    }
  }
  return out;
}

export function boxesOverlap(a: LabelBox, b: LabelBox, pad = 0): boolean {
  return a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;
}

/** Pill width for an edge label of the given display text. */
export function labelPillWidth(displayLabel: string): number {
  return Math.max(32, Math.round(displayLabel.length * 6.1 + 12));
}

/**
 * Picks a label center for a routed edge so its pill clears every flow card and every label already
 * placed. Tries the router's preferred point first, then points along the path nearest to it, then
 * vertical offsets around the preferred point. Records the chosen box in `placed`.
 */
export function placeEdgeLabel(
  routed: RoutedEdge,
  pillW: number,
  nodeRects: readonly NodeRect[],
  placed: LabelBox[],
  pillH = LABEL_PILL_H,
): { x: number; y: number } {
  const boxAt = (x: number, y: number): LabelBox => ({ x: x - pillW / 2, y: y - pillH / 2, w: pillW, h: pillH });
  const isClear = (box: LabelBox): boolean =>
    !nodeRects.some((r) => boxesOverlap(box, r, LABEL_NODE_PAD)) && !placed.some((p) => boxesOverlap(box, p, LABEL_LABEL_PAD));
  const dist = ([x, y]: [number, number]) => Math.hypot(x - routed.lx, y - routed.ly);
  const candidates: Array<[number, number]> = [[routed.lx, routed.ly]];
  candidates.push(...samplePath(routed.d).sort((a, b) => dist(a) - dist(b)));
  for (let k = 1; k <= 6; k++) {
    const dy = k * (pillH + 4);
    candidates.push([routed.lx, routed.ly - dy], [routed.lx, routed.ly + dy]);
  }
  for (const [x, y] of candidates) {
    const box = boxAt(x, y);
    if (isClear(box)) {
      placed.push(box);
      return { x, y };
    }
  }
  placed.push(boxAt(routed.lx, routed.ly));
  return { x: routed.lx, y: routed.ly };
}
