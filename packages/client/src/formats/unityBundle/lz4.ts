/**
 * Decodes one raw LZ4 block (no frame header). A match may overlap its own output when the offset is shorter
 * than the match, so matches copy byte by byte.
 */
const MIN_MATCH = 4;

export function lz4BlockDecompress(src: Uint8Array, outSize: number): Uint8Array {
  const out = new Uint8Array(outSize);
  let ip = 0;
  let op = 0;
  const n = src.length;
  while (ip < n) {
    const token = src[ip++]!;
    let litLen = token >>> 4;
    if (litLen === 15) {
      let s: number;
      do {
        if (ip >= n) throw new Error('lz4: literal length runs past the block');
        s = src[ip++]!;
        litLen += s;
      } while (s === 255);
    }
    if (ip + litLen > n || op + litLen > outSize) throw new Error('lz4: literals run past a buffer');
    out.set(src.subarray(ip, ip + litLen), op);
    ip += litLen;
    op += litLen;
    if (ip >= n) break;
    if (ip + 2 > n) throw new Error('lz4: truncated match offset');
    const offset = src[ip]! | (src[ip + 1]! << 8);
    ip += 2;
    if (offset === 0 || offset > op) throw new Error('lz4: match offset outside the output written so far');
    let matchLen = token & 15;
    if (matchLen === 15) {
      let s: number;
      do {
        if (ip >= n) throw new Error('lz4: match length runs past the block');
        s = src[ip++]!;
        matchLen += s;
      } while (s === 255);
    }
    matchLen += MIN_MATCH;
    if (op + matchLen > outSize) throw new Error('lz4: match runs past the output');
    let ref = op - offset;
    for (let i = 0; i < matchLen; i++) out[op++] = out[ref++]!;
  }
  if (op !== outSize) throw new Error(`lz4: block filled ${op} of ${outSize} bytes`);
  return out;
}
