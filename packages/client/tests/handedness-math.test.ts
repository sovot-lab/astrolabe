import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, migrateDocumentToV4 } from '@astrolabe/core';
import { SpatialWorld } from '@astrolabe/spatial';
import type { CompileResult } from '@astrolabe/targets';
import { AutosaveManager } from '../src/studio/app/autosave.ts';
import { ExportController } from '../src/studio/app/exportController.ts';
import { exportFilesWithManifestCleanup } from '../src/studio/desktopBridge.ts';
import { computeStageFarPlane, lookAtLH, mulMat4, perspectiveLH } from '../src/studio/render/overlayHud.ts';
import { projectPoint } from '../src/studio/render/hudPrimitives.ts';
import type { CameraState } from '../src/studio/viewport/types.ts';
import { computeOrbitEye, computeScreenRay } from '../src/studio/viewport/inputController.ts';
import { WalkPlaytestRuntime } from '../src/studio/walkPlaytest.ts';

function makeCamera(overrides?: Partial<CameraState>): CameraState {
  return {
    yaw: Math.PI * 0.5,
    pitch: 0.25,
    dist: 24,
    target: [0, 0, 0],
    walkPos: [0, 1.65, 0],
    walkYaw: Math.PI * 0.5,
    walkPitch: 0,
    ...overrides,
  };
}

