import {
  degToFileRot,
  listAllNodes,
  setNodeRotation,
  type DocNode,
  type Vec3,
} from '@astrolabe/core';
import {
  evaluateSnapPlacement,
  findNearestMagneticSnap,
  getModularPieceByModelId,
  listModularPieces,
  listOpenArchSockets,
  pickSealCapPiece,
  rotatePointY,
  type Aabb3,
  type MagneticSnapMatch,
  type ModularKitId,
  type ModularPieceDef,
  type WorldOpenSocket,
} from '@astrolabe/spatial';
import type { StudioPanelHost } from '../panels/types.ts';
import type { BlueprintGhostState } from '../render/blueprintGhost.ts';

export interface EasyBuildEvaluation {
  piece: ModularPieceDef;
  isStarter: boolean;
  valid: boolean;
  collides: boolean;
  collidingNodeIds: string[];
  t: Vec3;
  rDeg: Vec3;
  yawDeg: number;
  attachSocketIndex: number;
  worldBounds: Aabb3;
  outgoingSockets: Array<{ worldPos: Vec3; facing: 'N' | 'S' | 'E' | 'W' }>;
}

export interface EasyBuildAgentSettings {
  enabled?: boolean;
  kit?: ModularKitId;
  styleLock?: boolean;
  previewModelId?: number | null;
  hoveredModelId?: number | null;
  activeSocketId?: string | null;
  attachSocketIndex?: number;
  autoLight?: boolean;
  allowOverlap?: boolean;
}

const STARTER_POS: Vec3 = [16.0, 0, 12.8];

export class EasyBuildController {
  private readonly host: StudioPanelHost;
  kit: ModularKitId = 'crypt';
  styleLock = true;
  activeSocketId: string | null = null;
  previewModelId = 67014;
  hoveredModelId: number | null = null;
  attachSocketIndex = 0;
  autoLight = false;
  allowOverlap = false;
  openSockets: WorldOpenSocket[] = [];

  private steps: Array<{ prevActiveSocketId: string | null; entry: object | null }> = [];
  private magneticModelId: number | null = null;
  private magneticCursorPos: Vec3 | null = null;
  private magneticMatch: MagneticSnapMatch | null = null;
  private uid = 1;

  constructor(host: StudioPanelHost) {
    this.host = host;
  }

  /** Easy Build is one exclusive editor interaction mode owned by the session store. */
  get enabled(): boolean {
    return this.host.session.is('easyBuild');
  }

  set enabled(on: boolean) {
    if (on) {
      if (!this.enabled) this.host.session.setMode({ kind: 'easyBuild' });
    } else {
      this.host.session.leaveMode('easyBuild');
    }
  }

  private nextId(prefix: string): string {
    const nodes = this.host.store.activeDoc.nodes;
    let id = `${prefix}-${this.uid++}`;
    while (Object.hasOwn(nodes, id)) {
      id = `${prefix}-${this.uid++}`;
    }
    return id;
  }

  defaultModelForKit(kit: ModularKitId, isBlank: boolean): number {
    if (kit === 'halls') return isBlank ? 61013 : 61003;
    if (kit === 'cavern') return isBlank ? 63003 : 63000;
    if (kit === 'doors') return 55005;
    if (kit === 'exterior') return isBlank ? 43800 : 445;
    return isBlank ? 67014 : 67000;
  }

  activeModelId(): number {
    return this.hoveredModelId ?? this.previewModelId;
  }

  hasMagneticPlacement(): boolean {
    return this.magneticModelId !== null;
  }

  isBlankCanvas(): boolean {
    const nodes = listAllNodes(this.host.store.activeDoc);
    return (
      this.openSockets.length === 0 &&
      !nodes.some((n) => n.kind === 'room' || n.components.some((c) => c.kind === 'archRef'))
    );
  }

  getActiveSocket(): WorldOpenSocket | null {
    if (this.openSockets.length === 0) return null;
    return this.openSockets.find((s) => s.socketId === this.activeSocketId) ?? this.openSockets[0] ?? null;
  }

