import { listAllNodes, viewStage, type AstrolabeDocument, type AstrolabeProjectV4 } from '@astrolabe/core';

export interface KeyUse {
  nodeId: string;
  /** The name playability messages use for the node or its component. */
  who: string;
  keyId: string;
  /** For a producer, the key needed before it gives keyId. */
  gateKeyId?: string;
  /** Scenario beats, which dungeon-only projects ignore. */
  fromBeat?: boolean;
}

/** Every component that grants or requires a key, in node order. */
export function listKeyUses(doc: AstrolabeDocument): { producers: KeyUse[]; consumers: KeyUse[] } {
  const producers: KeyUse[] = [];
  const consumers: KeyUse[] = [];
  for (const n of listAllNodes(doc)) {
    for (const c of n.components) {
      const produce = (who: string, key: string | undefined, gate?: string): void => {
        const keyId = key?.trim();
        const gateKeyId = gate?.trim();
        if (keyId) producers.push({ nodeId: n.id, who, keyId, ...(gateKeyId ? { gateKeyId } : {}) });
      };
      const consume = (who: string, key: string | undefined, fromBeat?: boolean): void => {
        const keyId = key?.trim();
        if (keyId) consumers.push({ nodeId: n.id, who, keyId, ...(fromBeat ? { fromBeat } : {}) });
      };
      if (c.kind === 'loot') {
        produce(c.containerName, c.grantsKeyId, c.keyId);
        consume(c.containerName, c.keyId);
      } else if (c.kind === 'encounter') {
        produce(c.displayName ?? c.enemyName, c.dropsKeyId);
      } else if (c.kind === 'scriptRule') {
        for (const a of c.actions) if (a.type === 'grantKey') produce(n.name, a.value, c.conditionKeyId);
        consume(n.name, c.conditionKeyId);
      } else if (c.kind === 'flat') {
        for (const dn of c.npcProfile?.dialogueNodes ?? []) {
          for (const ch of dn.choices) {
            produce(c.npcProfile!.name, ch.grantKeyId, ch.whenKeyId);
            consume(c.npcProfile!.name, ch.whenKeyId);
          }
        }
        consume(c.npcProfile?.shopProfile?.shopName ?? c.npcProfile?.name ?? n.name, c.npcProfile?.shopProfile?.unlockKeyId);
      } else if (c.kind === 'scenarioBeat') {
        consume(c.title, c.requiredKeyId, true);
      } else if (c.kind === 'portalLink') {
        consume(n.name, c.lockKeyId);
      }
    }
  }
  return { producers, consumers };
}

/** Key ids a stage can grant through loot, encounter drops, script rules, or dialogue choices. */
export function listGrantedKeyIds(doc: AstrolabeDocument): Set<string> {
  return new Set(listKeyUses(doc).producers.map((p) => p.keyId));
}

/** Key ids granted by every stage except stageId, for cross-stage key checks. */
export function grantedKeysInOtherStages(project: AstrolabeProjectV4, stageId: string): Set<string> {
  const out = new Set<string>();
  for (const id of Object.keys(project.stages)) {
    if (id === stageId) continue;
    for (const k of listGrantedKeyIds(viewStage(project, id))) out.add(k);
  }
  return out;
}
