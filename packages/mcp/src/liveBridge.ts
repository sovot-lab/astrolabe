import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { attachBlobs, ingestBlobs } from '@astrolabe/spatial';
import {
  isAuthoringStageKind,
  LIVE_FORMAT,
  parseLiveSync,
  validateStageScene,
  type AuthoringStageKind,
  type BlobStore,
  type LiveStageSummary as WireStageSummary,
  type LiveSyncMessage,
  type StageScene,
} from '@astrolabe/core';

export { LIVE_FORMAT };
export type LiveStageSummary = WireStageSummary<AuthoringStageKind>;
/** A stage-scoped astrolabe-live/2 sync message carrying one whole stage. */
export type LiveStageSync = LiveSyncMessage<StageScene, AuthoringStageKind>;

/** Validates an incoming sync message against the v4 stage schema; never throws or mutates. */
export function parseStageSync(raw: unknown): { ok: true; msg: LiveStageSync } | { ok: false; error: string } {
  return parseLiveSync(raw, validateStageScene, isAuthoringStageKind);
}

export interface LiveCaptureRequest {
  format: typeof LIVE_FORMAT;
  type: 'capture_request';
  requestId: string;
  lightingMode?: 'lit' | 'torchlight' | 'fullbright';
  sliceY?: number;
  fullWindow?: boolean;
}

export type LiveStudioAction = 'set_camera' | 'set_view_mode' | 'select_nodes' | 'project_anchors';

export interface LiveStudioCommandRequest {
  format: typeof LIVE_FORMAT;
  type: 'studio_command';
  requestId: string;
  action: LiveStudioAction;
  payload: Record<string, unknown>;
}

export interface LiveStudioCommandResponse {
  format: typeof LIVE_FORMAT;
  type: 'studio_response';
  requestId: string;
  ok: boolean;
  data?: Record<string, unknown>;
  error?: string;
}

export interface LiveCaptureResponse {
  format: typeof LIVE_FORMAT;
  type: 'capture_response';
  requestId: string;
  ok: boolean;
  mime?: 'image/png';
  dataBase64?: string;
  width?: number;
  height?: number;
  drawCalls?: number;
  error?: string;
}

/** Why a human sync was not applied; an editor that numbers its syncs is told, so it can resend. */
export type RefusalReason = 'stale' | 'project' | 'missing_blob' | 'invalid';

/** `floor` is the revision of the newest state of that stage the sender was sent; an older sync would overwrite it. */
export type HumanSyncListener = (msg: LiveStageSync, floor: number) => { ok: boolean; reason?: RefusalReason } | void;

/** What one client has been sent, kept per connection. */
interface SentState {
  blobs: Set<string>;
  stages: Map<string, number>;
  meta: string;
  metaRevision: number;
  resent: Set<string>;
  ackSeq: number;
}

export const LIVE_MAX_PAYLOAD_BYTES = 32 * 1024 * 1024;

/** True when both tokens are non-empty and equal, compared in constant time. */
export function liveTokensMatch(expected: string, given: string | null | undefined): boolean {
  if (!expected || !given) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(given, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Reads the session token from `Authorization: Bearer` or the `?token=` query parameter. */
function requestToken(req: IncomingMessage): string | null {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) return auth.slice('Bearer '.length).trim();
  try {
    return new URL(req.url ?? '/', 'ws://127.0.0.1').searchParams.get('token');
  } catch {
    return null;
  }
}

/** Browsers always send Origin, so any Origin means a web page is trying to drive the editor. */
export function isLiveUpgradeAllowed(req: IncomingMessage, token: string): boolean {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin !== '') return false;
  return liveTokensMatch(token, requestToken(req));
}

function sessionToken(): string {
  const fromEnv = process.env.ASTROLABE_LIVE_TOKEN?.trim();
  return fromEnv ? fromEnv : crypto.randomBytes(32).toString('hex');
}

