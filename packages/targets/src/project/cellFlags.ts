import type { AstrolabeDocument, DocNode, GridPlacementComponent, RdbObject } from '@astrolabe/core';
import { appendObjectToSnapshot, makeDiag } from '../sharedPasses.ts';
import type { CellEditState, CustomCellTarget } from '../classicLowering.ts';
import type { DiagnosticItem } from '../types.ts';

const DRY = 10000;

type Block = { roots: Array<{ offset: number; objects: RdbObject[] }> };
type Flat = NonNullable<RdbObject['flat']>;

const waterByte = (level: number): number => (level < 0 ? Math.max(1, Math.min(255, Math.round(-level / 8))) : 0);

const editorMarker = (block: Block, record: number): RdbObject | undefined =>
  block.roots.flatMap((r) => r.objects).find((o) => o.type === 'Flat' && o.flat?.textureArchive === 199 && o.flat.textureRecord === record);

/** The marker values the cell asks for that differ from what the given marker already says. */
function changes(grid: GridPlacementComponent, marker: Flat | undefined): Partial<Pick<Flat, 'soundIndex' | 'magnitude'>> {
  const out: Partial<Pick<Flat, 'soundIndex' | 'magnitude'>> = {};
  if (grid.waterLevel !== undefined && waterByte(grid.waterLevel) !== (marker?.soundIndex ?? 0)) out.soundIndex = waterByte(grid.waterLevel);
  if (grid.castleBlock !== undefined && grid.castleBlock !== ((marker?.magnitude ?? 0) !== 0)) out.magnitude = grid.castleBlock ? 1 : 0;
  return out;
}

/** True when the cell's water level or castle flag is not what the source block's start marker says. */
export function cellFlagsDiffer(grid: GridPlacementComponent, base: Block): boolean {
  return Object.keys(changes(grid, editorMarker(base, 10)?.flat)).length > 0;
}

// Both games read water and castle data from the first 199.10 marker of a block, not from the location record.
function writeFlags(room: DocNode, grid: GridPlacementComponent, block: Block, base: Block | undefined, diagnostics: DiagnosticItem[]): void {
  const water = grid.waterLevel;
  if (water !== undefined && water !== DRY && water >= 0) {
    diagnostics.push(makeDiag('warn', room, -1, 'adapted', 'WATER_LEVEL_UNSUPPORTED', `Water level ${water} on '${room.name}' cannot be stored in a start marker (only negative levels can), so the block is exported dry.`));
  }
  let marker = editorMarker(block, 10);
  const source = base ? editorMarker(base, 10) : undefined;
  // An unmoved source marker keeps its own values unless the cell was changed, so marker edits survive.
  const sameAsSource = marker !== undefined && marker.position === source?.position;
  const wanted = changes(grid, sameAsSource ? source!.flat : undefined);
  if (Object.keys(wanted).length === 0) return;
  if (!marker?.flat) {
    const enter = editorMarker(block, 8);
    appendObjectToSnapshot(block, { x: enter?.x ?? 1024, y: enter?.y ?? 0, z: enter?.z ?? 1024, type: 'Flat', flat: { position: 0, textureArchive: 199, textureRecord: 10, flags: 0, magnitude: 0, soundIndex: 0, factionOrMobileId: 0, nextObjectOffset: -1, action: 0 } });
    marker = editorMarker(block, 10)!;
    if (grid.isStartingBlock) {
      diagnostics.push(makeDiag('warn', room, -1, 'adapted', 'CELL_MARKER_ADDED', `The starting block '${room.name}' has no spawn point, so the marker that stores its water and castle data also becomes the player start. Add a spawn to choose the position.`));
    }
  }
  Object.assign(marker.flat!, wanted);
  marker.flat!.factionOrMobileId = (marker.flat!.magnitude & 0xff) | ((marker.flat!.soundIndex & 0xff) << 8);
}

/** Stores each emitted cell's water level and castle flag in its block. */
export function applyCellFlags(doc: AstrolabeDocument, cells: ReadonlyMap<string, CellEditState>, customCells: ReadonlyMap<string, CustomCellTarget>, diagnostics: DiagnosticItem[]): void {
  const apply = (roomId: string, block: Block, base?: Block): void => {
    const room = doc.nodes[roomId];
    const grid = room?.components.find((c): c is GridPlacementComponent => c.kind === 'gridCell');
    if (room && grid) writeFlags(room, grid, block, base, diagnostics);
  };
  for (const cell of cells.values()) if (cell.mutated) apply(cell.roomNodeId, cell.edited, cell.base);
  for (const cell of customCells.values()) apply(cell.roomNodeId, cell.block);
}
