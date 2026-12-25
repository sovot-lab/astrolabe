import { attachBlobs, ingestBlobs } from '@astrolabe/spatial';
import {
  buildLiveSync,
  isAuthoringStageKind,
  LIVE_FORMAT,
  parseLiveSync,
  validateStageScene,
  type AuthoringStageKind,
  type LiveSyncMessage,
  type ProjectStore,
  type StageScene,
} from '@astrolabe/core';
import { decideSnapshot, rememberSync, type LiveConsent } from './liveHandshake.ts';
import { HumanSyncLog, type SyncRefusal } from './liveDelivery.ts';

/** A validated astrolabe-live/2 sync message carrying one whole v4 stage. */
export type LiveStageSync = LiveSyncMessage<StageScene, AuthoringStageKind>;

/** Applies msg.stageId only, so sibling stages keep their local content. */
export function applyLiveStageSync(store: ProjectStore, msg: LiveStageSync): boolean {
  return store.applyStageSync(msg.stage, msg.label || 'Agent edit', { origin: 'agent', meta: msg.projectMeta });
}

export interface LiveClientHandle {
  url: string;
  close: () => void;
}

interface DesktopLiveBridge {
  connect: (url: string) => Promise<boolean>;
  disconnect: () => Promise<boolean>;
  send?: (data: string) => Promise<boolean>;
  onEvent: (listener: (ev: { type: string; data?: string }) => void) => () => void;
}

function isLocalhostWs(url: string): boolean {
  try {
    const u = new URL(url);
    return (
      (u.protocol === 'ws:' || u.protocol === 'wss:') &&
      (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]' || u.hostname === '::1')
    );
  } catch {
    return false;
  }
}

/** The session token astrolabe-mcp prints as part of its live bridge URL. */
export function liveUrlToken(url: string): string | null {
  try {
    return new URL(url).searchParams.get('token') || null;
  } catch {
    return null;
  }
}

export interface LiveCaptureRequestMsg {
  requestId: string;
  lightingMode?: 'lit' | 'torchlight' | 'fullbright';
  sliceY?: number;
  fullWindow?: boolean;
}

export interface LiveCaptureResult {
  ok: boolean;
  mime?: 'image/png';
  dataBase64?: string;
  width?: number;
  height?: number;
  drawCalls?: number;
  error?: string;
}

export interface LiveStudioCommandMsg {
  requestId: string;
  action: 'set_camera' | 'set_view_mode' | 'select_nodes' | 'project_anchors';
  payload: Record<string, unknown>;
}

export interface LiveStudioCommandResult {
  ok: boolean;
  data?: Record<string, unknown>;
  error?: string;
}

