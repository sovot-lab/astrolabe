import {
  assertNever,
  type DocNode,
  type PoimMeshComponent,
  type PortalLinkComponent,
  type RmbBlockRefComponent,
} from '@astrolabe/core';
import { jsonFile, makeDiag } from './sharedPasses.ts';
import type { CompiledOutputFile, ConservationLedgerEntry, DiagnosticItem } from './types.ts';

export type StageLinkComponent = RmbBlockRefComponent | PortalLinkComponent | PoimMeshComponent;

/** Collects stage-scope components that no single-stage classic output can place natively. */
export class StageLinkSidecar {
  private readonly exteriorBlocks: Array<Record<string, unknown>> = [];
  private readonly portals: Array<Record<string, unknown>> = [];
  private readonly meshAssets: Array<Record<string, unknown>> = [];

  constructor(
    readonly path: string,
    private readonly runtimeLabel: string,
    private readonly codePrefix: string,
    private readonly meshAssetsByHash: boolean,
  ) {}

  lower(
    node: DocNode,
    componentIndex: number,
    component: StageLinkComponent,
    ledger: ConservationLedgerEntry[],
    diagnostics: DiagnosticItem[],
  ): void {
    const base = { nodeId: node.id, nodeName: node.name, componentIndex, componentKind: component.kind };
    switch (component.kind) {
      case 'rmbBlockRef': {
        // A negative archive index marks a block that came from an .RMB.json file.
        const imported = component.bsaIndex < 0;
        if (imported) {
          diagnostics.push(makeDiag('warn', node, componentIndex, 'adapted', `${this.codePrefix}_RMB_JSON_NOT_SHIPPED`, `${component.blockName} was imported from an .RMB.json file by an older version that did not keep the block. Import the file again to export it.`));
        }
        this.exteriorBlocks.push({
          nodeId: node.id, blockName: component.blockName, bsaIndex: component.bsaIndex,
          gridX: component.gridX, gridZ: component.gridZ, t: node.t, r: node.r,
        });
        ledger.push({
          ...base, disposition: 'adapted', runtimeRequired: true, outputPaths: [this.path],
          reason: `RMB exterior block ${component.blockName} at grid (${component.gridX}, ${component.gridZ}) recorded in ${this.path}; ${imported ? 'the imported block data is not shipped' : `${this.runtimeLabel} places the vanilla block at runtime`}.`,
        });
        return;
      }
      case 'portalLink':
        this.portals.push({
          nodeId: node.id, portalKind: component.portalKind, targetStageId: component.targetStageId,
          targetSpawnTag: component.targetSpawnTag ?? null, bidirectional: component.bidirectional ?? false,
          lockKeyId: component.lockKeyId ?? null, buildingIndex: component.buildingIndex ?? null, t: node.t,
        });
        ledger.push({
          ...base, disposition: 'adapted', runtimeRequired: true, outputPaths: [this.path],
          reason: `${component.portalKind} portal to stage '${component.targetStageId}' recorded in ${this.path}; stage transitions need ${this.runtimeLabel} runtime support.`,
        });
        return;
      case 'poimMesh':
        if (!this.meshAssetsByHash) {
          diagnostics.push(makeDiag('warn', node, componentIndex, 'unsupported', `${this.codePrefix}_POIM_MESH_UNSUPPORTED`, `Imported mesh asset ${component.assetHash.slice(0, 12)} on '${node.name}' has no ${this.runtimeLabel} export path; swap it for ARCH3D or prim geometry.`));
          ledger.push({ ...base, disposition: 'unsupported', outputPaths: [], reason: `Imported mesh asset ${component.assetHash} is not exported for ${this.runtimeLabel}.` });
          return;
        }
        this.meshAssets.push({
          nodeId: node.id, assetHash: component.assetHash, physicsShape: component.physicsShape,
          doubleSided: component.doubleSided ?? false, t: node.t, r: node.r, s: node.s,
        });
        ledger.push({
          ...base, disposition: 'adapted', runtimeRequired: true, outputPaths: [this.path],
          reason: `Imported mesh asset ${component.assetHash} referenced by hash in ${this.path}; the runtime loads its bytes from the .astrolabe archive.`,
        });
        return;
      default:
        assertNever(component, 'stage link component');
    }
  }

  file(): CompiledOutputFile | null {
    if (this.exteriorBlocks.length + this.portals.length + this.meshAssets.length === 0) return null;
    return jsonFile(this.path, {
      format: 'astrolabe-stage-links/1',
      exteriorBlocks: this.exteriorBlocks,
      portals: this.portals,
      meshAssets: this.meshAssets,
    });
  }
}
