import type { ClassicBsa, ProjectStore, DocNode, Vec3 } from '@astrolabe/core';
import type { AstrolabeKitV1 } from '@astrolabe/spatial';
import type { CompileResult, TargetId } from '@astrolabe/targets';
import type { Arch3dMeshGetter } from './spatialTools.ts';

/** Narrow host contract shared by extracted MCP authoring tool modules. */
export interface AuthoringToolHost {
  readonly projectStore: ProjectStore;
  readonly blocksBsa: ClassicBsa | null;
  readonly getArch3dMesh?: Arch3dMeshGetter;
  readonly savedKits?: Map<string, AstrolabeKitV1>;
  nextId(prefix: string): string;
  nextIdIn(nodes: Record<string, DocNode>, prefix: string): string;
  getNode(nodeId: string): DocNode;
  requireVec3(raw: unknown, label: string, positive?: boolean): Vec3;
  compileActive(target: TargetId): Promise<CompileResult>;
  getTarget(target?: string): TargetId;
  callTool(name: string, args?: Record<string, unknown>): Promise<unknown>;
  createStagedEngine(): {
    readonly projectStore: ProjectStore;
    readonly savedKits?: Map<string, AstrolabeKitV1>;
    uid?: number;
    callTool(name: string, args?: Record<string, unknown>): Promise<unknown>;
  };
  syncStagedUid?(staged: { uid?: number }): void;
}
