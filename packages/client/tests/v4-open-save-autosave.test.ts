import { describe, expect, it, vi } from 'vitest';
import {
  buildLiveSync,
  canonicalJson,
  canonicalJsonSha256,
  createTwoRoomCryptFixture,
  createFlatTerrainData,
  defaultStageEnvironment,
  encodeTerrainBlob,
  migrateDocumentToV4,
  packAstrolabeProjectV4,
  ProjectStore,
  readStoredArchiveZip,
  sha256Hex,
  unpackAstrolabeProjectV4,
  writeStoredArchiveZip,
  type AstrolabeDocument,
  type AstrolabeProjectV4,
  type StageLandConfig,
  type StageScene,
} from '@astrolabe/core';
import { AutosaveManager, type AutosaveSnapshot, type StorageLike } from '../src/studio/app/autosave.ts';
import type { BlobBackend } from '../src/studio/app/autosaveBlobs.ts';
import { DocumentController, type DocumentControllerHost } from '../src/studio/app/documentController.ts';
import { EditorSessionStore } from '../src/studio/app/editorSessionStore.ts';
import { buildAstrolabeArchive, ExportController } from '../src/studio/app/exportController.ts';
import { StageController, type StageControllerHost } from '../src/studio/app/stageController.ts';

const encoder = new TextEncoder();

function memoryStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

export function memoryBlobBackend(): BlobBackend & { slots: Map<string, Record<string, Uint8Array>> } {
  const slots = new Map<string, Record<string, Uint8Array>>();
  return {
    slots,
    save: async (key, blobs) => void slots.set(key, { ...blobs }),
    load: async (key) => slots.get(key) ?? null,
    clear: async (key) => void slots.delete(key),
  };
}

/** Real ProjectStore, StageController, DocumentController, and AutosaveManager behind a headless renderer stub. */
function createHarness(storage = memoryStorage(), backend: BlobBackend = memoryBlobBackend()) {
  const renderer = {
    walkMode: false,
    exitWalkMode: vi.fn(function (this: { walkMode: boolean }) { this.walkMode = false; }),
    selectedNodeIds: new Set<string>(),
    selectedNodeId: null as string | null,
    invalidateScene: () => {},
    frameDocument: () => {},
    render: () => {},
    applyStageEnvironment: () => {},
  };
  const session = new EditorSessionStore();
  session.subscribe((change) => {
    if (change.kind === 'mode' && change.prev !== 'idle' && change.prev.kind === 'walk') renderer.exitWalkMode();
  });
  const host = {
    store: new ProjectStore(createTwoRoomCryptFixture()),
    assets: { clearMissingAssets: () => {} },
    renderer,
    autosave: new AutosaveManager(storage, 'test.v4.autosave', 10, undefined, undefined, backend),
    session,
    compileResult: null,
    get selectedNodeIds() { return session.selectedNodeIds; },
    inspectorOpen: false,
    libraryOpen: true,
    minimapOpen: false,
    missingPopoverOpen: true,
    recoverySnapshot: null as AutosaveSnapshot | null,
    lastDocId: '',
    toasts: [] as string[],
    stages: null as unknown as StageController,
    setLastDocId(id: string) { this.lastDocId = id; },
    replaceProjectState(raw: AstrolabeProjectV4 | AstrolabeDocument, label: string) { this.stages.replaceProject(raw, label); },
    cancelPlacement: vi.fn(),
    syncUi: () => {},
    showToast(msg: string) { this.toasts.push(msg); },
    selectNodes: () => {},
  };
  host.stages = new StageController(host as unknown as StageControllerHost);
  const documents = new DocumentController(host as unknown as DocumentControllerHost);
  const resave = () => buildAstrolabeArchive(host.store.activeDoc, host.store.blobs, host.stages.projectStore.snapshot);
  return { host, documents, renderer, storage, backend, resave };
}

async function withBlob(project: AstrolabeProjectV4, label: string, bytes: Uint8Array): Promise<string> {
  const hash = await sha256Hex(bytes);
  project.assets[hash] = { hash, kind: 'binary', byteLength: bytes.byteLength, label };
  return hash;
}

