import type { AstrolabeDocument } from '@astrolabe/core';
import { MAX_DUNGEONS } from '../classic/locationExport.ts';
import type { DiagnosticItem } from '../types.ts';

function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

const identityKey = (doc: AstrolabeDocument, stageId: string): string => `${doc.id}|${stageId}|${doc.stage.name}`;

/** Six hex digits that keep one project stage's block files apart from every other export. */
export function exportTag(doc: AstrolabeDocument, stageId: string): string {
  return fnv1a(identityKey(doc, stageId)).toString(16).toUpperCase().padStart(8, '0').slice(0, 6);
}

const info = (code: string, severity: DiagnosticItem['severity'], message: string): DiagnosticItem => ({ id: `${code}:stage`, severity, nodeId: '', componentIndex: -1, disposition: 'adapted', code, message });

// DFU throws while loading a region that holds two locations with one name or MapId.
export function dfuLocationIdentity(doc: AstrolabeDocument, stageId: string, dungeon: { name: string; number: number }, diagnostics: DiagnosticItem[]): void {
  if (dungeon.number === 0) {
    dungeon.number = 1 + (fnv1a(identityKey(doc, stageId)) % (MAX_DUNGEONS - 1));
    diagnostics.push(info('DFU_DUNGEON_NUMBER_DERIVED', 'info', `Dungeon number 0 is the default, so ${dungeon.number} is derived from the project. Set a dungeon number if it collides with another installed dungeon.`));
  }
  // A classic dungeon import keeps its location's name as both the project title and the stage name.
  const imported = /^dungeon-r(\d+)-l\d+$/.exec(doc.id);
  if (imported && Number(imported[1]) === doc.stage.regionIndex && dungeon.name === doc.title) {
    dungeon.name = `${dungeon.name} (Remix ${exportTag(doc, stageId).slice(0, 4)})`;
    diagnostics.push(info('DFU_CLASSIC_NAME_SUFFIXED', 'warn', `The classic location '${doc.title}' already exists in this region, so the DFU location is named '${dungeon.name}'. Rename the dungeon to choose the name.`));
  }
}
