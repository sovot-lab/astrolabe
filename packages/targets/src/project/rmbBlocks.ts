import type { AstrolabeDocument, AstrolabeProjectV4, DocComponent, DocNode } from '@astrolabe/core';
import { jsonFile, makeDiag } from '../sharedPasses.ts';
import type { CompiledOutputFile, CompileOptions, ConservationLedgerEntry, DiagnosticItem } from '../types.ts';
import { applyExteriorEdits, applyInteriorEdits, hidden, rmbPin, rmbPlacements, type RmbJson, type RmbPlacement } from './rmbEdits.ts';

interface RmbExportContext {
  doc: AstrolabeDocument;
  project?: AstrolabeProjectV4;
  stageId?: string;
  options?: CompileOptions;
  /** Diagnostic prefix, such as DFU. */
  code: string;
  /** Folder of the block files; the games find a block by name in WorldData. */
  dir: string;
  ledger: ConservationLedgerEntry[];
  diagnostics: DiagnosticItem[];
}

const RECORD_KINDS: ReadonlySet<DocComponent['kind']> = new Set<DocComponent['kind']>(['archRef', 'flat', 'classicPin', 'rmbBlockRef']);
const PLAIN_KINDS: ReadonlySet<DocComponent['kind']> = new Set<DocComponent['kind']>(['spawn', 'exit', 'portalLink', 'poimMesh', 'waypointPath', 'scriptRule', 'scenarioBeat', 'ambientSound']);

/** Writes the .RMB.json blocks a project was built from, with the edits of every stage that shows them. */
export class RmbBlockExport {
  private readonly owners = new Map<string, RmbPlacement>();
  private readonly placements: RmbPlacement[];
  private readonly built = new Map<string, RmbJson | null>();
  private readonly warned = new Set<string>();

  constructor(private readonly ctx: RmbExportContext) {
    const { doc, project, stageId } = ctx;
    const current = { id: stageId ?? '', name: doc.stage.name, kind: project?.stages[stageId ?? '']?.kind, nodes: doc.nodes };
    const here = rmbPlacements(current);
    const others = (project?.stageOrder ?? []).filter((id) => id !== stageId).flatMap((id) => rmbPlacements(project!.stages[id]!));
    const order = project?.stageOrder ?? [];
    this.placements = [...here, ...others].sort((a, b) => order.indexOf(a.stage.id) - order.indexOf(b.stage.id));
    for (const p of here) {
      for (const node of p.owned) this.owners.set(node.id, p);
      this.build(p);
    }
  }

  private pathOf(p: RmbPlacement): string {
    return `${this.ctx.dir}${p.blockName}.json`;
  }

  private warn(p: RmbPlacement, node: DocNode, code: string, message: string, once = code): void {
    if (this.warned.has(once)) return;
    this.warned.add(once);
    this.ctx.diagnostics.push(makeDiag('warn', node, -1, 'adapted', `${this.ctx.code}_${code}`, message));
  }

  private build(p: RmbPlacement): void {
    const name = p.blockName;
    if (this.built.has(name)) return;
    const first = this.placements.find((q) => q.blockName === name)!;
    const bytes = this.ctx.options?.getBlob?.(first.key);
    if (!bytes) {
      this.built.set(name, null);
      this.ctx.diagnostics.push(makeDiag('error', p.root, -1, 'unsupported', `${this.ctx.code}_RMB_SOURCE_MISSING`, `The stored data of ${name} is missing from this project, so the block is not exported. Import its .RMB.json file again.`));
      return;
    }
    const json = JSON.parse(new TextDecoder().decode(bytes)) as RmbJson;
    const uses = this.placements.filter((q) => q.blockName === name && q.key === first.key);
    if (this.placements.some((q) => q.blockName === name && q.key !== first.key)) {
      this.warn(p, p.root, 'RMB_NAME_SHARED', `The project holds two different blocks named ${name}. The games have one file per name, so only the first one is exported.`, `name:${name}`);
    }
    // Interiors go first: they use the building order of the file, which exterior edits can change.
    const interiors = [...new Set(uses.flatMap((q) => (q.building === undefined ? [] : [q.building])))];
    for (const bi of interiors) this.applyUses(p, json, uses.filter((q) => q.building === bi), applyInteriorEdits);
    this.applyUses(p, json, uses.filter((q) => q.building === undefined), applyExteriorEdits);
    this.built.set(name, json);
    if (this.ctx.options?.blocksBsa?.findByName(name) !== undefined) {
      this.warn(p, p.root, 'RMB_REPLACES_CLASSIC', `The games have a block named ${name}. The exported file replaces it everywhere it is used.`, `classic:${name}`);
    }
  }

