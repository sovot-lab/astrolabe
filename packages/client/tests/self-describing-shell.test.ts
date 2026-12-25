import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, type AstrolabeDocument } from '@astrolabe/core';
import { focusedRoomId } from '../src/studio/app/roomFocus.ts';
import { collectSceneGeometry } from '../src/studio/render/chunkBatcher.ts';

function renamed(doc: AstrolabeDocument): AstrolabeDocument {
  const ids = new Set(Object.keys(doc.nodes));
  const out = JSON.parse(JSON.stringify(doc), (_k, v) => (typeof v === 'string' && ids.has(v) ? `zz-${v}` : v)) as AstrolabeDocument;
  out.nodes = Object.fromEntries(Object.values(out.nodes).map((n) => [n.id, n]));
  out.children = Object.fromEntries(Object.entries(out.children).map(([k, v]) => [`zz-${k}`, v]));
  return out;
}

describe('client renders shell geometry from prim surface traits, not node IDs', () => {
  const doc = createTwoRoomCryptFixture();

  it('flags floors and walls as shell and ceilings as walk-only, leaving props pickable', () => {
    const scene = collectSceneGeometry(doc, () => null, 'bunnyfall');
    const flags = (nodeId: string) => {
      const inst = scene.spatialInstances.filter((s) => s.nodeId === nodeId);
      expect(inst.length, nodeId).toBeGreaterThan(0);
      return { shell: inst.every((s) => s.isShellOrCeiling), walkOnly: inst.every((s) => s.walkOnly) };
    };
    expect(flags('room-a-floor')).toEqual({ shell: true, walkOnly: false });
    expect(flags('room-b-wall-e')).toEqual({ shell: true, walkOnly: false });
    expect(flags('room-a-ceiling')).toEqual({ shell: true, walkOnly: true });
    expect(flags('room-b-ceiling')).toEqual({ shell: true, walkOnly: true });
    expect(flags('room-b-pedestal')).toEqual({ shell: false, walkOnly: false });
    expect(scene.spatialInstances.some((s) => s.nodeId === 'room-a-entry' || s.nodeId === 'room-b-shrine')).toBe(false);
  });

  it('produces identical geometry after every node ID is renamed', () => {
    const sig = (d: AstrolabeDocument) => collectSceneGeometry(d, () => null, 'bunnyfall').spatialInstances
      .map((s) => `${s.isShellOrCeiling ? 1 : 0}${s.walkOnly ? 1 : 0}${s.editorOnly ? 1 : 0}:${Array.from(s.positions, (p) => p.toFixed(3)).join(',')}`)
      .sort();
    expect(sig(renamed(doc))).toEqual(sig(doc));
  });

  it('picks the default parent room from the selection, then the first room or block root', () => {
    expect(focusedRoomId(doc, 'room-b-pedestal')).toBe('room-b-shrine');
    expect(focusedRoomId(doc, 'room-a-start')).toBe('room-a-entry');
    expect(focusedRoomId(doc, 'hall-archway')).toBe('room-a-entry');
    expect(focusedRoomId(doc, null)).toBe('room-a-entry');
    expect(focusedRoomId({ ...doc, nodes: {}, rootOrder: [], children: {} }, null)).toBeNull();
  });
});
