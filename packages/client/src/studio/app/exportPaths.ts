export type ExportPlatform = 'win32' | 'darwin' | 'linux';

/** Windows and macOS volumes treat paths that differ only by case as the same file. */
export function exportPlatform(): ExportPlatform {
  const nav = (globalThis as { navigator?: { platform?: string } }).navigator;
  const p = nav?.platform ?? '';
  if (/^win/i.test(p)) return 'win32';
  if (/^mac/i.test(p)) return 'darwin';
  return 'linux';
}

export function exportPathKey(p: string, platform: ExportPlatform): string {
  return platform === 'linux' ? p : p.toLowerCase();
}

/** Throws on output paths that collide on this platform, and returns the previous paths that are truly stale. */
export function planExportCleanup(
  nextPaths: readonly string[],
  prevPaths: readonly string[],
  platform: ExportPlatform,
): string[] {
  const seen = new Map<string, string>();
  for (const p of nextPaths) {
    const key = exportPathKey(p, platform);
    const other = seen.get(key);
    if (other !== undefined && other !== p) {
      throw new Error(`The export has two files whose names differ only by letter case: ${other} and ${p}. Rename one so the export works on this system.`);
    }
    seen.set(key, p);
  }
  return prevPaths.filter((p) => !seen.has(exportPathKey(p, platform)));
}

/** The project and target an export came from; cleanup only touches files recorded under the same pair. */
export interface ExportOwner {
  projectId: string;
  target: string;
}

export interface ExportRecord extends ExportOwner {
  files: Array<{ path: string; sha256: string }>;
}

export interface ExportManifestFile {
  version: 2;
  exports: ExportRecord[];
}

/** Records with hashes, plus the paths an older manifest names without saying who wrote them. */
export function readExportManifest(raw: Uint8Array | null): { exports: ExportRecord[]; unproven: string[] } {
  type Raw = { files?: unknown; exports?: unknown } | null;
  let parsed: Raw = null;
  try {
    parsed = raw ? (JSON.parse(new TextDecoder('utf-8').decode(raw)) as Raw) : null;
  } catch {
    // A damaged manifest proves nothing, so nothing it named is removed.
  }
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const exports: ExportRecord[] = [];
  for (const item of list(parsed?.exports)) {
    const r = item as Partial<ExportRecord> | null;
    if (typeof r?.projectId !== 'string' || typeof r.target !== 'string') continue;
    const files = list(r.files).filter((f): f is ExportRecord['files'][number] => {
      const e = f as { path?: unknown; sha256?: unknown } | null;
      return typeof e?.path === 'string' && typeof e.sha256 === 'string';
    });
    exports.push({ projectId: r.projectId, target: r.target, files });
  }
  return { exports, unproven: list(parsed?.files).filter((p): p is string => typeof p === 'string') };
}