  toggle(force?: boolean): void {
    const next = force !== undefined ? force : !this.enabled;
    if (next === this.enabled) return;
    this.enabled = next;
    if (this.enabled) {
      this.clearMagneticPlacement();
      const blank = this.isBlankCanvas();
      const curPiece = getModularPieceByModelId(this.previewModelId);
      const inKit = listModularPieces(this.kit, true).some((p) => p.modelId === this.previewModelId);
      if (!curPiece || !inKit) {
        this.previewModelId = this.defaultModelForKit(this.kit, blank);
      } else if (blank && curPiece.role === 'straight') {
        this.previewModelId = this.defaultModelForKit(this.kit, true);
      } else if (!blank && curPiece.role === 'cap' && listOpenArchSockets(this.host.store.activeDoc).length > 0) {
        this.previewModelId = this.defaultModelForKit(this.kit, false);
      }
    } else {
      this.hoveredModelId = null;
    }
    this.refresh();
    this.host.syncUi();
    this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
  }

  setKit(kit: ModularKitId): void {
    this.kit = kit;
    this.hoveredModelId = null;
    this.attachSocketIndex = 0;
    const pieces = listModularPieces(kit, true);
    if (!pieces.some((p) => p.modelId === this.previewModelId)) {
      this.previewModelId = this.defaultModelForKit(kit, this.isBlankCanvas());
    }
    this.refresh();
    this.host.syncUi();
    this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
  }

  setStyleLock(locked: boolean): void {
    this.styleLock = locked;
    const sock = this.getActiveSocket();
    if (locked && sock && this.kit !== 'doors' && sock.kit !== this.kit) {
      this.setKit(sock.kit);
      return;
    }
    this.refresh();
    this.host.syncUi();
    this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
  }

  selectSocket(socketId: string): void {
    this.openSockets = listOpenArchSockets(this.host.store.activeDoc);
    const sock = this.openSockets.find((s) => s.socketId === socketId);
    if (!sock) return;
    this.activeSocketId = sock.socketId;
    this.attachSocketIndex = 0;
    if (this.styleLock && this.kit !== 'doors' && sock.kit !== this.kit) {
      this.kit = sock.kit;
      const pieces = listModularPieces(this.kit, true);
      if (!pieces.some((p) => p.modelId === this.previewModelId)) {
        this.previewModelId = this.defaultModelForKit(this.kit, false);
      }
    }
    this.host.renderer.camera.target = [
      sock.worldPos[0],
      Math.max(0.6, sock.worldPos[1] + 0.8),
      sock.worldPos[2],
    ];
    this.refresh();
    this.host.syncUi();
    this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
  }

  setPreviewModel(modelId: number): void {
    const piece = getModularPieceByModelId(modelId);
    if (!piece) return;
    this.previewModelId = modelId;
    this.hoveredModelId = null;
    this.attachSocketIndex = 0;
    if (!this.styleLock && piece.kit !== this.kit) {
      this.kit = piece.kit;
    }
    this.refresh();
    this.host.syncUi();
    this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
  }

  setHoveredModel(modelId: number | null): void {
    if (this.hoveredModelId === modelId) return;
    this.hoveredModelId = modelId;
    this.refresh();
    this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
  }

  cycleAttachSocket(): void {
    if (this.magneticModelId !== null) {
      const magPiece = getModularPieceByModelId(this.magneticModelId);
      const count = Math.max(1, magPiece?.sockets.length ?? 1);
      this.attachSocketIndex = (this.attachSocketIndex + 1) % count;
      if (this.magneticCursorPos) {
        this.updateMagneticHover(this.magneticCursorPos);
      } else {
        this.refresh();
        this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
      }
      this.host.showToast(`Flipped attach socket (${this.attachSocketIndex + 1}/${count})`);
      return;
    }
    const piece = getModularPieceByModelId(this.activeModelId());
    const count = Math.max(1, piece?.sockets.length ?? 1);
    this.attachSocketIndex = (this.attachSocketIndex + 1) % count;
    this.refresh();
    this.host.syncUi();
    this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
    this.host.showToast(`Flipped attach socket (${this.attachSocketIndex + 1}/${count})`);
  }

