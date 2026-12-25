import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClassicBsa } from '@astrolabe/core';
import { AstrolabeAgentEngine } from '@astrolabe/mcp';

const arena2 = process.env.ASTROLABE_ARENA2 ?? '';
const blocksPath = arena2 ? path.join(arena2, 'BLOCKS.BSA') : '';

describe.skipIf(!blocksPath || !fs.existsSync(blocksPath))('generated interior shells', () => {
  it('exit to the return spawn added to the exterior stage', async () => {
    const blocksBsa = ClassicBsa.fromBytes(new Uint8Array(fs.readFileSync(blocksPath)));
    const engine = new AstrolabeAgentEngine({ blocksBsa });
    await engine.callTool('load_classic_rmb_block', { blockName: 'GRVEAM11.RMB' });
    const parentStageId = engine.projectStore.currentStageId;
    const opened = (await engine.callTool('open_building_interior', { buildingIndex: 1, blockName: 'GRVEAM11.RMB' })) as {
      stageId: string;
      stageKind: string;
    };
    expect(opened.stageKind).toBe('interior_shell');
    const components = (stageId: string) => Object.values(engine.projectStore.snapshot.stages[stageId]!.nodes).flatMap((n) => n.components);
    const link = components(opened.stageId).find((c) => c.kind === 'portalLink');
    const tags = components(parentStageId).flatMap((c) => (c.kind === 'spawn' ? [c.tag] : []));
    expect(tags).toContain(link?.targetSpawnTag);
  });
});
