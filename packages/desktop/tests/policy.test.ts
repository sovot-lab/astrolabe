import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const policy = require('../src/policy.cjs') as typeof import('../src/policy.cjs');

describe('desktop request policy', () => {
  it('allows the app scheme, in-memory data and loopback hosts only', () => {
    for (const url of [
      'astrolabe://app/index.html',
      'data:text/plain,hi',
      'blob:astrolabe://app/1234',
      'devtools://devtools/bundled/x.html',
      'http://127.0.0.1:5173/src/main.ts',
      'ws://127.0.0.1:5173/',
      'http://localhost:5173/',
      'http://[::1]:8080/',
      'http://127.8.9.10/',
    ]) {
      expect(policy.isRequestAllowed(url), url).toBe(true);
    }
    for (const url of [
      'https://example.com/',
      'http://192.0.2.1/probe',
      'http://10.0.0.5/',
      'http://localhost.example.com/',
      'http://127.0.0.1.nip.io/',
      'wss://example.com/socket',
      'file:///etc/passwd',
      'ftp://127.0.0.1/',
      'chrome://gpu',
      'not a url',
    ]) {
      expect(policy.isRequestAllowed(url), url).toBe(false);
    }
  });

  it('grants pointer lock and clipboard writing to the app pages only, and no other permission', () => {
    const start = 'astrolabe://app/index.html?probe=1';
    expect(policy.isPermissionAllowed('pointerLock', 'astrolabe://app/index.html', start)).toBe(true);
    expect(policy.isPermissionAllowed('pointerLock', 'astrolabe://app/', start)).toBe(true);
    expect(policy.isPermissionAllowed('pointerLock', 'http://127.0.0.1:5173/', 'http://127.0.0.1:5173/')).toBe(true);
    for (const asking of ['https://example.com/', 'data:text/html,x', 'other://app/', 'astrolabe://evil/', 'null', '', undefined]) {
      expect(policy.isPermissionAllowed('pointerLock', asking, start), String(asking)).toBe(false);
    }
    expect(policy.isPermissionAllowed('pointerLock', 'http://127.0.0.1:5174/', 'http://127.0.0.1:5173/')).toBe(false);
    expect(policy.isPermissionAllowed('clipboard-sanitized-write', 'astrolabe://app/index.html', start)).toBe(true);
    expect(policy.isPermissionAllowed('clipboard-sanitized-write', 'https://example.com/', start)).toBe(false);
    for (const permission of ['media', 'geolocation', 'notifications', 'clipboard-read', 'fullscreen', 'openExternal', 'keyboardLock']) {
      expect(policy.isPermissionAllowed(permission, 'astrolabe://app/index.html', start), permission).toBe(false);
    }
  });

  it('recognizes the app pages by scheme and host, not by URL.origin (which is "null" for the app scheme)', () => {
    const start = 'astrolabe://app/index.html?probe=1';
    // The reason: every opaque origin reads "null", so an origin comparison cannot tell these apart.
    expect(new URL(start).origin).toBe('null');
    expect(new URL('data:text/html,x').origin).toBe('null');
    expect(policy.isAppPageUrl('astrolabe://app/index.html', start)).toBe(true);
    expect(policy.isAppPageUrl('astrolabe://app/sub/page.html#x', start)).toBe(true);
    expect(policy.isAppPageUrl('ASTROLABE://APP/index.html', start)).toBe(true);
    for (const url of ['data:text/html,x', 'astrolabe://evil/index.html', 'astrolabe:///index.html', 'file:///index.html', 'file:///C:/evil.html', 'about:blank', 'other://app/', 'https://app/', 'https://example.com/', 'null', '', undefined, null]) {
      expect(policy.isAppPageUrl(url, start), String(url)).toBe(false);
    }
    expect(policy.isAppPageUrl('http://127.0.0.1:5173/src/main.ts', 'http://127.0.0.1:5173/')).toBe(true);
    expect(policy.isAppPageUrl('http://127.0.0.1:5174/', 'http://127.0.0.1:5173/')).toBe(false);
    // main.cjs uses it for IPC senders, navigation and permissions; no URL.origin comparison is left.
    const main = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'main.cjs'), 'utf8');
    expect(main).not.toMatch(/\.origin\s*===/);
    expect(main.match(/policy\.isAppPageUrl\(/g)?.length).toBe(2);
  });

  it('accepts only a loopback http dev server URL', () => {
    expect(policy.parseDevUrl('http://127.0.0.1:5173')).toBe('http://127.0.0.1:5173/');
    expect(policy.parseDevUrl('http://localhost:5173/x')).toBe('http://localhost:5173/');
    expect(policy.parseDevUrl('http://192.168.1.4:5173')).toBeNull();
    expect(policy.parseDevUrl('https://127.0.0.1:5173')).toBeNull();
    expect(policy.parseDevUrl('')).toBeNull();
    expect(policy.parseDevUrl(undefined)).toBeNull();
  });

  it('content security policy allows no eval and no outside hosts', () => {
    for (const dev of [false, true]) {
      const csp = policy.contentSecurityPolicy({ dev });
      expect(csp).not.toContain('unsafe-eval');
      expect(csp).toContain("script-src 'self'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).not.toMatch(/https?:\/\/(?!127\.0\.0\.1|localhost)/);
    }
    expect(policy.contentSecurityPolicy({ dev: false })).toContain("connect-src 'self';");
  });

  it('serves the bundled fonts and license texts with their types, and fonts only from the app', () => {
    expect(policy.mimeType('.woff2')).toBe('font/woff2');
    expect(policy.mimeType('.ttf')).toBe('font/ttf');
    expect(policy.mimeType('.txt')).toBe('text/plain; charset=utf-8');
    for (const dev of [false, true]) expect(policy.contentSecurityPolicy({ dev })).toContain("font-src 'self';");
  });

  it('serves files only from inside the client folder', () => {
    const root = path.resolve('/srv/client');
    const r = (p: string) => policy.resolveInside(root, p, path.resolve, path.sep);
    expect(r('/')).toBe(path.join(root, 'proto.html'));
    expect(r('/assets/main.js')).toBe(path.join(root, 'assets', 'main.js'));
    expect(r('/../secret.txt')).toBeNull();
    expect(r('/assets/%2e%2e/%2e%2e/etc/passwd')).toBeNull();
    expect(r('/a%5c..%5c..%5cx')).toBeNull();
    expect(r('/bad%zz')).toBeNull();
    expect(r('/a%00b')).toBeNull();
  });

  it('cleans dialog options from the page', () => {
    expect(policy.cleanTitle(42)).toBeUndefined();
    expect(policy.cleanTitle('x'.repeat(500))).toHaveLength(200);
    expect(
      policy.cleanFilters([
        { name: 'Projects', extensions: ['astro', 'json', '../x', 5] },
        { name: '', extensions: ['a'] },
        'junk',
      ]),
    ).toEqual([{ name: 'Projects', extensions: ['astro', 'json'] }]);
    expect(policy.cleanFilters('nope')).toEqual([]);
    expect(policy.cleanFileName('../../etc/passwd')).toBe('passwd');
    expect(policy.cleanFileName('C:\\Users\\x\\dungeon.json')).toBe('dungeon.json');
    expect(policy.cleanFileName('..')).toBe('untitled');
    expect(policy.cleanFileName(undefined)).toBe('untitled');
  });
});

