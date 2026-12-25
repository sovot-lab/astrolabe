import { mkdirSync, mkdtempSync, linkSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { writeFileAtomic, createSerialWriter } = require('../src/atomicWrite.cjs') as typeof import('../src/atomicWrite.cjs');

function scratch(): string {
  const base = process.env.TMPDIR ?? os.tmpdir();
  mkdirSync(base, { recursive: true });
  return mkdtempSync(path.join(base, 'atomic-'));
}

describe('C-P1-41 settings writes', () => {
  it('keeps settings.json valid and ends with the last of many concurrent writes', async () => {
    const dir = scratch();
    const file = path.join(dir, 'settings.json');
    const write = createSerialWriter();
    const jobs = Array.from({ length: 60 }, (_, i) => write(file, JSON.stringify({ n: i, pad: 'x'.repeat(5000 + (i % 7) * 900) })));
    await Promise.all(jobs);
    expect(JSON.parse(readFileSync(file, 'utf8')).n).toBe(59);
    expect(readdirSync(dir)).toEqual(['settings.json']);
  });
});

describe('C-P2-23 folder file writes', () => {
  it('does not write through a hard link planted at the old temp name', async () => {
    const dir = scratch();
    const outside = path.join(scratch(), 'outside.txt');
    writeFileSync(outside, 'keep');
    const file = path.join(dir, 'a.bin');
    linkSync(outside, `${file}.tmp`);
    await writeFileAtomic(file, 'new');
    expect(readFileSync(outside, 'utf8')).toBe('keep');
    expect(readFileSync(file, 'utf8')).toBe('new');
  });

  it('does not write through a symlink planted at the old temp name', async () => {
    const dir = scratch();
    const outside = path.join(scratch(), 'outside.txt');
    writeFileSync(outside, 'keep');
    const file = path.join(dir, 'a.bin');
    try {
      symlinkSync(outside, `${file}.tmp`);
    } catch {
      return;
    }
    await writeFileAtomic(file, 'new');
    expect(readFileSync(outside, 'utf8')).toBe('keep');
    expect(readFileSync(file, 'utf8')).toBe('new');
  });

  it('removes the temp file when the rename fails', async () => {
    const dir = scratch();
    const file = path.join(dir, 'target');
    mkdirSync(file);
    writeFileSync(path.join(file, 'child'), 'x');
    await expect(writeFileAtomic(file, 'new')).rejects.toThrow();
    expect(readdirSync(dir)).toEqual(['target']);
  });
});
