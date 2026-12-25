import {
  mulMat3,
  rotX,
  rotY,
  rotZ,
  type ActionLinkComponent,
  type AstrolabeDocument,
  type Vec3,
} from '@astrolabe/core';
import {
  computeActionPreviewPose,
  computeActionTargetRotationRad,
  computeSignedActionOffset,
  isRotateActionFlag,
} from '@astrolabe/simulation';

export const IDENTITY_MAT3 = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
const LEVER_PREVIEW_DIP: Vec3 = [0, -0.35, 0];

export interface ActionPreviewGhost {
  offset: Vec3;
  rotationRad: Vec3;
  pivot: Vec3;
  isRotation: boolean;
}

export interface ActionPreviewTransforms {
  offsets: Map<string, Vec3>;
  rotations: Map<string, Vec3>;
  dynamicNodeIds: Set<string>;
  ghosts: Map<string, ActionPreviewGhost>;
}

export function isNonZeroVec3(v: Vec3 | undefined): v is Vec3 {
  if (!v) return false;
  return Math.abs(v[0]) > 1e-5 || Math.abs(v[1]) > 1e-5 || Math.abs(v[2]) > 1e-5;
}

/** Converts Euler radians (Ry * Rx * Rz) into a column-major WebGL mat3. */
export function eulerRadToMat3(rot: Vec3): Float32Array {
  if (!isNonZeroVec3(rot)) return IDENTITY_MAT3;
  const m = mulMat3(mulMat3(rotY(rot[1]), rotX(rot[0])), rotZ(rot[2]));
  return new Float32Array([m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]);
}

export function describeActionPreviewMotion(al: ActionLinkComponent): string {
  if (al.actionFlag === 0x0e) return 'Teleport';
  if (isRotateActionFlag(al.actionFlag)) {
    const [rx, ry, rz] = computeActionTargetRotationRad(al);
    const axis = Math.abs(rx) >= Math.abs(ry) && Math.abs(rx) >= Math.abs(rz)
      ? { label: 'X', rad: rx }
      : Math.abs(ry) >= Math.abs(rz)
        ? { label: 'Y', rad: ry }
        : { label: 'Z', rad: rz };
    const deg = Math.round((axis.rad * 180) / Math.PI);
    return `Rotate ${deg >= 0 ? '+' : ''}${deg}° ${axis.label}`;
  }
  const [ox, oy, oz] = computeSignedActionOffset(al);
  if (!isNonZeroVec3([ox, oy, oz])) return 'No motion';
  const axis = Math.abs(ox) >= Math.abs(oy) && Math.abs(ox) >= Math.abs(oz)
    ? { label: 'X', m: ox }
    : Math.abs(oy) >= Math.abs(oz)
      ? { label: 'Y', m: oy }
      : { label: 'Z', m: oz };
  return `Slide ${axis.m >= 0 ? '+' : ''}${axis.m.toFixed(1)}m ${axis.label}`;
}

export interface ActionPreviewBinding {
  nodeId: string;
  al: ActionLinkComponent;
  isSourceLever: boolean;
}

export function resolveActionPreviewTargets(
  doc: AstrolabeDocument,
  actionNodeId: string,
): ActionPreviewBinding[] {
  const node = doc.nodes[actionNodeId];
  if (!node) return [];
  const al = node.components.find((c): c is ActionLinkComponent => c.kind === 'actionLink');
  if (!al || al.actionFlag === 0x0e) return [];

  const target = al.targetNodeId && al.targetNodeId !== node.id ? doc.nodes[al.targetNodeId] : undefined;
  if (target) {
    const targetAl = target.components.find((c): c is ActionLinkComponent => c.kind === 'actionLink');
    const driving = targetAl && targetAl.actionFlag !== 0x0e ? targetAl : al;
    return [
      { nodeId: node.id, al, isSourceLever: true },
      { nodeId: target.id, al: driving, isSourceLever: false },
    ];
  }
  return [{ nodeId: node.id, al, isSourceLever: false }];
}

/** Orbit-only ActionLink scrubber state; never mutates the saved document or undo stack. */
export class ActionPreviewController {
  private readonly progressByNodeId = new Map<string, number>();

  getProgress(nodeId: string): number {
    return this.progressByNodeId.get(nodeId) ?? 0;
  }

  setProgress(nodeId: string, progress01: number): number {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(progress01) ? progress01 : 0));
    if (clamped <= 1e-4) this.progressByNodeId.delete(nodeId);
    else this.progressByNodeId.set(nodeId, clamped);
    return clamped;
  }

  toggleOpenClosed(nodeId: string): number {
    const next = this.getProgress(nodeId) >= 0.5 ? 0 : 1;
    return this.setProgress(nodeId, next);
  }

  clear(): void {
    this.progressByNodeId.clear();
  }

  hasActivePreviews(): boolean {
    return this.progressByNodeId.size > 0;
  }

  entries(): ReadonlyMap<string, number> {
    return this.progressByNodeId;
  }
}

export function collectActionPreviewTransforms(
  doc: AstrolabeDocument,
  progressByNodeId: ReadonlyMap<string, number>,
  selectedNodeId: string | null,
): ActionPreviewTransforms {
  const offsets = new Map<string, Vec3>();
  const rotations = new Map<string, Vec3>();
  const dynamicNodeIds = new Set<string>();
  const ghosts = new Map<string, ActionPreviewGhost>();

  for (const [ownerId, progress] of progressByNodeId) {
    if (progress <= 1e-4) continue;
    const bindings = resolveActionPreviewTargets(doc, ownerId);
    for (const b of bindings) {
      dynamicNodeIds.add(b.nodeId);
      if (b.isSourceLever) {
        offsets.set(b.nodeId, [
          LEVER_PREVIEW_DIP[0] * progress,
          LEVER_PREVIEW_DIP[1] * progress,
          LEVER_PREVIEW_DIP[2] * progress,
        ]);
        continue;
      }
      const pose = computeActionPreviewPose(b.al, progress);
      if (pose.isRotation) rotations.set(b.nodeId, pose.rotationRad);
      else offsets.set(b.nodeId, pose.offset);
    }
  }

  if (selectedNodeId) {
    const bindings = resolveActionPreviewTargets(doc, selectedNodeId);
    for (const b of bindings) {
      dynamicNodeIds.add(b.nodeId);
      if (b.isSourceLever) continue;
      const targetNode = doc.nodes[b.nodeId];
      if (!targetNode) continue;
      const fullPose = computeActionPreviewPose(b.al, 1);
      if (isNonZeroVec3(fullPose.offset) || isNonZeroVec3(fullPose.rotationRad)) {
        ghosts.set(b.nodeId, {
          offset: fullPose.offset,
          rotationRad: fullPose.rotationRad,
          pivot: [targetNode.t[0], targetNode.t[1], targetNode.t[2]],
          isRotation: fullPose.isRotation,
        });
      }
    }
  }

  return { offsets, rotations, dynamicNodeIds, ghosts };
}
