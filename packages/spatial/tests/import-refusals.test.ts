import { describe, expect, it } from 'vitest';
import { buildInsertNodesFromWorldDataJson, createDocumentFromWorldDataJson, parseObjToPoim } from '../src/index.ts';

const half = () => ({ Block3dObjectRecords: [], BlockFlatObjectRecords: [], BlockSection3Records: [], BlockPeopleRecords: [], BlockDoorRecords: [] });
const rmb = () => ({
  Name: 'MYTOWN01.RMB',
  RmbBlock: {
    FldHeader: {},
    SubRecords: [{ XPos: 400, ZPos: 800, YRotation: 0, Exterior: half(), Interior: half() }] as unknown[],
    Misc3dObjectRecords: [{ ModelIdNum: 730, XPos: 0, YPos: 0, ZPos: 0, YRotation: 0 }] as unknown[],
    MiscFlatObjectRecords: [] as unknown[],
  },
});
const rdb = () => ({ Name: 'CUST0001.RDB', RdbBlock: { ModelReferenceList: [] as unknown[], ObjectRootList: [{ RdbObjects: null }] as unknown[] } });

const open = (raw: unknown, name: string) => () => createDocumentFromWorldDataJson(raw, name);
const insert = (raw: unknown, name: string) => () => buildInsertNodesFromWorldDataJson(raw, name, createDocumentFromWorldDataJson(rdb(), 'A.RDB.json').doc);

describe('block JSON without its block lists', () => {
  it('is refused with the missing list named', () => {
    for (const run of [open, insert]) {
      expect(run({ a: 1 }, 'WRONG.RDB.json')).toThrow(/ModelReferenceList/);
      expect(run({ a: 1 }, 'WRONG.RMB.json')).toThrow(/SubRecords/);
      expect(run({ RdbBlock: { ModelReferenceList: [] } }, 'X.RDB.json')).toThrow(/ObjectRootList/);
      const noMisc = rmb();
      delete (noMisc.RmbBlock as Partial<ReturnType<typeof rmb>['RmbBlock']>).MiscFlatObjectRecords;
      expect(run(noMisc, 'X.RMB.json')).toThrow(/MiscFlatObjectRecords/);
    }
  });

  it('is refused when a list holds a gap or a value that is not a record', () => {
    const gap = rdb();
    gap.RdbBlock.ObjectRootList = new Array(2);
    expect(open(gap, 'X.RDB.json')).toThrow(/ObjectRootList/);
    for (const key of ['SubRecords', 'Misc3dObjectRecords', 'MiscFlatObjectRecords'] as const) {
      const bad = rmb();
      bad.RmbBlock[key] = new Array(1);
      expect(open(bad, 'X.RMB.json'), key).toThrow(new RegExp(key));
    }
    const nested = rmb();
    nested.RmbBlock.SubRecords = [{ Exterior: { BlockFlatObjectRecords: [null] } }];
    expect(open(nested, 'X.RMB.json')).toThrow(/BlockFlatObjectRecords/);
  });

  it('never puts a number that is not finite into the document', () => {
    const huge = rmb();
    huge.RmbBlock.SubRecords = [{ XPos: 400, ZPos: 800, YRotation: 1e308, Exterior: half(), Interior: half() }];
    const bad: string[] = [];
    const walk = (v: unknown, path: string): void => {
      if (typeof v === 'number') { if (!Number.isFinite(v)) bad.push(path); }
      else if (v && typeof v === 'object' && !ArrayBuffer.isView(v)) for (const [k, child] of Object.entries(v)) walk(child, `${path}/${k}`);
    };
    walk(createDocumentFromWorldDataJson(huge, 'X.RMB.json').doc, '');
    expect(bad).toEqual([]);
  });

  it('still opens complete blocks', () => {
    expect(createDocumentFromWorldDataJson(rdb(), 'A.RDB.json').kind).toBe('rdb');
    expect(createDocumentFromWorldDataJson(rmb(), 'B.RMB.json').kind).toBe('rmb');
  });
});

describe('OBJ values that are not finite numbers', () => {
  const tri = 'v 0 0 0\nv 1 0 0\nv 0 1 0\n';
  it('are refused with the line named', () => {
    expect(() => parseObjToPoim('v a b c\nv 1 0 0\nv 0 1 0\nf 1 2 3\n')).toThrow(/line 1/);
    expect(() => parseObjToPoim(`v 1e999 0 0\n${tri}f 1 2 3\n`)).toThrow(/line 1/);
    expect(() => parseObjToPoim(`${tri}vn 0 x 0\nf 1 2 3\n`)).toThrow(/line 4/);
    expect(() => parseObjToPoim(`${tri}vt 0 1e999\nf 1 2 3\n`)).toThrow(/line 4/);
  });
});