async function multiStageArchive(): Promise<{ bytes: Uint8Array; hashes: string[] }> {
  const project = migrateDocumentToV4(createTwoRoomCryptFixture());
  const a = encoder.encode('crypt notes');
  const b = encoder.encode('yard heightmap');
  const hashes = [await withBlob(project, 'notes', a), await withBlob(project, 'heightmap', b)];
  project.stageOrder.push('yard');
  project.stages.yard = {
    id: 'yard',
    name: 'Yard',
    kind: 'outdoor_parcel',
    metadata: { ...project.stages[project.entryStageId]!.metadata, name: 'Yard' },
    environment: defaultStageEnvironment('outdoor_parcel'),
    nodes: { 'yard-gate': { id: 'yard-gate', parentId: null, name: 'Gate', kind: 'exit', t: [0, 0, 4], r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'exit', tag: 'gate' }] } },
    rootOrder: ['yard-gate'],
    children: { 'yard-gate': [] },
  };
  return { bytes: await packAstrolabeProjectV4(project, { [hashes[0]!]: a, [hashes[1]!]: b }), hashes };
}

describe('Client v4 open, edit, re-save, and autosave recovery', () => {
  it('opens a single-stage dungeon v4 archive, edits it, and re-saves astrolabe-doc/4 with its blob', async () => {
    const { host, documents, resave } = createHarness();
    const project = migrateDocumentToV4(createTwoRoomCryptFixture());
    const blob = encoder.encode('pedestal notes');
    const hash = await withBlob(project, 'pedestal', blob);
    await documents.openAstrolabeBytes(await packAstrolabeProjectV4(project, { [hash]: blob }), 'crypt.astrolabe');

    expect(host.store.blobs.keys()).toEqual([hash]);
    expect(host.stages.projectStore.snapshot.stageOrder).toHaveLength(1);
    host.store.updateNode('room-b-pedestal', { t: [30, 0, 10] }, 'Move pedestal');

    const reopened = await unpackAstrolabeProjectV4(await resave());
    expect(reopened.project.schema).toBe('astrolabe-doc/4');
    expect(reopened.project.stages[reopened.project.entryStageId]!.nodes['room-b-pedestal']!.t).toEqual([30, 0, 10]);
    expect(reopened.blobs.keys()).toEqual([hash]);
  });

  it('opens a multi-stage v4 archive with blobs, resets session state, and re-saves every stage', async () => {
    const { host, documents, renderer, resave } = createHarness();
    host.session.setMode({ kind: 'walk' });
    renderer.walkMode = true;
    host.session.selectOnly('stale-node');
    host.recoverySnapshot = { savedAt: 'x', title: 'stale', project: migrateDocumentToV4(createTwoRoomCryptFixture()) };
    const { bytes, hashes } = await multiStageArchive();
    await documents.openAstrolabeBytes(bytes, 'two-stage.astrolabe');

    expect(renderer.exitWalkMode).toHaveBeenCalledOnce();
    expect(host.cancelPlacement).toHaveBeenCalledWith(true);
    expect(host.selectedNodeIds.has('stale-node')).toBe(false);
    expect(host.recoverySnapshot).not.toBeNull();
    expect(host.libraryOpen).toBe(false);
    expect(host.missingPopoverOpen).toBe(false);
    expect(host.store.blobs.keys()).toEqual([...hashes].sort());
    expect(host.toasts.at(-1)).toBe('Opened two-stage.astrolabe (2 stages)');

    expect(host.stages.switchStage('yard')).toBe(true);
    host.store.updateNode('yard-gate', { t: [5, 0, 9] }, 'Move gate');
    host.store.blobs.putSyncHash('stray', encoder.encode('not referenced'));

    const reopened = await unpackAstrolabeProjectV4(await resave());
    expect(reopened.project.stageOrder).toEqual(['stage-main', 'yard']);
    expect(reopened.project.stages.yard!.kind).toBe('outdoor_parcel');
    expect(reopened.project.stages.yard!.nodes['yard-gate']!.t).toEqual([5, 0, 9]);
    expect(reopened.project.stages['stage-main']!.nodes['room-b-pedestal']).toBeDefined();
    expect(reopened.blobs.keys()).toEqual([...hashes].sort());

    // The re-save above counts as a save, so New has nothing to ask about.
    host.autosave.markSaved(host.stages.projectStore.snapshot);
    documents.createNewBlankDungeon();
    expect(host.store.blobs.keys()).toEqual([]);
    expect(host.stages.projectStore.snapshot.stageOrder).toHaveLength(1);
  });

  it('surfaces v4 validation errors on open and leaves the current session untouched', async () => {
    const { host, documents } = createHarness();
    const before = host.store.activeDoc;
    const project = migrateDocumentToV4(createTwoRoomCryptFixture());
    const bytes = await packAstrolabeProjectV4(project);
    const files = readStoredArchiveZip(bytes);
    const doc = JSON.parse(new TextDecoder().decode(files.get('document.json')!));
    doc.stages[doc.entryStageId].kind = 'moon_base';
    const manifest = JSON.parse(new TextDecoder().decode(files.get('manifest.json')!));
    manifest.documentSha256 = await canonicalJsonSha256(doc);
    const broken = writeStoredArchiveZip([
      { name: 'manifest.json', data: encoder.encode(canonicalJson(manifest)) },
      { name: 'document.json', data: encoder.encode(canonicalJson(doc)) },
    ]);
    await expect(documents.openAstrolabeBytes(broken, 'broken.astrolabe')).rejects.toThrow(/unknown kind 'moon_base'/);
    expect(host.store.activeDoc).toBe(before);
  });

  it('autosaves the full multi-stage project, recovers it, and rejects legacy v2/v3 payloads', async () => {
    const storage = memoryStorage();
    const backend = memoryBlobBackend();
    const { host, documents } = createHarness(storage, backend);
    await documents.openAstrolabeBytes((await multiStageArchive()).bytes, 'two-stage.astrolabe');
    expect(host.autosave.flushSave(host.stages.projectStore.snapshot, (h) => host.store.blobs.get(h))).toBe(true);
    await host.autosave.settled();
    const saved = JSON.parse(JSON.parse(storage.getItem('test.v4.autosave')!).projectJson);
    expect('assetMode' in saved).toBe(false);

    const fresh = createHarness(storage, backend);
    const rec = fresh.host.autosave.readRecovery();
    expect(rec?.project.stageOrder).toEqual(['stage-main', 'yard']);
    fresh.host.recoverySnapshot = rec;
    await fresh.documents.recoverAutosave();
    expect(fresh.host.stages.projectStore.snapshot.stageOrder).toEqual(['stage-main', 'yard']);
    expect(fresh.host.recoverySnapshot).toBeNull();
    expect(storage.map.size).toBe(1);
    fresh.host.autosave.markClean();
    expect(storage.map.size).toBe(0);

    const legacyDoc = createTwoRoomCryptFixture();
    storage.setItem('test.v4.autosave', JSON.stringify({ savedAt: '2026-01-01T00:00:00Z', title: 'Legacy Crypt', docJson: JSON.stringify(legacyDoc) }));
    expect(fresh.host.autosave.readRecovery()).toBeNull();

    for (const legacySchema of ['astrolabe-doc/2', 'astrolabe-doc/3'] as const) {
      storage.setItem('test.v4.autosave', JSON.stringify({ savedAt: '2026-01-01T00:00:00Z', title: 'Legacy', projectJson: JSON.stringify({ schema: legacySchema }) }));
      expect(fresh.host.autosave.readRecovery()).toBeNull();
      expect(fresh.host.autosave.lastError).toMatch(/Invalid astrolabe-doc\/4 project/);
    }

    storage.setItem('test.v4.autosave', JSON.stringify({ savedAt: 'x', projectJson: '{"schema":"astrolabe-doc/4"}' }));
    expect(fresh.host.autosave.readRecovery()).toBeNull();
    expect(fresh.host.autosave.lastError).toMatch(/Autosave recovery skipped: Invalid astrolabe-doc\/4 project/);
  });

  it('applies a live/2 sync to its stage only, keeps populated local stages, and drops only empty ones', async () => {
    const { host, documents } = createHarness();
    await documents.openAstrolabeBytes((await multiStageArchive()).bytes, 'two-stage.astrolabe');
    host.stages.projectStore.createStage({ id: 'scratch', name: 'Scratch', kind: 'dungeon', switchTo: false });
    expect(host.stages.projectStore.snapshot.stageOrder).toEqual(['stage-main', 'yard', 'scratch']);

    const local = host.stages.projectStore.snapshot;
    const hall: StageScene = {
      id: 'agent-hall',
      name: 'Agent Hall',
      kind: 'dungeon',
      metadata: { ...local.stages['stage-main']!.metadata, name: 'Agent Hall' },
      environment: defaultStageEnvironment('dungeon'),
      nodes: { 'hall-flat': { id: 'hall-flat', parentId: null, name: 'Hall Flat', kind: 'flat', t: [1, 0, 1], r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'flat', textureArchive: 210, textureRecord: 1 }] } },
      rootOrder: ['hall-flat'],
      children: { 'hall-flat': [] },
    };
    const agentProject = { ...local, entryStageId: 'agent-hall', stageOrder: ['agent-hall'], stages: { 'agent-hall': hall } };
    host.stages.applyRemoteSync(
      buildLiveSync(agentProject, { type: 'doc_transact', label: 'Agent hall', origin: 'agent', revision: 1, activeStageId: 'agent-hall', stageId: 'agent-hall' }),
    );

    const snap = host.stages.projectStore.snapshot;
    expect(snap.stageOrder).toEqual(['stage-main', 'yard', 'agent-hall']);
    expect(snap.stages['agent-hall']!.nodes['hall-flat']?.name).toBe('Hall Flat');
    expect(host.stages.projectStore.currentStageId).toBe('agent-hall');
    expect(snap.stages.yard!.nodes['yard-gate']).toBeDefined();
    expect(snap.stages['stage-main']!.nodes['room-b-pedestal']).toBeDefined();
    expect(host.toasts.at(-1)).toBe(`Kept local stages with content not on the agent: ${snap.stages['stage-main']!.name}, Yard`);
  });

  it('C-P1-36: deletes a stage the agent reports as removed, even with local content', async () => {
    const { host, documents } = createHarness();
    await documents.openAstrolabeBytes((await multiStageArchive()).bytes, 'two-stage.astrolabe');
    const local = host.stages.projectStore.snapshot;
    expect(local.stages.yard!.nodes['yard-gate']).toBeDefined();
    const main = local.stages['stage-main']!;
    const agentProject = { ...local, stageOrder: ['stage-main'], stages: { 'stage-main': main } };
    host.stages.applyRemoteSync({
      ...buildLiveSync(agentProject, { type: 'doc_transact', label: 'Agent delete', origin: 'agent', revision: 2, activeStageId: 'stage-main', stageId: 'stage-main' }),
      removedStageIds: ['yard'],
    });
    expect(host.stages.projectStore.snapshot.stageOrder).toEqual(['stage-main']);
  });

  it('writes the latest project when a debounced autosave fires', () => {
    vi.useFakeTimers();
    try {
      const storage = memoryStorage();
      const mgr = new AutosaveManager(storage, 'debounce.test', 50);
      let current = migrateDocumentToV4(createTwoRoomCryptFixture());
      mgr.scheduleSave(() => current);
      current = { ...current, title: 'Renamed Before Flush' };
      vi.advanceTimersByTime(60);
      expect(mgr.readRecovery()?.project.title).toBe('Renamed Before Flush');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('C-P0-01 and C-P0-02 client blob persistence', () => {
  async function authorTerrain(host: ReturnType<typeof createHarness>['host']): Promise<string> {
    const hash = await host.store.blobs.put(encodeTerrainBlob(createFlatTerrainData(5, 5, 2, 1)));
    const config = { gridX: 5, gridZ: 5, cellSize: 2, origin: [0, 0], splatPalette: [] } as unknown as StageLandConfig;
    host.store.transactStage('Author land', (draft) => {
      draft.environment.ground = { mode: 'land', config, terrainBlobHash: hash };
    });
    return hash;
  }

  it('Save packs authored terrain and Open puts packed blobs back into the store', async () => {
    const { host, documents, resave } = createHarness();
    const hash = await authorTerrain(host);
    const bytes = await resave();
    expect((await unpackAstrolabeProjectV4(bytes)).blobs.has(hash)).toBe(true);

    const other = createHarness();
    await other.documents.openAstrolabeBytes(bytes, 'land.astrolabe');
    expect(other.host.store.blobs.has(hash)).toBe(true);
    expect((await unpackAstrolabeProjectV4(await other.resave())).blobs.has(hash)).toBe(true);
    void documents;
  });

  it('recovers terrain after a restart and a later Save succeeds with the blob', async () => {
    const storage = memoryStorage();
    const backend = memoryBlobBackend();
    const first = createHarness(storage, backend);
    const hash = await authorTerrain(first.host);
    expect(first.host.autosave.flushSave(first.host.stages.projectStore.snapshot, (h) => first.host.store.blobs.get(h))).toBe(true);
    await first.host.autosave.settled();

    const second = createHarness(storage, backend);
    second.host.recoverySnapshot = second.host.autosave.readRecovery();
    await second.documents.recoverAutosave();
    expect(second.host.toasts.join('|')).toContain('Restored autosave');
    expect(storage.map.size).toBe(1);
    expect((await unpackAstrolabeProjectV4(await second.resave())).blobs.has(hash)).toBe(true);
  });

  it('keeps the recovery slot and the live session when a recovered blob is missing', async () => {
    const storage = memoryStorage();
    const backend = memoryBlobBackend();
    const first = createHarness(storage, backend);
    await authorTerrain(first.host);
    first.host.autosave.flushSave(first.host.stages.projectStore.snapshot, (h) => first.host.store.blobs.get(h));
    await first.host.autosave.settled();
    backend.slots.clear();

    const second = createHarness(storage, backend);
    const before = second.host.store.activeDoc;
    second.host.recoverySnapshot = second.host.autosave.readRecovery();
    await second.documents.recoverAutosave();
    expect(second.host.toasts.join('|')).toMatch(/Recovery failed: Autosave is missing asset blob/);
    expect(storage.map.size).toBe(1);
    expect(second.host.recoverySnapshot).not.toBeNull();
    expect(second.host.store.activeDoc).toBe(before);
  });

  it('does not offer a recovery that needs blobs when no blob storage exists', async () => {
    const storage = memoryStorage();
    const first = createHarness(storage);
    await authorTerrain(first.host);
    first.host.autosave.flushSave(first.host.stages.projectStore.snapshot, (h) => first.host.store.blobs.get(h));
    const bare = new AutosaveManager(storage, 'test.v4.autosave', 10, undefined, undefined, null);
    expect(bare.readRecovery()).toBeNull();
    expect(bare.flushSave(first.host.stages.projectStore.snapshot, (h) => first.host.store.blobs.get(h))).toBe(false);
    expect(bare.lastError).toMatch(/needs IndexedDB/);
  });
});

describe('C-P1-37 Save and Export failures reach the user', () => {
  it('shows an error toast when saving rejects instead of an unhandled rejection', async () => {
    const toasts: string[] = [];
    const ctrl = new ExportController({ applyCompileResult: () => {}, showToast: (m) => void toasts.push(m), syncUi: () => {} });
    const doc = createTwoRoomCryptFixture();
    const autosave = new AutosaveManager(null);
    const badSnapshot = { schema: 'astrolabe-doc/4', assets: { x: { hash: 'x', kind: 'binary', byteLength: 1 } } } as unknown as AstrolabeProjectV4;
    await expect(ctrl.triggerExport('astrolabe', doc, 'dfu', {}, null, autosave, () => {}, badSnapshot)).resolves.toBeUndefined();
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatch(/^Save failed: /);
  });
});