  evaluatePiece(modelId: number, attachIdx = this.attachSocketIndex): EasyBuildEvaluation | null {
    const piece = getModularPieceByModelId(modelId);
    if (!piece) return null;
    const doc = this.host.store.activeDoc;
    const sockets = this.openSockets.length > 0 ? this.openSockets : listOpenArchSockets(doc);
    const active = sockets.find((s) => s.socketId === this.activeSocketId) ?? sockets[0] ?? null;

    if (this.isBlankCanvas() && !active) {
      return {
        piece,
        isStarter: true,
        valid: true,
        collides: false,
        collidingNodeIds: [],
        t: [...STARTER_POS],
        rDeg: [0, 0, 0],
        yawDeg: 0,
        attachSocketIndex: 0,
        worldBounds: {
          min: [
            STARTER_POS[0] + piece.bounds.min[0],
            STARTER_POS[1] + piece.bounds.min[1],
            STARTER_POS[2] + piece.bounds.min[2],
          ],
          max: [
            STARTER_POS[0] + piece.bounds.max[0],
            STARTER_POS[1] + piece.bounds.max[1],
            STARTER_POS[2] + piece.bounds.max[2],
          ],
        },
        outgoingSockets: piece.sockets.map((s) => ({
          worldPos: [
            Number((STARTER_POS[0] + s.localPos[0]).toFixed(3)),
            Number((STARTER_POS[1] + s.localPos[1]).toFixed(3)),
            Number((STARTER_POS[2] + s.localPos[2]).toFixed(3)),
          ],
          facing: s.facing,
        })),
      };
    }

    if (!active) return null;
    const check = evaluateSnapPlacement(doc, piece, active, attachIdx);
    return {
      piece,
      isStarter: false,
      valid: this.allowOverlap || !check.collides,
      collides: check.collides,
      collidingNodeIds: check.collidingNodeIds,
      t: check.transform.t,
      rDeg: check.transform.rDeg,
      yawDeg: check.transform.yawDeg,
      attachSocketIndex: check.transform.attachSocketIndex,
      worldBounds: check.transform.worldBounds,
      outgoingSockets: check.transform.outgoingSockets.map((s) => ({
        worldPos: s.worldPos,
        facing: s.facing,
      })),
    };
  }

  refresh(): void {
    const doc = this.host.store.activeDoc;
    this.openSockets = listOpenArchSockets(doc);
    if (this.enabled) {
      if (this.activeSocketId && !this.openSockets.some((s) => s.socketId === this.activeSocketId)) {
        this.activeSocketId = this.openSockets[0]?.socketId ?? null;
      } else if (!this.activeSocketId && this.openSockets.length > 0) {
        this.activeSocketId = this.openSockets[0]!.socketId;
      }
      const ev = this.evaluatePiece(this.activeModelId());
      this.host.renderer.openSockets = this.openSockets;
      this.host.renderer.activeSocketId = this.activeSocketId;
      this.host.renderer.blueprintGhost = ev
        ? {
            modelId: ev.piece.modelId,
            label: ev.piece.label,
            t: ev.t,
            rDeg: ev.rDeg,
            valid: ev.valid,
            collides: ev.collides,
            worldBounds: ev.worldBounds,
            outgoingSockets: ev.outgoingSockets,
          }
        : null;
      return;
    }

    if (this.magneticModelId !== null) {
      const piece = getModularPieceByModelId(this.magneticModelId);
      const match = this.magneticMatch;
      this.host.renderer.openSockets = this.openSockets;
      this.host.renderer.activeSocketId = match?.socket.socketId ?? null;
      this.host.renderer.blueprintGhost =
        piece && match
          ? ({
              modelId: piece.modelId,
              label: piece.label,
              t: match.check.transform.t,
              rDeg: match.check.transform.rDeg,
              valid: this.allowOverlap || !match.check.collides,
              collides: match.check.collides,
              worldBounds: match.check.transform.worldBounds,
              outgoingSockets: match.check.transform.outgoingSockets.map((s) => ({
                worldPos: s.worldPos,
                facing: s.facing,
              })),
            } satisfies BlueprintGhostState)
          : null;
      return;
    }

    this.host.renderer.openSockets = [];
    this.host.renderer.activeSocketId = null;
    this.host.renderer.blueprintGhost = null;
  }