export class AstrolabeLiveBridge {
  private readonly wss: WebSocketServer;
  private readonly clients = new Set<WebSocket>();
  private readonly humanListeners = new Set<HumanSyncListener>();
  private readonly pendingCaptures = new Map<string, { resolve: (res: LiveCaptureResponse) => void; timer: ReturnType<typeof setTimeout> }>();
  private readonly pendingStudioCommands = new Map<string, { resolve: (res: LiveStudioCommandResponse) => void; timer: ReturnType<typeof setTimeout> }>();
  private captureSeq = 1;
  private studioSeq = 1;
  /** Why the most recent incoming sync was refused, for diagnostics. */
  lastRejectedSync: string | null = null;
  /** Revision of the newest agent state a client has been sent; older human syncs are stale. */
  lastSentRevision = 0;
  /** Where referenced blobs live, and the full state sent to each new client. */
  blobs: BlobStore | null = null;
  snapshot: (() => LiveStageSync[]) | null = null;
  private readonly sentState = new WeakMap<WebSocket, SentState>();
  readonly host = '127.0.0.1';
  port = 0;
  readonly token: string;

  private constructor(wss: WebSocketServer, token: string) {
    this.wss = wss;
    this.token = token;
    wss.on('error', () => undefined);
    wss.on('connection', (ws) => {
      this.clients.add(ws);
      ws.on('error', () => ws.terminate());
      for (const snap of this.snapshot?.() ?? []) this.sendSync(ws, snap);
      let ingest: Promise<void> = Promise.resolve();
      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(String(raw)) as Record<string, unknown>;
          if (msg.format !== LIVE_FORMAT) return;
          if (msg.type === 'capture_response' && typeof msg.requestId === 'string') {
            const pending = this.pendingCaptures.get(msg.requestId);
            if (pending) {
              clearTimeout(pending.timer);
              this.pendingCaptures.delete(msg.requestId);
              pending.resolve({
                format: LIVE_FORMAT,
                type: 'capture_response',
                requestId: msg.requestId,
                ok: Boolean(msg.ok),
                mime: msg.mime === 'image/png' ? 'image/png' : undefined,
                dataBase64: typeof msg.dataBase64 === 'string' ? msg.dataBase64 : undefined,
                width: typeof msg.width === 'number' ? msg.width : undefined,
                height: typeof msg.height === 'number' ? msg.height : undefined,
                drawCalls: typeof msg.drawCalls === 'number' ? msg.drawCalls : undefined,
                error: typeof msg.error === 'string' ? msg.error : undefined,
              });
            }
            return;
          }
          if (msg.type === 'studio_response' && typeof msg.requestId === 'string') {
            const pending = this.pendingStudioCommands.get(msg.requestId);
            if (pending) {
              clearTimeout(pending.timer);
              this.pendingStudioCommands.delete(msg.requestId);
              pending.resolve({
                format: LIVE_FORMAT,
                type: 'studio_response',
                requestId: msg.requestId,
                ok: Boolean(msg.ok),
                data: msg.data && typeof msg.data === 'object' ? (msg.data as Record<string, unknown>) : undefined,
                error: typeof msg.error === 'string' ? msg.error : undefined,
              });
            }
            return;
          }
          if (msg.type === 'sync_rejected' && msg.reason === 'missing_blob') return this.resend(ws, msg);
          if (msg.type !== 'human_sync') return;
          const parsed = parseStageSync(msg);
          if (!parsed.ok) {
            this.lastRejectedSync = parsed.error;
            this.refuse(ws, msg, 'invalid');
            return;
          }
          if (parsed.msg.origin !== 'human') return;
          const human = parsed.msg;
          ingest = ingest.then(async () => {
            const error = this.blobs ? await ingestBlobs(human, this.blobs) : null;
            if (error) {
              this.lastRejectedSync = error;
              const missing = (human.blobRefs ?? []).filter((h) => !this.blobs!.has(h) && !human.blobs?.[h]);
              this.refuse(ws, msg, missing.length ? 'missing_blob' : 'invalid', missing);
              return;
            }
            const state = this.stateFor(ws);
            const floor = Math.max(state.stages.get(human.stageId) ?? 0, state.metaRevision);
            for (const cb of this.humanListeners) {
              const out = cb(human, floor);
              if (out && !out.ok) this.refuse(ws, msg, out.reason ?? 'invalid');
            }
            if (typeof msg.seq === 'number') state.ackSeq = Math.max(state.ackSeq, msg.seq);
          }).catch(() => undefined);
        } catch {
          // Ignore malformed client messages cleanly.
        }
      });
      ws.on('close', () => this.clients.delete(ws));
    });
  }

  /** Starts a loopback bridge; clients must present `token` (random per session unless ASTROLABE_LIVE_TOKEN is set). */
  static async start(port = 0, token = sessionToken()): Promise<AstrolabeLiveBridge> {
    const wss = new WebSocketServer({
      host: '127.0.0.1',
      port,
      maxPayload: LIVE_MAX_PAYLOAD_BYTES,
      verifyClient: (info, done) => {
        const ok = isLiveUpgradeAllowed(info.req, token);
        done(ok, ok ? undefined : 401, ok ? undefined : 'Unauthorized');
      },
    });
    await new Promise<void>((resolve, reject) => {
      wss.once('listening', () => resolve());
      wss.once('error', (err) => reject(err));
    });
    const bridge = new AstrolabeLiveBridge(wss, token);
    const addr = wss.address();
    bridge.port = typeof addr === 'object' && addr ? addr.port : port;
    return bridge;
  }

  /** Connect URL including the session token. */
  get url(): string {
    return `ws://${this.host}:${this.port}/?token=${encodeURIComponent(this.token)}`;
  }

  get clientCount(): number {
    return this.clients.size;
  }

  onHumanSync(listener: HumanSyncListener): () => void {
    this.humanListeners.add(listener);
    return () => this.humanListeners.delete(listener);
  }

  /** Sends one stage-scoped sync message to every open client; returns how many received it. */
  broadcastSync(msg: LiveStageSync): number {
    let sent = 0;
    for (const ws of this.clients) if (this.sendSync(ws, msg)) sent++;
    return sent;
  }

  private stateFor(ws: WebSocket): SentState {
    let state = this.sentState.get(ws);
    if (!state) this.sentState.set(ws, (state = { blobs: new Set(), stages: new Map(), meta: '', metaRevision: 0, resent: new Set(), ackSeq: 0 }));
    return state;
  }

  /** Older editors send no `seq` and would not understand the reply, so they get none. */
  private refuse(ws: WebSocket, msg: Record<string, unknown>, reason: RefusalReason, missing?: string[]): void {
    if (typeof msg.seq !== 'number' || typeof msg.stageId !== 'string' || ws.readyState !== 1) return;
    const state = this.stateFor(ws);
    const stageRevision = state.stages.get(msg.stageId) ?? 0;
    const revision = Math.max(stageRevision, state.metaRevision);
    ws.send(JSON.stringify({ format: LIVE_FORMAT, type: 'sync_rejected', stageId: msg.stageId, seq: msg.seq, reason, revision, stageRevision, ...(missing ? { missing } : {}) }));
  }

  /** Sends a stage again with the bytes the client says it lacks, once per revision so it cannot repeat forever. */
  private resend(ws: WebSocket, msg: Record<string, unknown>): void {
    const state = this.stateFor(ws);
    const missing = Array.isArray(msg.missing) ? msg.missing.filter((h): h is string => typeof h === 'string') : [];
    const fresh = missing.filter((h) => !state.resent.has(`${String(msg.revision)}:${h}`));
    if (fresh.length === 0) return;
    for (const h of fresh) {
      state.resent.add(`${String(msg.revision)}:${h}`);
      state.blobs.delete(h);
    }
    const sync = this.snapshot?.().find((s) => s.stageId === msg.stageId);
    if (sync) this.sendSync(ws, { ...sync, type: 'doc_transact', label: 'Agent edit' });
  }

  /** Sends one sync to one client, carrying the referenced blobs that client has not received yet. */
  private sendSync(ws: WebSocket, msg: LiveStageSync): boolean {
    if (ws.readyState !== 1) return false;
    const state = this.stateFor(ws);
    const acked = { ...msg, ackSeq: state.ackSeq };
    ws.send(JSON.stringify(this.blobs ? attachBlobs(acked, this.blobs, state.blobs) : acked));
    this.lastSentRevision = msg.revision;
    for (const id of [msg.stageId, ...(msg.removedStageIds ?? [])]) state.stages.set(id, msg.revision);
    const meta = JSON.stringify(msg.projectMeta);
    if (meta !== state.meta) {
      if (state.meta) state.metaRevision = msg.revision;
      state.meta = meta;
    }
    return true;
  }

  async requestCapture(
    opts?: { lightingMode?: 'lit' | 'torchlight' | 'fullbright'; sliceY?: number; fullWindow?: boolean },
    timeoutMs = 6000,
  ): Promise<LiveCaptureResponse> {
    const target = [...this.clients].find((ws) => ws.readyState === 1);
    const requestId = `cap-${this.captureSeq++}`;
    if (!target) {
      return {
        format: LIVE_FORMAT,
        type: 'capture_response',
        requestId,
        ok: false,
        error: 'No active client connected',
      };
    }

    const req: LiveCaptureRequest = {
      format: LIVE_FORMAT,
      type: 'capture_request',
      requestId,
      lightingMode: opts?.lightingMode,
      sliceY: opts?.sliceY,
      fullWindow: Boolean(opts?.fullWindow),
    };

    return new Promise<LiveCaptureResponse>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingCaptures.delete(requestId);
        resolve({
          format: LIVE_FORMAT,
          type: 'capture_response',
          requestId,
          ok: false,
          error: 'Timed out waiting for client viewport capture',
        });
      }, timeoutMs);
      this.pendingCaptures.set(requestId, { resolve, timer });
      target.send(JSON.stringify(req));
    });
  }

  async requestStudioCommand(
    action: LiveStudioAction,
    payload: Record<string, unknown>,
    timeoutMs = 6000,
  ): Promise<LiveStudioCommandResponse> {
    const target = [...this.clients].find((ws) => ws.readyState === 1);
    const requestId = `stu-${this.studioSeq++}`;
    if (!target) {
      return {
        format: LIVE_FORMAT,
        type: 'studio_response',
        requestId,
        ok: false,
        error: 'No active client connected',
      };
    }

    const req: LiveStudioCommandRequest = {
      format: LIVE_FORMAT,
      type: 'studio_command',
      requestId,
      action,
      payload,
    };

    return new Promise<LiveStudioCommandResponse>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingStudioCommands.delete(requestId);
        resolve({
          format: LIVE_FORMAT,
          type: 'studio_response',
          requestId,
          ok: false,
          error: `Timed out waiting for studio command '${action}'`,
        });
      }, timeoutMs);
      this.pendingStudioCommands.set(requestId, { resolve, timer });
      target.send(JSON.stringify(req));
    });
  }

  async close(): Promise<void> {
    for (const [id, pending] of this.pendingCaptures) {
      clearTimeout(pending.timer);
      pending.resolve({
        format: LIVE_FORMAT,
        type: 'capture_response',
        requestId: id,
        ok: false,
        error: 'Bridge closed',
      });
    }
    this.pendingCaptures.clear();
    for (const [id, pending] of this.pendingStudioCommands) {
      clearTimeout(pending.timer);
      pending.resolve({
        format: LIVE_FORMAT,
        type: 'studio_response',
        requestId: id,
        ok: false,
        error: 'Bridge closed',
      });
    }
    this.pendingStudioCommands.clear();
    for (const ws of this.clients) {
      ws.close();
    }
    this.clients.clear();
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
  }
}