describe('Wave A1: Bunnyfall handedness projection, Walk strafing, and safety guards', () => {
  it('projects East (+X) to screen right when facing North (+Z) and round-trips screenRay <-> projectPoint across 8 orientations', () => {
    const w = 1280;
    const h = 720;
    const aspect = w / h;
    const proj = perspectiveLH((48 * Math.PI) / 180, aspect, 0.25, computeStageFarPlane(200));

    const northCam = makeCamera({ yaw: Math.PI * 0.5, pitch: 0.1, dist: 10, target: [0, 0, 10] });
    const basisN = computeOrbitEye(northCam, false);
    expect(basisN.right[0]).toBeCloseTo(1, 6);
    expect(basisN.right[1]).toBeCloseTo(0, 6);
    expect(basisN.right[2]).toBeCloseTo(0, 6);
    const vpN = mulMat4(proj, lookAtLH(basisN.eye, basisN.right, basisN.up, basisN.forward));
    const eastPt = projectPoint([5, 0, 10], vpN, w, h)!;
    const westPt = projectPoint([-5, 0, 10], vpN, w, h)!;
    expect(eastPt).not.toBeNull();
    expect(westPt).not.toBeNull();
    expect(eastPt[0]).toBeGreaterThan(w * 0.5);
    expect(westPt[0]).toBeLessThan(w * 0.5);

    const angles = [
      [0, 0.3],
      [Math.PI * 0.25, 0.4],
      [Math.PI * 0.5, 0.15],
      [Math.PI * 0.75, -0.1],
      [Math.PI, 0.5],
      [-Math.PI * 0.5, 0.2],
      [-Math.PI * 0.25, 0.8],
      [1.9, 1.1],
    ] as const;

    for (const [yaw, pitch] of angles) {
      const cam = makeCamera({ yaw, pitch, dist: 20, target: [12, 3, 18] });
      const basis = computeOrbitEye(cam, false);
      const vp = mulMat4(proj, lookAtLH(basis.eye, basis.right, basis.up, basis.forward));
      for (const [px, py] of [[180, 140], [640, 360], [1080, 560]] as const) {
        const ray = computeScreenRay(cam, false, px, py, w, h);
        const worldPt: [number, number, number] = [
          ray.eye[0] + ray.dir[0] * 12,
          ray.eye[1] + ray.dir[1] * 12,
          ray.eye[2] + ray.dir[2] * 12,
        ];
        const back = projectPoint(worldPt, vp, w, h)!;
        expect(Math.abs(back[0] - px)).toBeLessThan(0.05);
        expect(Math.abs(back[1] - py)).toBeLessThan(0.05);
      }
    }
  });

  it('strafes East (+X) when facing North (+Z) in Walk Mode and does not teleport at y = -20 m', () => {
    const doc = createTwoRoomCryptFixture();
    doc.nodes['deep-basement'] = {
      id: 'deep-basement',
      parentId: null,
      name: 'Deep Vault',
      kind: 'prim',
      t: [0, -24, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [],
    };
    doc.rootOrder.push('deep-basement');

    const rt = new WalkPlaytestRuntime();
    const spatial = new SpatialWorld();
    const cam = makeCamera({ walkPos: [5, -20, 5], walkYaw: Math.PI * 0.5 });

    rt.tryStep(0, 1.0, spatial, doc, cam);
    expect(cam.walkPos[0]).toBeGreaterThan(5.9);
    expect(Math.abs(cam.walkPos[2] - 5)).toBeLessThan(1e-4);

    // Falling slightly below -12 m when deep stage geometry exists at -24 m must not warp to y = 1.65.
    rt.step(0.016, spatial, doc, cam);
    expect(cam.walkPos[1]).toBeLessThan(-18);
  });

  it('writes new export files BEFORE removing stale files so mid-export failure preserves prior export', async () => {
    const fsMap = new Map<string, Uint8Array>([
      ['old.json', new TextEncoder().encode('keep-me')],
      ['.astrolabe-export-manifest.json', new TextEncoder().encode(JSON.stringify({ version: 1, files: ['old.json'] }))],
    ]);

    await expect(
      exportFilesWithManifestCleanup(
        {
          read: async (rel) => fsMap.get(rel) ?? null,
          write: async (rel, data) => {
            if (rel === 'new.json') throw new Error('disk full');
            fsMap.set(rel, typeof data === 'string' ? new TextEncoder().encode(data) : data);
          },
          remove: async (rel) => fsMap.delete(rel),
        },
        [{ path: 'new.json', mime: 'application/json', bytes: new TextEncoder().encode('{}') }],
      ),
    ).rejects.toThrow('disk full');

    expect(fsMap.has('old.json')).toBe(true);
  });

  it('guards async ExportController.recompile against stale out-of-order completions and surfaces autosave cap errors', async () => {
    const committed: string[] = [];
    let resolveSlow!: (r: CompileResult) => void;
    const fakeResult = (label: string): CompileResult => ({
      target: 'bunnyfall',
      label,
      files: [],
      diagnostics: [],
      ledger: [],
      summary: {
        totalInputs: 0,
        accountedInputs: 0,
        nativeCount: 0,
        adaptedCount: 0,
        unsupportedCount: 0,
        runtimeRequiredCount: 0,
        zeroSilentDrops: true,
        scoreLabel: '',
      },
      manifest: {},
    });

    let call = 0;
    const ctrl = new ExportController(
      {
        applyCompileResult: (res) => committed.push(res.label),
        showToast: () => {},
        syncUi: () => {},
      },
      async () => {
        call++;
        if (call === 1) {
          return new Promise<CompileResult>((resolve) => {
            resolveSlow = resolve;
          });
        }
        return fakeResult('fast-newer');
      },
    );

    const doc = createTwoRoomCryptFixture();
    const slowP = ctrl.recompile('bunnyfall', doc);
    const fastP = ctrl.recompile('bunnyfall', doc);
    expect(await fastP).toBe(true);
    resolveSlow(fakeResult('stale-older'));
    expect(await slowP).toBe(false);
    expect(committed).toEqual(['fast-newer']);

    const errs: string[] = [];
    const autosave = new AutosaveManager(
      { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      'cap.test',
      50,
      32,
      (msg) => errs.push(msg),
    );
    expect(autosave.flushSave(migrateDocumentToV4(doc))).toBe(false);
    expect(errs.length).toBe(1);
    expect(autosave.lastError).toMatch(/exceeds 32 byte cap/);
  });
});