describe('paths inside a chosen folder', () => {
  it('accepts plain relative paths with either slash', () => {
    expect(policy.cleanRelativePath('BLOCKS.BSA')).toEqual(['BLOCKS.BSA']);
    expect(policy.cleanRelativePath('prefabs/door.json')).toEqual(['prefabs', 'door.json']);
    expect(policy.cleanRelativePath('prefabs\\door.json')).toEqual(['prefabs', 'door.json']);
  });
  it('refuses parent parts, absolute paths, drive letters and odd characters', () => {
    for (const bad of ['../x', 'a/../../b', '/etc/passwd', 'C:\\Windows', 'C:x', '\\\\server\\share', '', '.', 'a/./b', 'a\u0000b', 'a:b', 7, null]) {
      expect(policy.cleanRelativePath(bad), String(bad)).toBeNull();
    }
  });
  it('isInside checks resolved paths by whole parts', () => {
    expect(policy.isInside('/data/ARENA2', '/data/ARENA2/BLOCKS.BSA', '/')).toBe(true);
    expect(policy.isInside('/data/ARENA2', '/data/ARENA2X/BLOCKS.BSA', '/')).toBe(false);
  });
});

describe('folder grants', () => {
  it('opens folders for reading unless writing is asked for by name', () => {
    expect(policy.cleanAccess('readwrite')).toBe('readwrite');
    for (const v of ['read', undefined, 'write', 1, null]) expect(policy.cleanAccess(v)).toBe('read');
  });
  it('reads the stored list, older bare paths as read-only, and drops bad entries', () => {
    const abs = path.posix.isAbsolute;
    expect(policy.parseGrants(['/games/ARENA2', { path: '/p/one', write: true }, { path: 'rel', write: true }, { path: '/p/two', write: 'yes' }, 7], abs)).toEqual([
      { path: '/games/ARENA2', write: false },
      { path: '/p/one', write: true },
      { path: '/p/two', write: false },
    ]);
    expect(policy.parseGrants({}, abs)).toEqual([]);
  });
  it('a folder chosen again takes the new access and moves to the front', () => {
    let grants = policy.addGrant([], '/p/one', 'readwrite', 3);
    grants = policy.addGrant(grants, '/games/ARENA2', 'read', 3);
    expect(grants).toEqual([{ path: '/games/ARENA2', write: false }, { path: '/p/one', write: true }]);
    grants = policy.addGrant(grants, '/p/one', 'read', 3);
    expect(grants[0]).toEqual({ path: '/p/one', write: false });
    grants = policy.addGrant(policy.addGrant(grants, '/a', 'read', 3), '/b', 'read', 3);
    expect(grants.map((g) => g.path)).toEqual(['/b', '/a', '/p/one']);
  });
});

describe('client folder', () => {
  it('uses client/ next to main.cjs when it holds proto.html, whatever runs the app', () => {
    const asar = path.join('C:', 'Astrolabe', 'resources', 'app.asar');
    const exists = (f: string) => f === path.join(asar, 'client', 'proto.html');
    expect(policy.clientDir(asar, exists, path.join, path.resolve)).toBe(path.join(asar, 'client'));
  });

  it('falls back to the client build output in the repo', () => {
    const desktop = path.resolve('repo', 'packages', 'desktop');
    expect(policy.clientDir(desktop, () => false, path.join, path.resolve)).toBe(path.resolve('repo', 'packages', 'client', 'dist', 'app'));
  });
});