  commitPiece(modelId?: number): boolean {
    const targetModelId = modelId ?? this.previewModelId;
    this.openSockets = listOpenArchSockets(this.host.store.activeDoc);
    const ev = this.evaluatePiece(targetModelId);
    if (!ev) {
      this.host.showToast('No open doorway socket selected');
      return false;
    }
    if (ev.collides && !this.allowOverlap) {
      this.host.showToast(
        `Blocked: ${ev.piece.label} overlaps existing geometry (enable Allow Overlap to force)`,
      );
      return false;
    }

    const prevActiveSocketId = this.activeSocketId;
    const doc = this.host.store.activeDoc;
    const parentId = ev.isStarter ? null : (this.host.defaultParentRoomId() ?? doc.rootOrder[0] ?? null);
    const nodeId = this.nextId('arch-piece');
    let lightNodeId: string | null = null;
    const rFile = degToFileRot(ev.rDeg);

    this.host.store.transact(
      ev.isStarter ? `Place ${ev.piece.label}` : `Snap ${ev.piece.label}`,
      (draft) => {
        draft.nodes[nodeId] = {
          id: nodeId,
          parentId,
          name: ev.piece.label,
          kind: 'mesh',
          t: ev.t,
          r: rFile,
          s: [1, 1, 1],
          components: [{ kind: 'archRef', modelId: ev.piece.modelId, description: ev.piece.description }],
        };
        if (parentId === null) {
          draft.rootOrder.push(nodeId);
        } else {
          (draft.children[parentId] ??= []).push(nodeId);
        }
        draft.children[nodeId] = [];

        if (this.autoLight && !ev.piece.isOverlay) {
          lightNodeId = this.nextId('eb-light');
          const off = rotatePointY(ev.piece.lightOffset, ev.yawDeg);
          draft.nodes[lightNodeId] = {
            id: lightNodeId,
            parentId: nodeId,
            name: `${ev.piece.label} Light`,
            kind: 'light',
            t: [
              Number((ev.t[0] + off[0]).toFixed(3)),
              Number((ev.t[1] + off[1]).toFixed(3)),
              Number((ev.t[2] + off[2]).toFixed(3)),
            ],
            r: [0, 0, 0],
            s: [1, 1, 1],
            components: [{ kind: 'light', radius: 10.5, color: '#ffa84c', unknown1: 0, unknown2: 0 }],
          };
          draft.children[nodeId]!.push(lightNodeId);
          draft.children[lightNodeId] = [];
        }
      },
      { origin: 'human' },
    );

    this.steps.push({ prevActiveSocketId, entry: this.host.store.topUndoEntry() });
    this.previewModelId = targetModelId;
    this.hoveredModelId = null;
    this.openSockets = listOpenArchSockets(this.host.store.activeDoc);

    if (ev.piece.isOverlay) {
      this.activeSocketId = prevActiveSocketId && this.openSockets.some((s) => s.socketId === prevActiveSocketId)
        ? prevActiveSocketId
        : (this.openSockets[0]?.socketId ?? null);
    } else {
      const nextFromNode = this.openSockets.find((s) => s.nodeId === nodeId);
      this.activeSocketId = nextFromNode?.socketId ?? this.openSockets[0]?.socketId ?? null;
    }

    if (ev.isStarter && ev.piece.role === 'cap') {
      this.previewModelId = this.defaultModelForKit(ev.piece.kit, false);
    }

    this.attachSocketIndex = 0;
    this.host.selectNodes([nodeId]);
    this.host.renderer.invalidateScene();
    this.refresh();
    this.host.syncUi();
    this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
    this.host.showToast(
      this.openSockets.length === 0
        ? `Placed ${ev.piece.label}; all doorway ends are sealed`
        : `Snapped ${ev.piece.label} (${this.openSockets.length} open end${this.openSockets.length === 1 ? '' : 's'})`,
    );
    return true;
  }

