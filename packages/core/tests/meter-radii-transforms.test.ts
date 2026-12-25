import { describe, expect, it } from 'vitest';
import {
  classicLightRadiusToMetres,
  EDGE_DIR,
  EDGE_OPPOSITE,
  fileRotToMat3,
  metresToClassicLightRadius,
  nodeFileRotation,
  nodeRotationMat3,
  ProjectStore,
  quatToMat3,
  rmbExteriorFlatWorldPos,
  rmbExteriorModelWorldTransform,
  rotationFields,
  setNodeRotation,
  UNITS_PER_METRE,
  WORLD_AXES,
  createTwoRoomCryptFixture,
  type AstrolabeDocument,
  type DocNode,
  type FileRotation,
  type Mat3,
} from '@astrolabe/core';

function expectMatClose(a: Mat3, b: Mat3): void {
  for (let i = 0; i < 9; i++) expect(a[i]!).toBeCloseTo(b[i]!, 9);
}

describe('light radius meters', () => {
  it('round-trips every classic u16 radius through meters exactly', () => {
    for (let u = 0; u <= 0xffff; u++) {
      const m = classicLightRadiusToMetres(u);
      if (Math.round(m * UNITS_PER_METRE) !== u) throw new Error(`u16 ${u} drifted to ${m} m`);
      if (u >= 1 && metresToClassicLightRadius(m) !== u) throw new Error(`u16 ${u} exported as ${metresToClassicLightRadius(m)}`);
    }
    expect(classicLightRadiusToMetres(340)).toBe(8.5);
    expect(metresToClassicLightRadius(0)).toBe(1);
    expect(metresToClassicLightRadius(1e9)).toBe(0xffff);
  });
});

describe('world conventions', () => {
  it('defines one edge table whose opposites cancel', () => {
    expect(WORLD_AXES.handedness).toBe('left');
    for (const edge of ['N', 'S', 'E', 'W'] as const) {
      const sum = EDGE_DIR[edge].map((v, i) => v + EDGE_DIR[EDGE_OPPOSITE[edge]][i]!);
      expect(sum).toEqual([0, 0, 0]);
    }
    expect(EDGE_DIR.E).toEqual([...WORLD_AXES.east]);
  });
});

describe('node rotation writers', () => {
  it('keeps q authoritative and r in sync', () => {
    const node: Pick<DocNode, 'r' | 'q'> = { r: [0, 0, 0] };
    const samples: FileRotation[] = [[0, 512, 0], [128, -300, 64], [-1000, 900, 255]];
    for (const r of samples) {
      setNodeRotation(node, r);
      expect(node.r).toEqual(r);
      expectMatClose(quatToMat3(node.q!), fileRotToMat3(r));
      expectMatClose(nodeRotationMat3(node), fileRotToMat3(r));
      expectMatClose(fileRotToMat3(nodeFileRotation(node)), fileRotToMat3(r));
      expect(rotationFields(r).r).toEqual(r);
    }
    const stale: Pick<DocNode, 'r' | 'q'> = { r: [0, 0, 0], q: rotationFields([0, 512, 0]).q };
    expectMatClose(fileRotToMat3(nodeFileRotation(stale)), fileRotToMat3([0, 512, 0]));
  });
});

describe('duplicateNode', () => {
  it('moves every descendant by the same delta as the copied root', () => {
    const doc = createTwoRoomCryptFixture();
    const store = new ProjectStore(doc);
    const rootId = store.activeDoc.rootOrder.find((id) => (store.activeDoc.children[id] ?? []).length > 0)!;
    const collect = (d: AstrolabeDocument, id: string): DocNode[] => [d.nodes[id]!, ...(d.children[id] ?? []).flatMap((c) => collect(d, c))];
    const before = collect(store.activeDoc, rootId);
    const copyId = store.duplicateNode(rootId)!;
    const after = collect(store.activeDoc, copyId);
    expect(before.length).toBeGreaterThan(1);
    expect(after.length).toBe(before.length);
    const delta = after[0]!.t.map((v, i) => v - before[0]!.t[i]!);
    expect(delta[1]).toBe(0);
    for (let i = 1; i < after.length; i++) {
      for (let k = 0; k < 3; k++) expect(after[i]!.t[k]!).toBeCloseTo(before[i]!.t[k]! + delta[k]!, 9);
    }
  });
});

describe('rmbExteriorFlatWorldPos', () => {
  const building = { xPos: 1200, zPos: 900, yRotation: 512 };
  it.each([
    ['nature', 504, -2],
    ['non-nature', 210, -6],
  ])('rotates %s flats with the building and offsets Y only', (_label, textureArchive, offsetUnits) => {
    const flat = { xPos: 400, yPos: -32, zPos: 160, textureArchive };
    const model = rmbExteriorModelWorldTransform(building, { ...flat, yRotation: 0 });
    const pos = rmbExteriorFlatWorldPos(building, flat);
    expect(pos[0]).toBeCloseTo(model.t[0], 9);
    expect(pos[1]).toBeCloseTo(model.t[1] + offsetUnits / UNITS_PER_METRE, 9);
    expect(pos[2]).toBeCloseTo(model.t[2], 9);
    const unrotated = rmbExteriorFlatWorldPos({ ...building, yRotation: 0 }, flat);
    expect(Math.hypot(pos[0] - unrotated[0], pos[2] - unrotated[2])).toBeGreaterThan(1);
  });
});

describe('ProjectStore asset mode', () => {
  it('keeps assetMode as session state that is never persisted', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture(), undefined, { assetMode: 'arena2' });
    expect(store.assetMode).toBe('arena2');
    expect(store.activeDoc.assetMode).toBe('arena2');
    store.setProjectMeta({ assetMode: 'fallback' });
    expect(store.assetMode).toBe('fallback');
    expect('assetMode' in store.snapshot).toBe(false);
  });
});
