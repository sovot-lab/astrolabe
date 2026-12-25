import { listAllNodes, type AstrolabeDocument, type RdbObject } from '@astrolabe/core';
import { dungeonLocationId } from '../classic/locationExport.ts';
import type { ProjectDungeon } from '../classic/classicTypes.ts';
import type { CellEditState, CustomCellTarget } from '../classicLowering.ts';
import { isAuthoredPlace } from '../qrc/placeTable.ts';
import type { DfuQrcGenerationResult, DfuQuestLinks } from '../qrc/types.ts';
import { appendObjectToSnapshot, hasCustomEncounter } from '../sharedPasses.ts';
import type { DiagnosticItem } from '../types.ts';

type Block = { roots: Array<{ offset: number; objects: RdbObject[] }> };

/** The quest section of the companion manifest. */
export interface QuestSite extends DfuQuestLinks {
  questName: string;
  placeName: string;
  locationId: number;
}

const notice = (code: string, message: string): DiagnosticItem => ({ id: code, severity: 'warn', nodeId: '', componentIndex: -1, disposition: 'adapted', code, message });

/** True when a Dungeon and Scenario export has anything for a DFU quest to track. */
export function hasQuestContent(doc: AstrolabeDocument, companionRefs: ReadonlySet<string>): boolean {
  if (doc.qrcOverride?.trim()) return true;
  return listAllNodes(doc).some((n) => n.components.some((c) =>
    c.kind === 'scenarioBeat' || c.kind === 'scriptRule' || (c.kind === 'flat' && Boolean(c.npcProfile)) ||
    (c.kind === 'loot' && Boolean(c.keyId || c.grantsKeyId)) ||
    (c.kind === 'encounter' && (hasCustomEncounter(c) || companionRefs.has(n.id)))));
}

/** The row DFU needs in its places table. DFU reads an id one above a location's own id as that location's dungeon. */
export const placeTableRow = (site: QuestSite): string => `${site.placeName}, 0x${site.locationId.toString(16)}, 0xfa01, -1`;

/** Ties a quest to the exported dungeon, or returns null when a hand-written quest names some other place. */
export function questSite(source: string, questName: string, generated: DfuQrcGenerationResult, dungeon: ProjectDungeon): QuestSite | null {
  const placeName = [...source.matchAll(/^Place \S+ (?:random)?permanent (\w+)/gim)].map((m) => m[1]!).find(isAuthoredPlace);
  if (!placeName) return null;
  const words = new Set(source.match(/_[A-Za-z0-9.]+_/g) ?? []);
  const { foes, people, rules } = generated.links;
  return {
    questName, placeName, locationId: dungeonLocationId(dungeon),
    foes: foes.filter((f) => words.has(f.symbol)), people: people.filter((p) => words.has(p.symbol)), rules: rules.filter((r) => words.has(r.task)),
  };
}

const marker = (block: Block, ...records: number[]): RdbObject | undefined =>
  block.roots.flatMap((r) => r.objects).find((o) => o.type === 'Flat' && o.flat?.textureArchive === 199 && records.includes(o.flat.textureRecord));

/**
 * DFU refuses to load a quest whose dungeon has no quest marker (199.11 or 199.18), so one is added when no block
 * of the location has any. It goes to the first foe, or else to the player start.
 */
export function ensureQuestMarker(placed: ReadonlySet<string>, cells: ReadonlyMap<string, CellEditState>, customCells: ReadonlyMap<string, CustomCellTarget>, fallback: Block | null, diagnostics: DiagnosticItem[]): void {
  const classic = [...cells.values()].filter((c) => placed.has(c.forkedBlockName ?? c.originalBlockName) || placed.has(c.originalBlockName));
  const written: Block[] = [...classic.filter((c) => c.mutated).map((c) => c.edited), ...[...customCells.values()].filter((c) => placed.has(c.blockName)).map((c) => c.block), ...(fallback ? [fallback] : [])];
  const all: Block[] = [...written, ...classic.filter((c) => !c.mutated).map((c) => c.base)];
  if (all.some((b) => marker(b, 11, 18))) return;
  const spots = [16, 10].flatMap((record) => written.flatMap((block) => { const at = marker(block, record); return at ? [{ block, at }] : []; }));
  const spot = spots[0] ?? (written[0] ? { block: written[0], at: { x: 1024, y: 0, z: 1024 } } : null);
  if (!spot) {
    diagnostics.push(notice('DFU_QUEST_MARKER_MISSING', 'No block of this dungeon is known to have a DFU quest marker, and none is edited, so none could be added. If the dungeon has none, DFU refuses to start the quest. Add any object to a block to have one written.'));
    return;
  }
  appendObjectToSnapshot(spot.block, { x: spot.at.x, y: spot.at.y, z: spot.at.z, type: 'Flat', flat: { position: 0, textureArchive: 199, textureRecord: 11, flags: 0, magnitude: 0, soundIndex: 0, factionOrMobileId: 0, nextObjectOffset: -1, action: 0 } });
}
