import type { Arch3dMesh, DocNode } from '@astrolabe/core';
import type { SpatialMeshInstance } from '@astrolabe/spatial';
import { appendTris, type TriAccumulator } from './modelBatch.ts';
import type { BillboardGroupData, BillboardItemData, DynamicPartData, StaticChunkData } from './chunkBatcher.ts';

export type SpriteSize = { w: number; h: number };

/** One node's share of a static chunk. */
export interface StaticBatch {
  key: string;
  head: Pick<StaticChunkData, 'textureKey' | 'archive' | 'record' | 'texelUv' | 'alpha' | 'emissive' | 'isShellOrCeiling' | 'editorOnly' | 'walkOnly'>;
  blockIdx: number;
  tint: [number, number, number];
  pos: readonly number[];
  norm: readonly number[];
  uv: ArrayLike<number>;
  idx: readonly number[];
}

/** Everything one node adds to the scene, with the inputs it was built from. */
export interface NodeGeometry {
  parentBlockId: string;
  blockIdx: number;
  dynamic: boolean;
  modelId?: number;
  mesh?: Arch3dMesh | null;
  blobHash?: string;
  blob?: Uint8Array;
  sizeKey?: string;
  size?: SpriteSize;
  statics: StaticBatch[];
  dynamics: DynamicPartData[];
  billboards: Array<{ key: string; head: Omit<BillboardGroupData, 'items'>; item: BillboardItemData }>;
  spatial: SpatialMeshInstance[];
}

export interface NodeInputs {
  getArch3dMesh: (modelId: number) => Arch3dMesh | null;
  getBlob?: (hash: string) => Uint8Array | undefined;
  spriteSizes?: ReadonlyMap<string, SpriteSize>;
}

export function buildStaticChunk(batches: readonly StaticBatch[]): StaticChunkData {
  const acc: TriAccumulator = { pos: [], norm: [], uv: [], blockIdx: [], tint: [], idx: [] };
  for (const b of batches) appendTris(acc, b, b.blockIdx, b.tint);
  const first = batches[0]!;
  return {
    key: first.key,
    blockIdx: first.blockIdx,
    ...first.head,
    positions: new Float32Array(acc.pos),
    normals: new Float32Array(acc.norm),
    uvs: new Float32Array(acc.uv),
    blockIndices: new Float32Array(acc.blockIdx),
    tints: new Float32Array(acc.tint),
    indices: new Uint32Array(acc.idx),
  };
}

const sameList = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * Keeps per-node geometry between builds. Document nodes are replaced, never edited, so an unchanged node
 * object with unchanged inputs yields the same geometry. A chunk or group built from the same parts is
 * returned as the same object, which tells the GPU cache to keep its buffers.
 */
export class SceneGeometryCache {
  private epoch = '';
  private nodes = new WeakMap<DocNode, NodeGeometry>();
  private chunks = new Map<string, { parts: StaticBatch[]; data: StaticChunkData }>();
  private groups = new Map<string, { parts: BillboardItemData[]; data: BillboardGroupData }>();

  reset(): void {
    this.nodes = new WeakMap();
    this.chunks.clear();
    this.groups.clear();
  }

  /** `epoch` covers the inputs shared by every node, such as the asset mode and texture table. */
  begin(epoch: string): void {
    if (epoch !== this.epoch) this.reset();
    this.epoch = epoch;
  }

  lookup(node: DocNode, parentBlockId: string, blockIdx: number, dynamic: boolean, inputs: NodeInputs): NodeGeometry | undefined {
    const g = this.nodes.get(node);
    if (!g || g.parentBlockId !== parentBlockId || g.blockIdx !== blockIdx || g.dynamic !== dynamic) return undefined;
    if (g.modelId !== undefined && inputs.getArch3dMesh(g.modelId) !== g.mesh) return undefined;
    if (g.blobHash !== undefined && inputs.getBlob?.(g.blobHash) !== g.blob) return undefined;
    if (g.sizeKey !== undefined && inputs.spriteSizes?.get(g.sizeKey) !== g.size) return undefined;
    return g;
  }

  store(node: DocNode, geometry: NodeGeometry): void {
    this.nodes.set(node, geometry);
  }

  staticChunks(byKey: ReadonlyMap<string, StaticBatch[]>): StaticChunkData[] {
    const next: typeof this.chunks = new Map();
    for (const [key, parts] of byKey) {
      const old = this.chunks.get(key);
      next.set(key, old && sameList(old.parts, parts) ? old : { parts, data: buildStaticChunk(parts) });
    }
    this.chunks = next;
    return [...next.values()].map((c) => c.data);
  }

  billboardGroups(byKey: ReadonlyMap<string, BillboardGroupData>): BillboardGroupData[] {
    const next: typeof this.groups = new Map();
    for (const [key, group] of byKey) {
      const old = this.groups.get(key);
      next.set(key, old && sameList(old.parts, group.items) ? old : { parts: [...group.items], data: group });
    }
    this.groups = next;
    return [...next.values()].map((g) => g.data);
  }
}
