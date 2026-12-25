import { generateDfuQrcQuest, validateDfuQrcSource } from '@astrolabe/targets';
import type { AuthoringToolHost } from './authoringToolHost.ts';

export const QUEST_SOURCE_TOOL_NAMES = new Set<string>([
  'preview_dfu_qrc',
  'validate_dfu_qrc',
  'set_dfu_qrc_override',
]);

/** Executes quest source preview, validation, and override MCP tools. */
export async function runQuestSourceTool(
  host: AuthoringToolHost,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (name) {
      case 'preview_dfu_qrc': {
        const doc = host.projectStore.activeDoc;
        const generated = generateDfuQrcQuest(doc);
        const override = doc.qrcOverride;
        const isOverride = typeof override === 'string' && override.trim().length > 0;
        const source = isOverride ? override : generated.source;
        const questMatch = isOverride ? /^\s*Quest:\s*([A-Za-z0-9_]+)/m.exec(override) : null;
        const questId = questMatch ? questMatch[1]! : generated.questId;
        const filePath = `StreamingAssets/Quests/${questId}.txt`;
        const validation = validateDfuQrcSource(source);
        return { questId, filePath, isOverride, source, validation };
      }
      case 'validate_dfu_qrc': {
        if (args.source !== undefined && typeof args.source !== 'string') {
          throw new Error('source must be a string');
        }
        const doc = host.projectStore.activeDoc;
        const source = typeof args.source === 'string'
          ? args.source
          : (typeof doc.qrcOverride === 'string' && doc.qrcOverride.trim().length > 0
            ? doc.qrcOverride
            : generateDfuQrcQuest(doc).source);
        return validateDfuQrcSource(source);
      }
      case 'set_dfu_qrc_override': {
        if (args.clear !== undefined && typeof args.clear !== 'boolean') {
          throw new Error('clear must be a boolean');
        }
        if (args.source !== undefined && typeof args.source !== 'string') {
          throw new Error('source must be a string');
        }
        const clear = args.clear === true;
        const nextSource = clear ? undefined : (typeof args.source === 'string' ? args.source : undefined);
        host.projectStore.setQrcOverride(nextSource, { origin: 'agent' });
        const doc = host.projectStore.activeDoc;
        const isOverride = typeof doc.qrcOverride === 'string' && doc.qrcOverride.trim().length > 0;
        const effectiveSource = isOverride ? doc.qrcOverride! : generateDfuQrcQuest(doc).source;
        const validation = validateDfuQrcSource(effectiveSource);
        return { ok: true, isOverride, validation };
      }
    default:
      throw new Error(`Unknown quest source tool '${name}'`);
  }
}
