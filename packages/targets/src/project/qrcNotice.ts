import type { AstrolabeDocument } from '@astrolabe/core';
import type { DiagnosticItem } from '../types.ts';

/** Warns that a custom quest from the QRC editor is missing from this export. */
export function noteDroppedQrc(doc: AstrolabeDocument, code: string, why: string, diagnostics: DiagnosticItem[]): void {
  if (!doc.qrcOverride?.trim()) return;
  diagnostics.push({ id: code, severity: 'warn', nodeId: '', componentIndex: -1, disposition: 'unsupported', code, message: `The custom quest in the QRC editor is not exported. ${why}` });
}