  /** The Easy Build step that the next undo would remove. */
  private topStep(): { prevActiveSocketId: string | null } | undefined {
    const top = this.host.store.topUndoEntry();
    return top ? this.steps.find((s) => s.entry === top) : undefined;
  }

  canStepBack(): boolean {
    return this.topStep() !== undefined;
  }

  stepBackUndo(): boolean {
    const prev = this.topStep();
    if (!prev || !this.host.store.undo()) {
      this.host.showToast('Nothing to step back');
      return false;
    }
    this.hoveredModelId = null;
    this.openSockets = listOpenArchSockets(this.host.store.activeDoc);
    if (prev.prevActiveSocketId && this.openSockets.some((s) => s.socketId === prev.prevActiveSocketId)) {
      this.activeSocketId = prev.prevActiveSocketId;
    } else {
      this.activeSocketId = this.openSockets[0]?.socketId ?? null;
    }
    this.host.renderer.invalidateScene();
    this.refresh();
    this.host.syncUi();
    this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
    this.host.showToast('Stepped back last Easy Build step');
    return true;
  }

  sealOpenEnds(): number {
    const doc = this.host.store.activeDoc;
    const open = listOpenArchSockets(doc);
    if (open.length === 0) {
      this.host.showToast('No open doorway ends remain');
      return 0;
    }
    const parentId = this.host.defaultParentRoomId() ?? doc.rootOrder[0] ?? null;
    const prevActiveSocketId = this.activeSocketId;
    const before = this.host.store.topUndoEntry();
    const skipped: string[] = [];
    let sealed = 0;

    this.host.store.transact(
      'Seal open doorway ends',
      (draft) => {
        for (const target of open) {
          const cap = pickSealCapPiece(target.kit);
          const check = cap ? evaluateSnapPlacement(draft, cap, target, 0) : null;
          if (!cap || !check || (check.collides && !this.allowOverlap)) {
            skipped.push(target.socketId);
            continue;
          }
          let cid = `arch-cap-${this.uid++}`;
          while (Object.hasOwn(draft.nodes, cid)) cid = `arch-cap-${this.uid++}`;
          draft.nodes[cid] = {
            id: cid,
            parentId,
            name: `${cap.label} (Seal)`,
            kind: 'mesh',
            t: check.transform.t,
            r: degToFileRot(check.transform.rDeg),
            s: [1, 1, 1],
            components: [{ kind: 'archRef', modelId: cap.modelId, description: cap.description }],
          };
          if (parentId === null) {
            draft.rootOrder.push(cid);
          } else {
            (draft.children[parentId] ??= []).push(cid);
          }
          draft.children[cid] = [];
          sealed++;
        }
      },
      { origin: 'human' },
    );

    const entry = this.host.store.topUndoEntry();
    if (entry !== before) this.steps.push({ prevActiveSocketId, entry });
    this.host.renderer.invalidateScene();
    if (skipped.length > 0) {
      this.selectSocket(skipped[0]!);
    } else {
      this.refresh();
      this.host.syncUi();
      this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
    }
    this.host.showToast(
      skipped.length > 0
        ? `Sealed ${sealed} doorway(s); skipped ${skipped.length} end(s) that cannot be sealed. The selected end is still open`
        : `Sealed ${sealed} open doorway(s)`,
    );
    return sealed;
  }

  armPlacementModel(modelId?: number): void {
    const piece = typeof modelId === 'number' ? getModularPieceByModelId(modelId) : undefined;
    if (!piece) {
      this.clearMagneticPlacement();
      return;
    }
    this.magneticModelId = piece.modelId;
    this.magneticCursorPos = null;
    this.magneticMatch = null;
    this.attachSocketIndex = 0;
    this.refresh();
  }

