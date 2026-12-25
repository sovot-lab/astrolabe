import { sha256Hex } from './store.ts';

/** Out-of-band SHA-256 content-addressed binary registry kept outside document undo clones. */
export class BlobStore {
  readonly #blobs = new Map<string, Uint8Array>();

  static fromRecord(record: Record<string, Uint8Array>): BlobStore {
    const store = new BlobStore();
    for (const [hash, bytes] of Object.entries(record)) {
      store.putSyncHash(hash, bytes);
    }
    return store;
  }

  async put(bytes: Uint8Array): Promise<string> {
    const copy = new Uint8Array(bytes);
    const hash = await sha256Hex(copy);
    if (!this.#blobs.has(hash)) {
      this.#blobs.set(hash, copy);
    }
    return hash;
  }

  putSyncHash(hash: string, bytes: Uint8Array): void {
    if (!this.#blobs.has(hash)) {
      this.#blobs.set(hash, new Uint8Array(bytes));
    }
  }

  get(hash: string): Uint8Array | undefined {
    return this.#blobs.get(hash);
  }

  has(hash: string): boolean {
    return this.#blobs.has(hash);
  }

  delete(hash: string): boolean {
    return this.#blobs.delete(hash);
  }

  clear(): void { this.#blobs.clear(); }

  replaceFromRecord(record: Readonly<Record<string, Uint8Array>>): void {
    this.#blobs.clear();
    for (const [hash, bytes] of Object.entries(record)) this.putSyncHash(hash, bytes);
  }

  keys(): string[] {
    return [...this.#blobs.keys()].sort();
  }

  totalBytes(): number {
    let total = 0;
    for (const buf of this.#blobs.values()) {
      total += buf.byteLength;
    }
    return total;
  }

  toRecord(): Record<string, Uint8Array> {
    const out: Record<string, Uint8Array> = {};
    for (const key of this.keys()) {
      out[key] = this.#blobs.get(key)!;
    }
    return out;
  }
}
