import { describe, expect, it } from 'vitest';
import { listKeyUses, validatePlayability } from '../src/index.ts';
import { addNode, emptyDoc } from './support/simDoc.ts';

function doc() {
  const d = emptyDoc();
  addNode(d, 'gate', [0, 0, 0], [{ kind: 'portalLink', targetStageId: 'b', portalKind: 'gate', lockKeyId: 'nokey' }]);
  addNode(d, 'sage', [0, 0, 0], [{ kind: 'flat', textureArchive: 184, textureRecord: 0, npcProfile: { name: 'Sage', lines: [], dialogueNodes: [{ id: 'n', text: 'Hm', choices: [{ label: 'Show', whenKeyId: 'ghost' }, { label: 'Ask', whenKeyId: 'ghost', grantKeyId: 'seal' }] }] } }]);
  return d;
}

describe('key producers and consumers', () => {
  it('reports keys that only a dialogue choice requires, once per node', () => {
    const issues = validatePlayability(doc()).issues.filter((i) => i.includes('cannot be legally obtained'));
    expect(issues).toEqual([
      "Required key 'nokey' on 'gate' cannot be legally obtained.",
      "Required key 'ghost' on 'Sage' cannot be legally obtained.",
    ]);
  });

  it('lists every use in one place', () => {
    const uses = listKeyUses(doc());
    expect(uses.consumers.map((u) => [u.nodeId, u.keyId])).toEqual([['gate', 'nokey'], ['sage', 'ghost'], ['sage', 'ghost']]);
    expect(uses.producers).toEqual([{ nodeId: 'sage', who: 'Sage', keyId: 'seal', gateKeyId: 'ghost' }]);
  });
});