  private applyUses(p: RmbPlacement, json: RmbJson, uses: readonly RmbPlacement[], apply: (block: RmbJson, use: RmbPlacement) => void): void {
    if (uses.length === 0) return;
    const others = uses.slice(1).map((use) => {
      const copy = structuredClone(json);
      apply(copy.RmbBlock, use);
      return JSON.stringify(copy);
    });
    apply(json.RmbBlock, uses[0]!);
    const text = JSON.stringify(json);
    if (others.some((o) => o !== text)) {
      const what = uses[0]!.building === undefined ? 'placements' : `interiors of building #${uses[0]!.building}`;
      this.warn(p, p.root, 'RMB_EDITS_DIFFER', `${p.blockName} has several ${what} with different edits. The games have one file per block, so only the edits in '${uses[0]!.stage.name}' are exported.`, `differ:${p.blockName}:${what}`);
    }
  }

  /** Writes the ledger row of a component the block file carries. Returns false when the normal export must handle it. */
  lower(node: DocNode, componentIndex: number, component: DocComponent | null | undefined): boolean {
    const p = this.owners.get(node.id);
    const pin = rmbPin(node);
    if (!component) return false;
    const row = (disposition: ConservationLedgerEntry['disposition'], reason: string, outputPaths: string[]): true => {
      this.ctx.ledger.push({ nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind, disposition, reason, outputPaths });
      return true;
    };
    if (!p) {
      return pin && component.kind === 'classicPin' ? row('adapted', `Copied out of ${pin.blockName}, so it is exported as an object of its own.`, []) : false;
    }
    if (!RECORD_KINDS.has(component.kind)) {
      if (!PLAIN_KINDS.has(component.kind)) {
        this.warn(p, node, 'RMB_OBJECT_IN_DUNGEON', `An exterior block file holds only models, sprites, people, and doors. The ${component.kind} on '${node.name}' goes to the dungeon block instead.`, `dungeon:${node.id}`);
      }
      return false;
    }
    const path = this.pathOf(p);
    if (!this.built.get(p.blockName)) return row('unsupported', `The stored data of ${p.blockName} is missing, so nothing in it is exported.`, []);
    if (component.kind === 'rmbBlockRef') {
      if (this.ctx.doc.stage.entranceBlock?.toUpperCase() === p.blockName) return row('native', `${p.blockName} is exported to ${path} and used by the location.`, [path]);
      this.warn(p, node, 'RMB_BLOCK_NOT_PLACED', `${p.blockName} is exported to ${path}, but the location only uses its entrance block (${this.ctx.doc.stage.entranceBlock || 'none'}). Set ${p.blockName} as the entrance block, or add it to a location yourself.`, `placed:${node.id}`);
      return row('adapted', `${p.blockName} is exported to ${path}; the location does not place it.`, [path]);
    }
    if (hidden(node)) return row('native', `Left out of ${path}, because the object is hidden.`, [path]);
    const profile = component.kind === 'flat' ? component.npcProfile : undefined;
    if (profile && (profile.lines.length > 0 || profile.dialogueNodes?.length || profile.conditionalLines?.length || profile.routeNodeId)) {
      this.warn(p, node, 'RMB_NPC_LINES_NOT_EXPORTED', `'${node.name}' is exported in ${path} without its custom lines, because a block file has no place for them.`, `npc:${node.id}`);
      return row('adapted', `Person written to ${path} without custom lines.`, [path]);
    }
    return row('native', `Written to ${path}.`, [path]);
  }

  files(): CompiledOutputFile[] {
    return [...this.built].flatMap(([name, json]) => (json ? [jsonFile(`${this.ctx.dir}${name}.json`, json)] : []));
  }
}
