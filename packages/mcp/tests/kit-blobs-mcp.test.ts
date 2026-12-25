import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, packAstrolabeProjectV4, unpackAstrolabeProjectV4 } from '@astrolabe/core';
import { AstrolabeAgentEngine } from '../src/agentEngine.ts';

const OBJ = 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n';
const engine = () => new AstrolabeAgentEngine({ initialDoc: createBlankDungeonDocument({ title: 'MCP Kit Blobs' }) });
type Res = { ok: boolean; [key: string]: any };
const call = async (e: AstrolabeAgentEngine, tool: string, args: Record<string, unknown>) => (await e.callTool(tool, args)) as Res;

async function savedKit() {
  const source = engine();
  const mesh = await call(source, 'import_custom_mesh', { name: 'Tri', format: 'obj', data: OBJ });
  const saved = await call(source, 'save_kit', { nodeIds: [mesh.nodeId], name: 'Tri Kit' });
  return { source, mesh, kit: JSON.parse(JSON.stringify(saved.kit)) };
}

async function packedHashes(e: AstrolabeAgentEngine) {
  const bytes = await packAstrolabeProjectV4(e.projectStore.snapshot, e.projectStore.blobs);
  return (await unpackAstrolabeProjectV4(bytes)).blobs.keys();
}

describe('MCP kit tools carry binary assets', () => {
  it('stamps a saved kit into another engine that then packs and reads back', async () => {
    const { mesh, kit } = await savedKit();
    const target = engine();
    expect((await call(target, 'stamp_kit', { kit })).ok).toBe(true);
    expect(await packedHashes(target)).toEqual([mesh.assetHash]);
  });

  it('stamps inside a batch and keeps the assets', async () => {
    const { mesh, kit } = await savedKit();
    const target = engine();
    expect((await call(target, 'batch_transact', { operations: [{ tool: 'stamp_kit', args: { kit } }] })).ok).toBe(true);
    expect(await packedHashes(target)).toEqual([mesh.assetHash]);
  });

  it('copies to another stage in a project that then packs and reads back', async () => {
    const { source, mesh } = await savedKit();
    await call(source, 'create_stage', { id: 'annex', name: 'Annex', kind: 'dungeon' });
    const copied = await call(source, 'copy_nodes_to_stage', { nodeIds: [mesh.nodeId], sourceStageId: source.projectStore.snapshot.entryStageId, targetStageId: 'annex' });
    expect(copied.ok).toBe(true);
    expect(await packedHashes(source)).toEqual([mesh.assetHash]);
  });

  it('refuses a kit without its assets and leaves the document unchanged', async () => {
    const { kit } = await savedKit();
    delete kit.blobs;
    const target = engine();
    const revision = target.projectStore.version;
    const res = await call(target, 'stamp_kit', { kit }).catch((err: Error) => ({ ok: false, message: err.message }));
    expect(res.ok).toBe(false);
    expect(JSON.stringify(res)).toMatch(/Missing data for asset/);
    expect(target.projectStore.version).toBe(revision);
  });
});
