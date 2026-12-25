import { describe, expect, it } from 'vitest';
import {
  generateDfuQrcQuest,
  validateDfuQrcSource,
  type DfuQrcValidationResult,
} from '@astrolabe/targets';
import {
  AstrolabeAgentEngine,
  handleJsonRpcRequest,
  MCP_TOOLS,
  READ_ONLY_TOOLS,
} from '../src/index.ts';

async function rpcListTools(engine: AstrolabeAgentEngine) {
  const res = await handleJsonRpcRequest(engine, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  expect(res?.error).toBeUndefined();
  return (res?.result as { tools: Array<{ name: string; inputSchema: Record<string, unknown> }> }).tools;
}

const VALID_OVERRIDE_QRC = [
  'Quest: CUSTOMQUEST01',
  'DisplayName: Custom Quest Override',
  'QRC:',
  'Message:  1000',
  'Welcome to the vault.',
  '<--->',
  'QBN:',
  'Place _vault_ permanent',
  '_entry_ task:',
  '  pc at _vault_ do say 1000',
  '',
].join('\n');

const SECOND_OVERRIDE_QRC = [
  'Quest: SECONDSTAGE02',
  'DisplayName: Second Stage Override',
  'QRC:',
  'QBN:',
  '',
].join('\n');

describe('Wave D MCP parity: DFU QRC preview, validation, and override tools', () => {
  it('registers all 3 DFU QRC tools with expected read/write policy and 94 total tools', async () => {
    const engine = new AstrolabeAgentEngine();
    const tools = await rpcListTools(engine);
    expect(tools.length).toBe(94);
    expect(MCP_TOOLS.length).toBe(94);

    const byName = new Map(tools.map((t) => [t.name, t]));
    const props = (name: string) =>
      (byName.get(name)?.inputSchema.properties ?? {}) as Record<string, Record<string, unknown>>;

    for (const readTool of ['preview_dfu_qrc', 'validate_dfu_qrc']) {
      expect(READ_ONLY_TOOLS.has(readTool)).toBe(true);
      expect(byName.has(readTool)).toBe(true);
      expect(props(readTool).expectedRevision).toBeUndefined();
    }

    expect(READ_ONLY_TOOLS.has('set_dfu_qrc_override')).toBe(false);
    expect(byName.has('set_dfu_qrc_override')).toBe(true);
    expect(props('set_dfu_qrc_override').expectedRevision).toMatchObject({ type: 'number' });
    expect(props('validate_dfu_qrc').source).toMatchObject({ type: 'string' });
    expect(props('set_dfu_qrc_override').source).toMatchObject({ type: 'string' });
    expect(props('set_dfu_qrc_override').clear).toMatchObject({ type: 'boolean' });
  });

  it('previews auto-generated DFU QRC when no override is set and ignores stale expectedRevision', async () => {
    const engine = new AstrolabeAgentEngine();
    const doc = engine.projectStore.activeDoc;
    const expectedGen = generateDfuQrcQuest(doc);
    const expectedVal = validateDfuQrcSource(expectedGen.source);

    const preview = (await engine.callTool('preview_dfu_qrc', {
      expectedRevision: 9999,
    })) as {
      questId: string;
      filePath: string;
      isOverride: boolean;
      source: string;
      validation: DfuQrcValidationResult;
    };

    expect(preview).toEqual({
      questId: expectedGen.questId,
      filePath: expectedGen.filePath,
      isOverride: false,
      source: expectedGen.source,
      validation: expectedVal,
    });
  });

  it('validates explicit source text, active override, and auto-generated default', async () => {
    const engine = new AstrolabeAgentEngine();
    const autoSource = generateDfuQrcQuest(engine.projectStore.activeDoc).source;

    const autoVal = (await engine.callTool('validate_dfu_qrc', {
      expectedRevision: 9999,
    })) as DfuQrcValidationResult;
    expect(autoVal).toEqual(validateDfuQrcSource(autoSource));

    const brokenSource = 'Not a valid DFU quest header';
    const explicitVal = (await engine.callTool('validate_dfu_qrc', {
      source: brokenSource,
    })) as DfuQrcValidationResult;
    expect(explicitVal).toEqual(validateDfuQrcSource(brokenSource));

    await engine.callTool('set_dfu_qrc_override', { source: VALID_OVERRIDE_QRC });
    const overrideVal = (await engine.callTool('validate_dfu_qrc')) as DfuQrcValidationResult;
    expect(overrideVal).toEqual(validateDfuQrcSource(VALID_OVERRIDE_QRC));

    await expect(engine.callTool('validate_dfu_qrc', { source: 123 })).rejects.toThrow(/source/);
  });

  it('saves, previews, clears, undoes, and isolates DFU QRC overrides with revision locking', async () => {
    const engine = new AstrolabeAgentEngine();
    const initialRevision = engine.revision;

    const saved = (await engine.callTool('set_dfu_qrc_override', {
      source: VALID_OVERRIDE_QRC,
      expectedRevision: initialRevision,
    })) as {
      ok: boolean;
      isOverride: boolean;
      validation: DfuQrcValidationResult;
    };

    expect(saved.ok).toBe(true);
    expect(saved.isOverride).toBe(true);
    expect(saved.validation).toEqual(validateDfuQrcSource(VALID_OVERRIDE_QRC));
    expect(engine.projectStore.activeDoc.qrcOverride).toBe(VALID_OVERRIDE_QRC);
    expect(engine.revision).toBe(initialRevision + 1);

    const previewOverride = (await engine.callTool('preview_dfu_qrc')) as {
      questId: string;
      filePath: string;
      isOverride: boolean;
      source: string;
      validation: DfuQrcValidationResult;
    };
    expect(previewOverride).toEqual({
      questId: 'CUSTOMQUEST01',
      filePath: 'StreamingAssets/Quests/CUSTOMQUEST01.txt',
      isOverride: true,
      source: VALID_OVERRIDE_QRC,
      validation: validateDfuQrcSource(VALID_OVERRIDE_QRC),
    });

    // Stale expectedRevision rejects with REVISION_CONFLICT without changing the override.
    const conflict = (await engine.callTool('set_dfu_qrc_override', {
      source: SECOND_OVERRIDE_QRC,
      expectedRevision: initialRevision,
    })) as {
      ok: boolean;
      error: string;
      expectedRevision: number;
      currentRevision: number;
    };
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toBe('REVISION_CONFLICT');
    expect(conflict.expectedRevision).toBe(initialRevision);
    expect(conflict.currentRevision).toBe(initialRevision + 1);
    expect(engine.projectStore.activeDoc.qrcOverride).toBe(VALID_OVERRIDE_QRC);

    // Argument type checks.
    await expect(engine.callTool('set_dfu_qrc_override', { clear: 'yes' })).rejects.toThrow(/clear/);
    await expect(engine.callTool('set_dfu_qrc_override', { source: 42 })).rejects.toThrow(/source/);

    // Override isolation across stages.
    const primaryStageId = engine.projectStore.currentStageId;
    const secondStage = engine.projectStore.createStage({ name: 'Annex', kind: 'dungeon', switchTo: true });
    expect(engine.projectStore.activeDoc.qrcOverride).toBeUndefined();

    await engine.callTool('set_dfu_qrc_override', { source: SECOND_OVERRIDE_QRC });
    expect(engine.projectStore.snapshot.stages[primaryStageId]?.qrcOverride).toBe(VALID_OVERRIDE_QRC);
    expect(engine.projectStore.snapshot.stages[secondStage.id]?.qrcOverride).toBe(SECOND_OVERRIDE_QRC);

    // Clear override via clear: true.
    const cleared = (await engine.callTool('set_dfu_qrc_override', {
      source: 'ignored when clear is true',
      clear: true,
    })) as {
      ok: boolean;
      isOverride: boolean;
      validation: DfuQrcValidationResult;
    };
    expect(cleared.ok).toBe(true);
    expect(cleared.isOverride).toBe(false);
    expect(engine.projectStore.activeDoc.qrcOverride).toBeUndefined();
    expect(cleared.validation).toEqual(validateDfuQrcSource(generateDfuQrcQuest(engine.projectStore.activeDoc).source));

    // Undo restores the cleared override; redo removes it again.
    expect(engine.projectStore.undo()).toBe(true);
    expect(engine.projectStore.activeDoc.qrcOverride).toBe(SECOND_OVERRIDE_QRC);
    expect(engine.projectStore.redo()).toBe(true);
    expect(engine.projectStore.activeDoc.qrcOverride).toBeUndefined();

    // Whitespace-only source normalizes to cleared.
    const blank = (await engine.callTool('set_dfu_qrc_override', {
      source: '   \n\t  ',
    })) as { ok: boolean; isOverride: boolean };
    expect(blank.ok).toBe(true);
    expect(blank.isOverride).toBe(false);
    expect(engine.projectStore.activeDoc.qrcOverride).toBeUndefined();
  });

  it('dispatches DFU QRC tools through JSON-RPC tools/call', async () => {
    const engine = new AstrolabeAgentEngine();
    const setRes = await handleJsonRpcRequest(engine, {
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'set_dfu_qrc_override', arguments: { source: VALID_OVERRIDE_QRC } },
    });
    expect(setRes?.error).toBeUndefined();
    const setText = (setRes?.result as { content: Array<{ type: string; text: string }> }).content[0]!.text;
    const setPayload = JSON.parse(setText) as { ok: boolean; isOverride: boolean };
    expect(setPayload.ok).toBe(true);
    expect(setPayload.isOverride).toBe(true);

    const previewRes = await handleJsonRpcRequest(engine, {
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: 'preview_dfu_qrc', arguments: {} },
    });
    expect(previewRes?.error).toBeUndefined();
    const previewText = (previewRes?.result as { content: Array<{ type: string; text: string }> }).content[0]!.text;
    const previewPayload = JSON.parse(previewText) as { questId: string; isOverride: boolean; source: string };
    expect(previewPayload.questId).toBe('CUSTOMQUEST01');
    expect(previewPayload.isOverride).toBe(true);
    expect(previewPayload.source).toBe(VALID_OVERRIDE_QRC);
  });
});
