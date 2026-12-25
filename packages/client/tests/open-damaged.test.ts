// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  canonicalJson,
  canonicalJsonSha256,
  createTwoRoomCryptFixture,
  migrateDocumentToV4,
  packAstrolabeProjectV4,
  readStoredArchiveZip,
  writeStoredArchiveZip,
} from '@astrolabe/core';
import { studio } from './support/documentStudio.ts';

const enc = new TextEncoder();
const dec = new TextDecoder();

/** A well-formed archive whose first node carries a null component. */
async function damagedArchive(): Promise<Uint8Array> {
  const files = readStoredArchiveZip(await packAstrolabeProjectV4(migrateDocumentToV4(createTwoRoomCryptFixture())));
  const doc = JSON.parse(dec.decode(files.get('document.json')!));
  const stage = doc.stages[doc.entryStageId];
  stage.nodes[stage.rootOrder[0]].components.push(null);
  const manifest = JSON.parse(dec.decode(files.get('manifest.json')!));
  manifest.documentSha256 = await canonicalJsonSha256(doc);
  return writeStoredArchiveZip([
    { name: 'manifest.json', data: enc.encode(canonicalJson(manifest)) },
    { name: 'document.json', data: enc.encode(canonicalJson(doc)) },
  ]);
}

describe('opening a damaged archive', () => {
  it('rejects a null component and leaves the open project and its blobs alone', async () => {
    const { host, docs } = studio();
    const hash = 'a'.repeat(64);
    host.store.blobs.replaceFromRecord({ [hash]: new Uint8Array([1]) });
    const before = host.store.snapshot;
    await expect(docs.openAstrolabeBytes(await damagedArchive(), 'bad.astrolabe')).rejects.toThrow(/components/);
    expect(host.store.snapshot).toBe(before);
    expect(host.store.blobs.keys()).toEqual([hash]);
  });

  it('keeps the blobs when the document cannot be loaded for any other reason', () => {
    const { host, docs } = studio();
    const hash = 'b'.repeat(64);
    host.store.blobs.replaceFromRecord({ [hash]: new Uint8Array([1]) });
    const before = host.store.snapshot;
    const doc = createTwoRoomCryptFixture();
    (doc.nodes[doc.rootOrder[0]!]!.components as unknown[]).push(null);
    expect(() => docs.replaceLoadedDocument(doc, 'Load', null)).toThrow();
    expect(host.store.snapshot).toBe(before);
    expect(host.store.blobs.keys()).toEqual([hash]);
    expect(host.setLastDocId).not.toHaveBeenCalled();
  });
});
