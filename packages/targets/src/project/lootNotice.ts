import type { DocNode, LootComponent } from '@astrolabe/core';
import { makeDiag } from '../sharedPasses.ts';
import type { DiagnosticItem } from '../types.ts';

/** Reports the loot settings an export leaves out, and returns the sentence for the ledger row. */
export function noteLostLoot(node: DocNode, componentIndex: number, loot: LootComponent, drops: { table: boolean; keys: boolean }, diagnostics: DiagnosticItem[]): string {
  const lost = [
    ...(drops.table ? [`loot table '${loot.lootTable}'`] : []),
    ...(drops.keys && loot.keyId ? [`required key '${loot.keyId}'`] : []),
    ...(drops.keys && loot.grantsKeyId ? [`granted key '${loot.grantsKeyId}'`] : []),
  ];
  if (lost.length === 0) return '';
  const keys = drops.keys && Boolean(loot.keyId || loot.grantsKeyId);
  diagnostics.push(makeDiag(keys ? 'warn' : 'info', node, componentIndex, 'adapted', 'LOOT_SETTINGS_DROPPED', `The container '${node.name}' is exported without its ${lost.join(', ')}.${keys ? ' Dungeon Only mode writes no scenario data; switch to Dungeon and Scenario mode to keep keys.' : ''}`));
  return ` Not exported: ${lost.join(', ')}.`;
}
