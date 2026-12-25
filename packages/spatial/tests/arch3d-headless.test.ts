import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClassicBsa, createDocumentFromClassicBlock } from '@astrolabe/core';
import { createArch3dMeshLookup, SpatialWorld } from '../src/index.ts';

const ARENA2_DIR = process.env.ASTROLABE_ARENA2 ?? '';
const BLOCKS_PATH = ARENA2_DIR ? path.join(ARENA2_DIR, 'BLOCKS.BSA') : '';
const ARCH3D_PATH = ARENA2_DIR ? path.join(ARENA2_DIR, 'ARCH3D.BSA') : '';

describe('Headless ARCH3D.BSA mesh parity in @astrolabe/spatial', () => {
  it('parses real ARCH3D.BSA triangles and discovers N0000001.RDB interior floors without a browser', () => {
    if (!BLOCKS_PATH || !ARCH3D_PATH || !existsSync(BLOCKS_PATH) || !existsSync(ARCH3D_PATH)) return;
    const blocksBsa = ClassicBsa.fromBytes(new Uint8Array(readFileSync(BLOCKS_PATH)));
    const getArch3dMesh = createArch3dMeshLookup(new Uint8Array(readFileSync(ARCH3D_PATH)));

    const doc = createDocumentFromClassicBlock(blocksBsa, 'N0000001.RDB');
    const spatial = SpatialWorld.fromDocument(doc, getArch3dMesh);
    expect(spatial.instanceCount).toBeGreaterThan(50);

    // Probe near a flat/light interior marker inside N0000001.RDB and confirm walkable floor triangles are found.
    const marker = Object.values(doc.nodes).find((n) => n.kind === 'flat' || n.kind === 'light');
    expect(marker).toBeDefined();
    const floors = spatial.floorsAt(marker!.t[0], marker!.t[2], { includeShell: true });
    expect(floors.length).toBeGreaterThan(0);
    expect(floors.some((f) => Math.abs(f.y - marker!.t[1]) < 3.0)).toBe(true);
  });
});
