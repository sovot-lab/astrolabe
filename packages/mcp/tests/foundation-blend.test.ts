import { describe, expect, it } from 'vitest';
import { decodeTerrainBlob, encodeTerrainBlob, type DocNode } from '@astrolabe/core';
import { AstrolabeAgentEngine } from '@astrolabe/mcp';

function box(id: string, yaw = 0, size: [number, number, number] = [20, 4, 4]): DocNode {
  return {
    id, parentId: null, name: id, kind: 'prim', t: [10, 2, -4], r: [0, yaw, 0], s: [1, 1, 1],
    components: [{ kind: 'prim', shape: 'box', size, textureArchive: 119, textureRecord: 0 }],
  };
}

describe('foundation blend tool', () => {
  it('is what blend_foundation_skirt flattens', async () => {
    const engine = new AstrolabeAgentEngine();
    const heights = new Float32Array(65 * 65);
    const hash = await engine.projectStore.blobs.put(
      encodeTerrainBlob({ gridX: 65, gridZ: 65, cellSize: 1, baseY: 0, heights, splats: new Uint8Array(65 * 65) }),
    );
    engine.projectStore.transactStage('Land', (draft) => {
      draft.environment.ground = { mode: 'land', config: { gridX: 65, gridZ: 65, cellSize: 1, baseY: 0, origin: [-32, -32] }, terrainBlobHash: hash } as never;
    });
    engine.projectStore.addNode(box('hall', 512), { origin: 'agent' });
    const result = (await engine.callTool('blend_foundation_skirt', { nodeId: 'hall', skirtWidthM: 1 })) as { ok: boolean };
    expect(result.ok).toBe(true);
    const ground = engine.projectStore.currentStage.environment.ground as { terrainBlobHash: string };
    const after = decodeTerrainBlob(engine.projectStore.blobs.get(ground.terrainBlobHash)!);
    const at = (x: number, z: number) => after.heights[(z + 32) * 65 + (x + 32)]!;
    expect(at(10, -12)).toBeCloseTo(2, 3);
    expect(at(10, 4)).toBeCloseTo(2, 3);
    expect(at(2, -4)).toBeCloseTo(0, 3);
  });
});
