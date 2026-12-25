import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClassicBsa } from '@astrolabe/core';
import { AstrolabeAgentEngine } from '@astrolabe/mcp';

const arena2 = process.env.ASTROLABE_ARENA2 ?? '';
const blocksPath = arena2 ? path.join(arena2, 'BLOCKS.BSA') : '';

describe.skipIf(!blocksPath || !fs.existsSync(blocksPath))('interiors of a repeated block', () => {
  it('get their own doors and return tags', async () => {
    const blocksBsa = ClassicBsa.fromBytes(new Uint8Array(fs.readFileSync(blocksPath)));
    const engine = new AstrolabeAgentEngine({ blocksBsa });
    const loaded = (await engine.callTool('load_classic_rmb_block', { blockName: 'GRVEAM11.RMB', replaceProject: true })) as { stageId: string };
    await engine.callTool('load_classic_rmb_block', { blockName: 'GRVEAM11.RMB', appendToCurrentStage: true, gridX: 1, gridZ: 0 });
    const parent = () => Object.values(engine.projectStore.snapshot.stages[loaded.stageId]!.nodes);
    const buildings = parent().filter((n) => n.meta?.buildingIndex === 1);
    expect(buildings).toHaveLength(2);
    const interiors: string[] = [];
    for (const b of buildings) {
      const out = (await engine.callTool('open_building_interior', { parentStageId: loaded.stageId, buildingNodeId: b.id })) as { stageId: string };
      interiors.push(out.stageId);
    }
    const tags: string[] = [];
    buildings.forEach((b, i) => {
      const children = parent().filter((n) => n.parentId === b.id);
      const door = children.flatMap((n) => n.components).find((c) => c.kind === 'portalLink');
      expect(door).toMatchObject({ targetStageId: interiors[i] });
      const exit = Object.values(engine.projectStore.snapshot.stages[interiors[i]!]!.nodes)
        .flatMap((n) => n.components)
        .find((c) => c.kind === 'portalLink') as { targetSpawnTag: string };
      expect(children.flatMap((n) => n.components).find((c) => c.kind === 'spawn')).toMatchObject({ tag: exit.targetSpawnTag });
      tags.push(exit.targetSpawnTag);
    });
    expect(new Set(tags).size).toBe(2);
  });
});
