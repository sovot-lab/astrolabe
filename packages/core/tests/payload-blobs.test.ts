import { describe, expect, it } from 'vitest';
import { payloadSha256, sha256Hex } from '../src/index.ts';

describe('payload blob hashing', () => {
  it('matches WebCrypto across block boundary lengths', async () => {
    for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 120, 4096, 100_003]) {
      const bytes = Uint8Array.from({ length }, (_, i) => (i * 31 + 7) & 0xff);
      expect(payloadSha256(bytes), String(length)).toBe(await sha256Hex(bytes));
    }
  });
});
