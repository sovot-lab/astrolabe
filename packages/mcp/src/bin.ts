import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { ClassicBsa } from '@astrolabe/core';
import { createArch3dMeshLookup, type Arch3dMeshData } from '@astrolabe/spatial';
import { AstrolabeAgentEngine } from './agentEngine.ts';
import { AstrolabeLiveBridge } from './liveBridge.ts';
import { createSerialDispatcher } from './requestQueue.ts';

function resolveRequestedPort(): { port: number; explicit: boolean } {
  if (process.env.ASTROLABE_LIVE_PORT !== undefined) {
    const p = Number(process.env.ASTROLABE_LIVE_PORT);
    if (Number.isInteger(p) && p >= 0 && p <= 65535) return { port: p, explicit: true };
  }
  if (process.env.ASTROLABE_LIVE_WS) {
    try {
      const u = new URL(process.env.ASTROLABE_LIVE_WS);
      if (u.port) {
        const p = Number(u.port);
        if (Number.isInteger(p) && p > 0) return { port: p, explicit: true };
      }
    } catch {
      // Fall back to default loopback port.
    }
  }
  return { port: 8787, explicit: false };
}

/** ASTROLABE_LIVE_TOKEN wins; otherwise a token in ASTROLABE_LIVE_WS is reused; otherwise the bridge picks a random one. */
function resolveRequestedToken(): string | undefined {
  const fromEnv = process.env.ASTROLABE_LIVE_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  try {
    return new URL(process.env.ASTROLABE_LIVE_WS ?? '').searchParams.get('token') || undefined;
  } catch {
    return undefined;
  }
}

async function startAutoLiveBridge(engine: AstrolabeAgentEngine): Promise<AstrolabeLiveBridge | null> {
  if (process.env.ASTROLABE_LIVE_DISABLE === '1') return null;
  const req = resolveRequestedPort();
  const token = resolveRequestedToken();
  try {
    const bridge = await AstrolabeLiveBridge.start(req.port, token);
    engine.attachLiveBridge(bridge);
    process.stderr.write(`astrolabe-mcp live bridge listening on ${bridge.url}\n`);
    return bridge;
  } catch (err) {
    if (!req.explicit && (err as NodeJS.ErrnoException)?.code === 'EADDRINUSE') {
      const fallback = await AstrolabeLiveBridge.start(0, token);
      engine.attachLiveBridge(fallback);
      process.stderr.write(`astrolabe-mcp live bridge listening on ${fallback.url}\n`);
      return fallback;
    }
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`astrolabe-mcp live bridge failed to start: ${msg}\n`);
    return null;
  }
}

/** Finds a file in a folder by name, ignoring case (ARENA2 copies use both BLOCKS.BSA and blocks.bsa). */
function findCaseInsensitive(dir: string, name: string): string | null {
  const direct = path.join(dir, name);
  if (fs.existsSync(direct)) return direct;
  try {
    const hit = fs.readdirSync(dir).find((e) => e.toUpperCase() === name.toUpperCase());
    return hit ? path.join(dir, hit) : null;
  } catch {
    return null;
  }
}

let blocksBsa: ClassicBsa | undefined;
let getArch3dMesh: ((modelId: number) => Arch3dMeshData | null) | undefined;
const arena2 = process.env.ASTROLABE_ARENA2;
if (arena2) {
  const candidate = findCaseInsensitive(arena2, 'BLOCKS.BSA');
  if (candidate) {
    blocksBsa = ClassicBsa.fromBytes(new Uint8Array(fs.readFileSync(candidate)));
  }
  const archCandidate = findCaseInsensitive(arena2, 'ARCH3D.BSA');
  if (archCandidate) {
    getArch3dMesh = createArch3dMeshLookup(new Uint8Array(fs.readFileSync(archCandidate)));
  }
}

const engine = new AstrolabeAgentEngine({ blocksBsa, getArch3dMesh });
const bridge = await startAutoLiveBridge(engine);

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

const dispatch = createSerialDispatcher(engine);

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  void dispatch(trimmed).then((out) => {
    if (out) process.stdout.write(`${out}\n`);
  });
});

rl.on('close', () => {
  if (bridge) void bridge.close();
});
