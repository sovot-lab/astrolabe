// Renders the app icon from its SVG source with the Chromium that Playwright installs:
//
//   node scripts/render-icon.mjs [--preview <file.png>] [--check]
//
// Reads packages/desktop/build/icon.svg and writes, next to it, icon.png (512 px) and
// icon.ico (16, 20, 24, 32, 40, 48, 64 px as 32-bit bitmaps, 128 and 256 px as PNG, for Windows).
// At 32 px and below the elements in class "detail" are left out and those in class "small"
// shown, so small taskbar and titlebar icons stay legible. Run again after editing icon.svg.

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(repo, 'packages', 'desktop', 'build');
const svg = readFileSync(path.join(dir, 'icon.svg'), 'utf8');
const SMALL_STYLE = '<style>.detail{display:none}.small{display:inline !important}</style>';
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const PNG_IN_ICO = new Set([128, 256]);

function svgFor(size) {
  let out = size <= 32 ? svg.replace(/(<svg[^>]*>)/, `$1${SMALL_STYLE}`) : svg;
  out = out.replace(/<svg\b([^>]*)>/, (_full, attrs) => {
    const cleaned = attrs
      .replace(/\s+width="[^"]*"/g, '')
      .replace(/\s+height="[^"]*"/g, '');
    return `<svg${cleaned} width="${size}" height="${size}">`;
  });
  return out;
}

/** Draws the SVG natively at `size` px; returns { png: Buffer, rgba: Buffer }. */
async function render(page, size) {
  const url = `data:image/svg+xml;base64,${Buffer.from(svgFor(size), 'utf8').toString('base64')}`;
  const out = await page.evaluate(async ([src, n]) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = n;
    c.height = n;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, n, n);
    ctx.drawImage(img, 0, 0, n, n);
    const rgba = Array.from(ctx.getImageData(0, 0, n, n).data);
    return { png: c.toDataURL('image/png').split(',')[1], rgba };
  }, [url, size]);
  return { png: Buffer.from(out.png, 'base64'), rgba: Buffer.from(out.rgba) };
}

/** Builds a 32-bit bottom-up DIB with an AND mask for Windows ICO entries. */
function dib(size, rgba) {
  const header = Buffer.alloc(40);
  const maskRow = Math.ceil(size / 32) * 4;
  const pixels = Buffer.alloc(size * size * 4);
  const mask = Buffer.alloc(maskRow * size);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(pixels.length + mask.length, 20);
  for (let y = 0; y < size; y++) {
    const row = size - 1 - y;
    for (let x = 0; x < size; x++) {
      const s = (y * size + x) * 4;
      const d = (row * size + x) * 4;
      pixels[d] = rgba[s + 2];
      pixels[d + 1] = rgba[s + 1];
      pixels[d + 2] = rgba[s];
      pixels[d + 3] = rgba[s + 3];
      if (rgba[s + 3] === 0) mask[row * maskRow + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return Buffer.concat([header, pixels, mask]);
}

function ico(entries) {
  const head = Buffer.alloc(6 + 16 * entries.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(entries.length, 4);
  let offset = head.length;
  entries.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, e);
    head.writeUInt8(size >= 256 ? 0 : size, e + 1);
    head.writeUInt8(0, e + 2);
    head.writeUInt8(0, e + 3);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(data.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...entries.map((e) => e.data)]);
}

const args = process.argv.slice(2);
const previewAt = args.indexOf('--preview');
const checkOnly = args.includes('--check');
if (!/class="detail"/.test(svg) || !/class="small"/.test(svg)) {
  console.error('icon.svg needs elements in class "detail" (left out at 32 px and below) and "small" (shown only there).');
  process.exit(1);
}

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1120, height: 780 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  const big = await render(page, 512);
  const entries = [];
  const rendered = [];
  for (const size of ICO_SIZES) {
    const r = await render(page, size);
    rendered.push({ size, png: r.png });
    entries.push({ size, data: PNG_IN_ICO.has(size) ? r.png : dib(size, r.rgba) });
  }
  const icoData = ico(entries);
  if (checkOnly) {
    const same = {
      'icon.png': big.png.equals(readFileSync(path.join(dir, 'icon.png'))),
      'icon.ico': icoData.equals(readFileSync(path.join(dir, 'icon.ico'))),
    };
    for (const [file, ok] of Object.entries(same)) {
      console.log(`${ok ? 'SAME' : 'DIFFERS'} ${file}: ${ok ? 'matches the render of icon.svg' : 'does not match the render of icon.svg; run npm run icon'}`);
    }
    if (!Object.values(same).every(Boolean)) process.exitCode = 1;
  } else {
    writeFileSync(path.join(dir, 'icon.png'), big.png);
    writeFileSync(path.join(dir, 'icon.ico'), icoData);
    console.log(`Wrote ${path.join(dir, 'icon.png')} (512 px) and ${path.join(dir, 'icon.ico')} (${ICO_SIZES.join(', ')} px).`);
  }

  if (previewAt >= 0 && args[previewAt + 1]) {
    const imgs = rendered.map((r) => `
      <div style="display:flex;flex-direction:column;align-items:center;gap:6px">
        <img src="data:image/png;base64,${r.png.toString('base64')}" width="${r.size}" height="${r.size}">
        <span style="font-size:11px;opacity:0.75">${r.size}px</span>
      </div>`).join('');
    const small32 = rendered.find((r) => r.size === 32);
    const small16 = rendered.find((r) => r.size === 16);
    const heroHtml = `<img src="data:image/png;base64,${big.png.toString('base64')}" width="256" height="256">`;
    const zoom32 = `<img src="data:image/png;base64,${small32.png.toString('base64')}" width="128" height="128" style="image-rendering:pixelated">`;
    const zoom16 = `<img src="data:image/png;base64,${small16.png.toString('base64')}" width="64" height="64" style="image-rendering:pixelated">`;
    await page.setContent(`<!doctype html><body style="margin:0;background:#12151c;color:#eaedf3;font:12px Inter,'Segoe UI',sans-serif">
      <div style="background:#181a1f;padding:18px 24px;display:flex;gap:18px;align-items:flex-end">${imgs}</div>
      <div style="background:#f3f3f3;color:#222;padding:18px 24px;display:flex;gap:18px;align-items:flex-end">${imgs}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr">
        <div style="background:#181a1f;padding:24px;display:flex;gap:24px;align-items:flex-end">${heroHtml}${zoom32}${zoom16}</div>
        <div style="background:#f3f3f3;padding:24px;display:flex;gap:24px;align-items:flex-end">${heroHtml}${zoom32}${zoom16}</div>
      </div></body>`);
    await page.screenshot({ path: path.resolve(args[previewAt + 1]), fullPage: true });
    console.log(`Preview: ${path.resolve(args[previewAt + 1])}`);
  }
} finally {
  await browser.close();
}
