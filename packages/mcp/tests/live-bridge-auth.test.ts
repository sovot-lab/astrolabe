import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket, type ClientOptions } from 'ws';
import { ASTROLABE_VERSION, AstrolabeLiveBridge, LIVE_FORMAT, LIVE_MAX_PAYLOAD_BYTES, liveTokensMatch } from '../src/index.ts';

const bridges: AstrolabeLiveBridge[] = [];

async function startBridge(token?: string): Promise<AstrolabeLiveBridge> {
  const bridge = await AstrolabeLiveBridge.start(0, token);
  bridges.push(bridge);
  return bridge;
}

/** Resolves 'open' or the HTTP status the server answered the upgrade with. */
function tryConnect(url: string, options?: ClientOptions): Promise<'open' | number> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, options);
    ws.once('open', () => {
      ws.close();
      resolve('open');
    });
    ws.once('unexpected-response', (_req, res) => {
      resolve(res.statusCode ?? 0);
      ws.terminate();
    });
    ws.once('error', (err) => {
      if (!String(err.message).includes('Unexpected server response')) reject(err);
    });
  });
}

afterEach(async () => {
  while (bridges.length) await bridges.pop()!.close();
});

describe('AstrolabeLiveBridge authentication', () => {
  it('issues a random 32-byte token per session and puts it in bridge.url', async () => {
    const a = await startBridge();
    const b = await startBridge();
    expect(a.token).toMatch(/^[0-9a-f]{64}$/);
    expect(a.token).not.toBe(b.token);
    expect(a.url).toBe(`ws://127.0.0.1:${a.port}/?token=${a.token}`);
    expect(LIVE_MAX_PAYLOAD_BYTES).toBe(32 * 1024 * 1024);
    expect(LIVE_FORMAT).toBe('astrolabe-live/2');
  });

  it('rejects tokenless, wrong-token, and browser-Origin upgrades', async () => {
    const bridge = await startBridge();
    const bare = `ws://127.0.0.1:${bridge.port}/`;
    expect(await tryConnect(bare)).toBe(401);
    expect(await tryConnect(`${bare}?token=${'0'.repeat(64)}`)).toBe(401);
    expect(await tryConnect(`${bare}?token=${bridge.token.slice(0, 63)}`)).toBe(401);
    expect(await tryConnect(bare, { headers: { Authorization: 'Bearer nope' } })).toBe(401);
    expect(await tryConnect(bridge.url, { origin: 'http://evil.example' })).toBe(401);
    expect(await tryConnect(bridge.url, { origin: 'http://127.0.0.1:5173' })).toBe(401);
    expect(bridge.clientCount).toBe(0);
  });

  it('accepts tokenized loopback clients without an Origin, by query or bearer header', async () => {
    const bridge = await startBridge();
    expect(await tryConnect(bridge.url)).toBe('open');
    expect(await tryConnect(`ws://127.0.0.1:${bridge.port}/`, { headers: { Authorization: `Bearer ${bridge.token}` } })).toBe('open');
  });

  it('honors a pinned token and compares tokens in constant time', async () => {
    const bridge = await startBridge('pinned-session-token');
    expect(bridge.url.endsWith('?token=pinned-session-token')).toBe(true);
    expect(await tryConnect(bridge.url)).toBe('open');
    expect(liveTokensMatch('abc', 'abc')).toBe(true);
    expect(liveTokensMatch('abc', 'abd')).toBe(false);
    expect(liveTokensMatch('abc', 'abcd')).toBe(false);
    expect(liveTokensMatch('', '')).toBe(false);
    expect(liveTokensMatch('abc', null)).toBe(false);
  });
});

describe('release version alignment', () => {
  it('uses one version in the root manifest, every workspace manifest, and MCP serverInfo', () => {
    const repo = path.resolve(__dirname, '..', '..', '..');
    const root = JSON.parse(readFileSync(path.join(repo, 'package.json'), 'utf8')) as { version: string };
    expect(ASTROLABE_VERSION).toBe(root.version);
    for (const dir of readdirSync(path.join(repo, 'packages'))) {
      const pkg = JSON.parse(readFileSync(path.join(repo, 'packages', dir, 'package.json'), 'utf8')) as { version: string };
      expect(pkg.version, dir).toBe(root.version);
    }
  });
});
