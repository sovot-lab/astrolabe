import { describe, expect, it } from 'vitest';
import { packAstrolabeProjectV4, unpackAstrolabeProjectV4 } from '@astrolabe/core';
import { AstrolabeAgentEngine } from '../src/index.ts';

describe('C-P0-01 MCP pack_archive keeps sculpted terrain', () => {
  it('packs the terrain blob and matches the closure-based pack', async () => {
    const engine = new AstrolabeAgentEngine();
    const res = (await engine.callTool('sculpt_terrain', { mode: 'raise', x: 0, z: 0, radiusM: 8, strength: 2 })) as { terrainBlobHash: string };
    const packed = (await engine.callTool('pack_archive')) as { bytes: number };
    const direct = await packAstrolabeProjectV4(engine.projectStore.snapshot, engine.projectStore.blobs);
    expect(packed.bytes).toBe(direct.byteLength);
    const reopened = await unpackAstrolabeProjectV4(direct);
    expect(reopened.blobs.has(res.terrainBlobHash)).toBe(true);
  });
});