  clearMagneticPlacement(): void {
    this.magneticModelId = null;
    this.magneticCursorPos = null;
    this.magneticMatch = null;
    this.refresh();
  }

  updateMagneticHover(pos: Vec3): void {
    if (this.magneticModelId === null) return;
    const piece = getModularPieceByModelId(this.magneticModelId);
    if (!piece) return;
    this.magneticCursorPos = pos;
    const prevKey = this.magneticMatch
      ? `${this.magneticMatch.socket.socketId}:${this.attachSocketIndex}:${this.magneticMatch.check.collides}`
      : 'none';
    this.magneticMatch = findNearestMagneticSnap(this.host.store.activeDoc, piece, pos, {
      maxDistM: 4.5,
      attachSocketIndex: this.attachSocketIndex,
    });
    const nextKey = this.magneticMatch
      ? `${this.magneticMatch.socket.socketId}:${this.attachSocketIndex}:${this.magneticMatch.check.collides}`
      : 'none';
    this.refresh();
    if (prevKey !== nextKey || this.magneticMatch !== null) {
      this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
    }
  }

  resolveMagneticPlacement(node: DocNode): boolean {
    if (this.magneticModelId === null || !this.magneticMatch) return true;
    if (this.magneticMatch.check.collides && !this.allowOverlap) {
      this.host.showToast('Cannot snap: overlaps existing geometry (press R to flip or move away)');
      return false;
    }
    node.t = [...this.magneticMatch.check.transform.t];
    setNodeRotation(node, degToFileRot(this.magneticMatch.check.transform.rDeg));
    return true;
  }

  handleHotkey(key: string): boolean {
    if (!this.enabled) return false;
    const num = Number(key);
    if (!Number.isInteger(num) || num < 1 || num > 9) return false;
    const pieces = listModularPieces(this.kit, true);
    const picked = pieces[num - 1];
    if (!picked) return false;
    this.previewModelId = picked.modelId;
    this.hoveredModelId = null;
    this.attachSocketIndex = 0;
    this.refresh();
    this.host.syncUi();
    this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
    return true;
  }

  applyAgentSettings(cfg: EasyBuildAgentSettings): void {
    if (cfg.kit && listModularPieces(cfg.kit).length > 0) {
      this.kit = cfg.kit;
    }
    if (typeof cfg.styleLock === 'boolean') this.styleLock = cfg.styleLock;
    if (typeof cfg.autoLight === 'boolean') this.autoLight = cfg.autoLight;
    if (typeof cfg.allowOverlap === 'boolean') this.allowOverlap = cfg.allowOverlap;
    if (typeof cfg.attachSocketIndex === 'number' && Number.isInteger(cfg.attachSocketIndex)) {
      this.attachSocketIndex = Math.max(0, cfg.attachSocketIndex);
    }
    if (typeof cfg.activeSocketId === 'string') {
      this.activeSocketId = cfg.activeSocketId;
    } else if (cfg.activeSocketId === null) {
      this.activeSocketId = null;
    }
    if (typeof cfg.previewModelId === 'number' && getModularPieceByModelId(cfg.previewModelId)) {
      this.previewModelId = cfg.previewModelId;
    }
    if (typeof cfg.hoveredModelId === 'number' && getModularPieceByModelId(cfg.hoveredModelId)) {
      this.hoveredModelId = cfg.hoveredModelId;
    } else if (cfg.hoveredModelId === null) {
      this.hoveredModelId = null;
    }
    if (typeof cfg.enabled === 'boolean') {
      this.enabled = cfg.enabled;
      if (!this.enabled) this.hoveredModelId = null;
    }
    this.refresh();
  }

  exportAgentState() {
    return {
      enabled: this.enabled,
      kit: this.kit,
      styleLock: this.styleLock,
      activeSocketId: this.activeSocketId,
      previewModelId: this.previewModelId,
      hoveredModelId: this.hoveredModelId,
      attachSocketIndex: this.attachSocketIndex,
      autoLight: this.autoLight,
      allowOverlap: this.allowOverlap,
      openSocketCount: this.openSockets.length,
    };
  }
}