export function connectLiveBridge(
  url: string,
  store: ProjectStore,
  onStatus: (
    state: 'connected' | 'closed' | 'error',
    label?: string,
    diff?: { changedNodeIds: string[]; addedRoots: boolean },
  ) => void,
  onCaptureRequest?: (req: LiveCaptureRequestMsg) => Promise<LiveCaptureResult> | LiveCaptureResult,
  onStudioCommand?: (cmd: LiveStudioCommandMsg) => Promise<LiveStudioCommandResult> | LiveStudioCommandResult,
  onStageSync: (msg: LiveStageSync) => void = (msg) => void applyLiveStageSync(store, msg),
  onRejectedSync?: (error: string) => void,
  /** Absent for callers that take every agent sync; the studio always passes it. */
  consent?: LiveConsent,
): LiveClientHandle {
  if (!isLocalhostWs(url)) {
    throw new Error('Live bridge only accepts ws://127.0.0.1 or ws://localhost URLs');
  }
  if (!liveUrlToken(url)) {
    throw new Error('Paste the full live bridge URL that astrolabe-mcp prints, including its ?token= part.');
  }
  const desktopLive = (window as unknown as { astrolabeLive?: DesktopLiveBridge }).astrolabeLive;
  if (!desktopLive) {
    throw new Error('The live bridge accepts the Astrolabe desktop app only; browser pages are refused.');
  }
  let applyingRemote = false;
  // The connection follows the agent's project and its last revision; human syncs carry both so the agent can refuse stale ones.
  let agentProjectId: string | null = null;
  let baseRevision = 0;
  let knownStageIds = new Set<string>();
  const sentBlobs = new Set<string>();
  const askedBlobs = new Set<string>();
  // The stages as last seen, to tell which ones a change replaced.
  let seen = { ...store.snapshot.stages };
  let incoming: Promise<void> = Promise.resolve();
  // With consent, the first messages of a connection are held until the whole agent snapshot has arrived.
  let snapshot: LiveStageSync[] | null = consent ? [] : null;
  let latest: LiveStageSync | null = null;
  let dropThrough = -1;
  let settling = false;
  let open = true;
  const abort = new AbortController();

  const applyIncoming = (rawData: string): void => {
    try {
      const msg = JSON.parse(rawData) as {
        format?: string;
        type?: string;
        requestId?: string;
        lightingMode?: 'lit' | 'torchlight' | 'fullbright';
        sliceY?: number;
        fullWindow?: boolean;
        action?: LiveStudioCommandMsg['action'];
        payload?: Record<string, unknown>;
      };
      if (msg.format !== LIVE_FORMAT) return;
      if (msg.type === 'capture_request' && typeof msg.requestId === 'string') {
        const requestId = msg.requestId;
        const p = onCaptureRequest
          ? Promise.resolve(onCaptureRequest({
              requestId,
              lightingMode: msg.lightingMode,
              sliceY: msg.sliceY,
              fullWindow: Boolean(msg.fullWindow),
            }))
          : Promise.resolve<LiveCaptureResult>({ ok: false, error: 'Viewport capture handler unavailable' });
        void p.then(
          (res) => sendRaw(JSON.stringify({ format: LIVE_FORMAT, type: 'capture_response', requestId, ...res })),
          (err) => sendRaw(JSON.stringify({ format: LIVE_FORMAT, type: 'capture_response', requestId, ok: false, error: err instanceof Error ? err.message : String(err) })),
        );
        return;
      }
      if (msg.type === 'studio_command' && typeof msg.requestId === 'string' && typeof msg.action === 'string') {
        const requestId = msg.requestId;
        const p = onStudioCommand
          ? Promise.resolve(onStudioCommand({
              requestId,
              action: msg.action,
              payload: msg.payload && typeof msg.payload === 'object' ? msg.payload : {},
            }))
          : Promise.resolve<LiveStudioCommandResult>({ ok: false, error: 'Studio command handler unavailable' });
        void p.then(
          (res) => sendRaw(JSON.stringify({ format: LIVE_FORMAT, type: 'studio_response', requestId, ...res })),
          (err) => sendRaw(JSON.stringify({ format: LIVE_FORMAT, type: 'studio_response', requestId, ok: false, error: err instanceof Error ? err.message : String(err) })),
        );
        return;
      }
      if (msg.type === 'human_sync') return;
      if (msg.type === 'sync_rejected') {
        incoming = incoming.then(() => delivery.refused(msg as unknown as SyncRefusal)).catch(() => undefined);
        return;
      }
      const parsed = parseLiveSync(msg, validateStageScene, isAuthoringStageKind);
      if (!parsed.ok) {
        onRejectedSync?.(parsed.error);
        return;
      }
      receive(parsed.msg);
    } catch {
      // Ignore malformed payloads cleanly.
    }
  };

  const receive = (sync: LiveStageSync): void => {
    if (!latest || sync.revision >= latest.revision) latest = sync;
    if (snapshot && (snapshot.length > 0 || sync.type === 'doc_replace')) {
      snapshot.push(sync);
      settling = true;
      // The bridge sends the active stage last.
      if (sync.stageId !== sync.activeStageId) return;
      const held = snapshot;
      snapshot = null;
      incoming = incoming
        .then(() => settle(held))
        .catch(() => undefined)
        .finally(() => void (settling = false));
      return;
    }
    snapshot = null;
    incoming = incoming.then(() => (sync.revision <= dropThrough ? undefined : applyStageMessage(sync))).catch(() => undefined);
  };

  /** Applies the connect snapshot, or sends the local project instead, without ever overwriting work unasked. */
  const settle = async (held: LiveStageSync[]): Promise<void> => {
    let choice: 'local' | 'agent' | 'cancel' | 'ask' = decideSnapshot(store, held, consent!.hasUnsaved());
    if (choice === 'ask') {
      const info = { localTitle: store.snapshot.title, agentTitle: held.at(-1)!.projectMeta.title };
      choice = await consent!.chooseProject(info, abort.signal);
    }
    if (abort.signal.aborted) return;
    if (choice === 'cancel') {
      dropThrough = Infinity;
      consent!.cancel();
      return;
    }
    if (choice === 'local') {
      pushLocal(latest!);
      consent!.sentLocal();
      onStatus('connected');
    } else {
      for (const sync of held) await applyStageMessage(sync);
    }
  };

  /** Sends every local stage and removes the agent stages the local project does not have. */
  const pushLocal = (agent: LiveStageSync): void => {
    const project = store.snapshot;
    agentProjectId = agent.projectId;
    baseRevision = agent.revision;
    // Agent syncs made before this point would overwrite what is being sent.
    dropThrough = agent.revision;
    const removed = agent.stages.map((s) => s.id).filter((id) => !project.stages[id]);
    project.stageOrder.forEach((stageId, i) => {
      sendStage(project, stageId, store.currentStageId, 'Send open project', i === project.stageOrder.length - 1 ? removed : []);
    });
    knownStageIds = new Set(project.stageOrder);
  };

  const sendStage = (project: ProjectStore['snapshot'], stageId: string, activeStageId: string, label: string, removedStageIds: string[], before?: StageScene, resendOf?: number): void => {
    const stage = project.stages[stageId]!;
    const seq = resendOf ?? delivery.record(stageId, baseRevision, before ?? stage, stage);
    const sync = { ...buildLiveSync(project, { type: 'human_sync', label, origin: 'human', revision: baseRevision, activeStageId, stageId }), ...(removedStageIds.length ? { removedStageIds } : {}), seq };
    const projectId = agentProjectId ?? sync.projectId;
    sendRaw(JSON.stringify(attachBlobs({ ...sync, projectId }, store.blobs, sentBlobs)));
    if (open) rememberSync(store, sync, projectId);
  };

  /** Stores and verifies the carried blobs first, so a stage never lands before the bytes it references. */
  const applyStageMessage = async (sync: LiveStageSync): Promise<void> => {
    const blobError = await ingestBlobs(sync, store.blobs);
    if (blobError) {
      // Ask the agent for missing bytes once; a second failure for the same revision is reported.
      // Bytes that arrived but failed their check are not asked for again.
      const missing = (sync.blobRefs ?? []).filter((h) => !store.blobs.has(h) && !sync.blobs?.[h]);
      const key = `${sync.revision}:${missing.join()}`;
      if (missing.length === 0 || askedBlobs.has(key)) onRejectedSync?.(blobError);
      else {
        askedBlobs.add(key);
        sendRaw(JSON.stringify({ format: LIVE_FORMAT, type: 'sync_rejected', reason: 'missing_blob', stageId: sync.stageId, revision: sync.revision, missing }));
      }
      return;
    }
    const merged = sync.projectId === agentProjectId ? delivery.withUnconfirmed(sync) : sync.stage;
    agentProjectId = sync.projectId;
    baseRevision = sync.revision;
    const before = store.snapshot.stages[sync.stageId];
    const changedNodeIds: string[] = [];
    for (const [id, next] of Object.entries(sync.stage.nodes)) {
      const prev = before?.nodes[id];
      if (
        !prev ||
        prev.t[0] !== next.t[0] ||
        prev.t[1] !== next.t[1] ||
        prev.t[2] !== next.t[2] ||
        prev.name !== next.name ||
        prev.components.length !== next.components.length
      ) {
        changedNodeIds.push(id);
      }
    }
    const addedRoots = sync.stage.rootOrder.length !== (before?.rootOrder.length ?? 0);
    applyingRemote = true;
    try {
      onStageSync(merged === sync.stage ? sync : { ...sync, stage: merged });
    } finally {
      applyingRemote = false;
    }
    rememberSync(store, sync, sync.projectId);
    knownStageIds = new Set(sync.stages.map((st) => st.id));
    onStatus('connected', sync.label, { changedNodeIds, addedRoots });
    delivery.applied(sync, merged === sync.stage ? store.snapshot.stages[sync.stageId] : sync.stage);
  };

  let sendRaw = (_json: string): void => undefined;
  const delivery = new HumanSyncLog({
    stage: (id) => store.snapshot.stages[id],
    apply: (stage) => void store.applyStageSync(stage, 'Reapply your edit'),
    resend: (stageId, seq, missing) => {
      for (const h of missing) sentBlobs.delete(h);
      if (store.snapshot.stages[stageId]) sendStage(store.snapshot, stageId, store.currentStageId, 'Send again', [], undefined, seq);
    },
    send: (stageId, before) => sendStage(store.snapshot, stageId, store.currentStageId, 'Reapply your edit', [], before),
    notify: (text) => consent?.notify?.(text),
  });
  const unsubStore = store.subscribe((project, activeStageId, label, origin, _tag, stageId) => {
    const before = seen;
    seen = { ...project.stages };
    if (applyingRemote || settling || origin !== 'human') return;
    const edited = stageId && project.stages[stageId] ? stageId : activeStageId;
    const removedStageIds = [...knownStageIds].filter((id) => !project.stages[id]);
    knownStageIds = new Set(project.stageOrder);
    // Opening a project replaces several stages at once, and the agent needs each of them.
    const ids = [...project.stageOrder.filter((id) => id !== edited && project.stages[id] !== before[id]), edited];
    ids.forEach((id, i) => sendStage(project, id, activeStageId, label, i === ids.length - 1 ? removedStageIds : [], before[id]));
  });

  sendRaw = (json) => {
    void desktopLive.send?.(json);
  };
  const unsub = desktopLive.onEvent((ev) => {
    if (ev.type === 'open') onStatus('connected');
    else if (ev.type === 'close') {
      open = false;
      abort.abort();
      onStatus('closed');
    }
    else if (ev.type === 'error') onStatus('error');
    else if (ev.type === 'message' && typeof ev.data === 'string') {
      applyIncoming(ev.data);
    }
  });
  void desktopLive.connect(url);
  return {
    url,
    close: () => {
      open = false;
      abort.abort();
      unsubStore();
      unsub();
      void desktopLive.disconnect();
    },
  };
}
