import { TARGET_PROFILES, type TargetId } from '@astrolabe/targets';
import { clampNum } from './dom.ts';
import type { EasyBuildAgentSettings } from './easyBuildController.ts';
import { captureDesktopWindowPng } from '../desktopBridge.ts';
import type { LiveCaptureRequestMsg, LiveCaptureResult, LiveStudioCommandMsg, LiveStudioCommandResult } from '../liveClient.ts';
import type { InspectorTab, LibraryTab, StudioPanelHost } from '../panels/types.ts';
import { computeOverworldPrefetchArgs } from '../render/overworldTerrain.ts';
import type { LightingMode, OverlayFilters } from '../webglViewport.ts';

function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

function asFiniteVec3(raw: unknown): [number, number, number] | null {
  if (!Array.isArray(raw) || raw.length !== 3) return null;
  const x = Number(raw[0]);
  const y = Number(raw[1]);
  const z = Number(raw[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return [x, y, z];
}

let lastCapture: Promise<unknown> = Promise.resolve();

/** Captures run one at a time, since each full-window one changes the view settings and restores them. */
export function handleLiveCapture(
  host: StudioPanelHost,
  req: LiveCaptureRequestMsg,
): Promise<LiveCaptureResult> {
  const result = lastCapture.then(() => capture(host, req));
  lastCapture = result.catch(() => undefined);
  return result;
}

async function capture(host: StudioPanelHost, req: LiveCaptureRequestMsg): Promise<LiveCaptureResult> {
  if (!req.fullWindow) {
    return host.renderer.captureViewPng(host.store.activeDoc, host.compileResult, req);
  }
  const prevLighting = host.session.readability.lightingMode;
  const prevSliceEn = host.session.readability.sliceEnabled;
  const prevSliceY = host.session.readability.sliceY;
  let temporarilyChanged = false;
  try {
    if (req.lightingMode && req.lightingMode !== prevLighting) {
      host.session.setReadability({ lightingMode: req.lightingMode });
      temporarilyChanged = true;
    }
    if (typeof req.sliceY === 'number' && Number.isFinite(req.sliceY)) {
      host.session.setReadability({ sliceEnabled: true, sliceY: req.sliceY });
      temporarilyChanged = true;
    }
    host.syncUi();
    host.renderer.render(host.store.activeDoc, host.compileResult);
    await nextPaint();
    const shot = await captureDesktopWindowPng();
    if (shot.ok && shot.dataBase64) {
      return {
        ok: true,
        mime: 'image/png',
        dataBase64: shot.dataBase64,
        width: shot.width,
        height: shot.height,
        drawCalls: host.renderer.diagnostics.drawCalls,
      };
    }
    return host.renderer.captureViewPng(host.store.activeDoc, host.compileResult, req);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    if (temporarilyChanged) {
      host.session.setReadability({ lightingMode: prevLighting, sliceEnabled: prevSliceEn, sliceY: prevSliceY });
      host.syncUi();
      host.renderer.render(host.store.activeDoc, host.compileResult);
    }
  }
}

export async function handleLiveStudioCommand(
  host: StudioPanelHost,
  cmd: LiveStudioCommandMsg,
): Promise<LiveStudioCommandResult> {
  const doc = host.store.activeDoc;
  const args = cmd.payload ?? {};
  try {
    switch (cmd.action) {
      case 'set_camera': {
        if (args.frameDocument) {
          host.renderer.frameDocument(doc);
        } else if (typeof args.focusNodeId === 'string' && doc.nodes[args.focusNodeId]) {
          host.renderer.focusOnNode(doc.nodes[args.focusNodeId]!);
        }
        const t = asFiniteVec3(args.target);
        if (t) host.renderer.camera.target = t;
        if (typeof args.yaw === 'number' && Number.isFinite(args.yaw)) host.renderer.camera.yaw = args.yaw;
        if (typeof args.pitch === 'number' && Number.isFinite(args.pitch)) {
          host.renderer.camera.pitch = clampNum(args.pitch, -1.45, 1.45);
        }
        if (typeof args.dist === 'number' && Number.isFinite(args.dist)) {
          host.renderer.camera.dist = clampNum(args.dist, 3, 360);
        }
        const wp = asFiniteVec3(args.walkPos);
        if (wp) host.renderer.camera.walkPos = wp;
        if (typeof args.walkYaw === 'number' && Number.isFinite(args.walkYaw)) host.renderer.camera.walkYaw = args.walkYaw;
        if (typeof args.walkPitch === 'number' && Number.isFinite(args.walkPitch)) {
          host.renderer.camera.walkPitch = clampNum(args.walkPitch, -1.45, 1.45);
        }
        host.syncUi();
        host.renderer.render(doc, host.compileResult);
        await nextPaint();
        return { ok: true, data: { camera: { ...host.renderer.camera }, walkMode: host.renderer.walkMode } };
      }

      case 'set_view_mode': {
        const r = host.session.readability;
        if (args.lightingMode === 'lit' || args.lightingMode === 'torchlight' || args.lightingMode === 'fullbright') {
          r.lightingMode = args.lightingMode as LightingMode;
        }
        if (typeof args.sliceEnabled === 'boolean') r.sliceEnabled = args.sliceEnabled;
        if (typeof args.sliceY === 'number' && Number.isFinite(args.sliceY)) {
          r.sliceY = args.sliceY;
          r.sliceEnabled = true;
        }
        if (typeof args.sliceMinY === 'number' && Number.isFinite(args.sliceMinY)) {
          r.sliceMinY = args.sliceMinY;
        }
        if (typeof args.isolateLevel === 'boolean') {
          r.isolateLevel = args.isolateLevel;
          if (args.isolateLevel) r.sliceEnabled = true;
        }
        if (typeof args.floorBookmarkIndex === 'number' && Number.isInteger(args.floorBookmarkIndex)) {
          const bms = host.renderer.getFloorBookmarks(doc);
          const bm = bms[clampNum(args.floorBookmarkIndex, 0, Math.max(0, bms.length - 1))];
          if (bm) {
            r.sliceEnabled = true;
            r.sliceY = bm.sliceY;
            r.sliceMinY = Number((bm.floorY - 0.6).toFixed(1));
            r.isolateLevel = true;
            host.renderer.camera.target[1] = bm.floorY + 1.0;
          }
        }
        if (typeof args.cutaway === 'boolean') r.cutaway = args.cutaway;
        if (typeof args.soloBlock === 'boolean') r.soloBlock = args.soloBlock;
        if (typeof args.showBorders === 'boolean') r.showBorders = args.showBorders;
        if (typeof args.overworldSurroundings === 'boolean') r.overworldSurroundings = args.overworldSurroundings;
        if (typeof args.playabilityOverlay === 'boolean') r.playabilityOverlay = args.playabilityOverlay;
        if (args.overlayFilters && typeof args.overlayFilters === 'object') {
          const src = args.overlayFilters as Partial<OverlayFilters>;
          for (const key of ['grid', 'links', 'patrols', 'triggers', 'markers', 'sounds'] as const) {
            if (typeof src[key] === 'boolean') r.overlayFilters[key] = src[key]!;
          }
        }
        if (typeof args.patrolPreview === 'boolean') {
          host.patrolPreview = args.patrolPreview;
          host.renderer.setPatrolPreview(args.patrolPreview);
        }
        if (typeof args.minimapOpen === 'boolean') host.minimapOpen = args.minimapOpen;
        if (typeof args.inspectorOpen === 'boolean') host.inspectorOpen = args.inspectorOpen;
        if (args.inspectorTab === 'props' || args.inspectorTab === 'tree' || args.inspectorTab === 'files') {
          host.inspectorTab = args.inspectorTab as InspectorTab;
        }
        if (typeof args.agentPanelOpen === 'boolean') host.agentPanelOpen = args.agentPanelOpen;
        if (typeof args.libraryOpen === 'boolean') host.libraryOpen = args.libraryOpen;
        if (
          args.libraryTab === 'dungeons' ||
          args.libraryTab === 'blocks' ||
          args.libraryTab === 'rmb' ||
          args.libraryTab === 'assets' ||
          args.libraryTab === 'scenario' ||
          args.libraryTab === 'kits' ||
          args.libraryTab === 'parts'
        ) {
          host.libraryTab = args.libraryTab as LibraryTab;
        }
        if (typeof args.followAgentCamera === 'boolean') host.followAgentCamera = args.followAgentCamera;
        if (typeof args.overlayPopoverOpen === 'boolean') host.overlayPopoverOpen = args.overlayPopoverOpen;
        if (typeof args.missingPopoverOpen === 'boolean') host.missingPopoverOpen = args.missingPopoverOpen;
        if (typeof args.targetProfile === 'string' && args.targetProfile.trim() !== '') {
          const reqId = args.targetProfile.trim();
          if (!host.assets.forks.listVisibleForks().some((f) => f.id === reqId)) {
            await host.assets.forks.init();
            const cand = host.assets.forks.nearbyForks.find((c) => c.id === reqId);
            if (cand) {
              await host.assets.forks.addDetectedFork(cand);
            }
          }
          if (TARGET_PROFILES[reqId]) {
            host.target = reqId as TargetId;
            host.assets.activeTargetId = host.target;
            host.compileResult = await TARGET_PROFILES[host.target].compile(host.store.snapshot, host.compileOptions());
          }
        }
        if (args.targetProfile || r.overworldSurroundings) {
          const curSt = host.getStagesSnapshot().currentStage;
          const pf = computeOverworldPrefetchArgs(doc, curSt.kind, curSt.environment);
          await host.assets.forkGround.ensurePixelReady(host.target, pf.px, pf.py, {
            arena2FolderId: host.assets.folder?.id ?? null,
            locationRect: pf.locationRect,
            climateType: pf.climateType,
          });
          host.renderer.invalidateScene();
        }
        if (args.artifactPreviewPath === null) {
          host.closeArtifactPreview();
        } else if (typeof args.artifactPreviewPath === 'string' && args.artifactPreviewPath.trim()) {
          if (!host.compileResult) {
            host.compileResult = await TARGET_PROFILES[host.target].compile(host.store.snapshot, host.compileOptions());
          }
          host.openArtifactPreview(args.artifactPreviewPath.trim());
        }
        if (typeof args.walkMode === 'boolean' && args.walkMode !== host.renderer.walkMode) {
          host.toggleWalkMode();
        }
        if (args.easyBuild && typeof args.easyBuild === 'object') {
          host.easyBuild.applyAgentSettings(args.easyBuild as EasyBuildAgentSettings);
          if (host.easyBuild.enabled && doc.assetMode === 'arena2' && host.assets.connected) {
            const ghostMesh = host.assets.getArch3dMesh(host.easyBuild.activeModelId());
            if (ghostMesh) {
              await Promise.all(
                ghostMesh.subMeshes.map((sm) => host.assets.getTextureRgba(sm.textureArchive, sm.textureRecord, 'arena2', false)),
              );
            }
          }
        }
        if (typeof args.flyMode === 'boolean') {
          host.renderer.walkRuntime.flyMode = args.flyMode;
          host.renderer.walkRuntime.velY = 0;
        }
        if (args.simulateWalkAction === 'kill') {
          host.renderer.walkRuntime.simulateKill(doc, host.renderer.camera.walkPos);
        } else if (args.simulateWalkAction === 'trigger') {
          host.renderer.walkRuntime.simulateTrigger(doc, host.renderer.camera.walkPos);
        } else if (args.simulateWalkAction === 'reset') {
          host.resetWalkSimulation();
        }
        host.syncUi();
        host.renderer.render(doc, host.compileResult);
        await nextPaint();
        return {
          ok: true,
          data: {
            walkMode: host.renderer.walkMode,
            readability: { ...host.session.readability },
            minimapOpen: host.minimapOpen,
            inspectorOpen: host.inspectorOpen,
            inspectorTab: host.inspectorTab,
            agentPanelOpen: host.agentPanelOpen,
            patrolPreview: host.patrolPreview,
            target: host.target,
            forkGround: host.assets.forkGround.getState(host.target),
            editableBounds: host.renderer.getEditableBoundsInfo(),
            easyBuild: host.easyBuild.exportAgentState(),
            walkHud: host.renderer.walkMode ? host.renderer.walkRuntime.snapshotHud(doc, false) : null,
          },
        };
      }

      case 'select_nodes': {
        const rawIds = Array.isArray(args.nodeIds) ? args.nodeIds : [];
        const validIds = rawIds.map((x) => String(x)).filter((id) => Boolean(doc.nodes[id]));
        host.selectNodes(validIds);
        if (args.focus && validIds[0] && doc.nodes[validIds[0]]) {
          host.renderer.focusOnNode(doc.nodes[validIds[0]]!);
        }
        host.syncUi();
        host.renderer.render(doc, host.compileResult);
        await nextPaint();
        return { ok: true, data: { selectedNodeIds: [...host.selectedNodeIds] } };
      }

      case 'project_anchors': {
        await nextPaint();
        const yOffset = typeof args.yOffset === 'number' && Number.isFinite(args.yOffset) ? args.yOffset : 0.85;
        const points: Array<{ id: string; world: [number, number, number]; x: number; y: number; visible: boolean }> = [];
        if (Array.isArray(args.points)) {
          for (const rawPt of args.points) {
            if (!rawPt || typeof rawPt !== 'object') continue;
            const entry = rawPt as { id?: unknown; pos?: unknown };
            const pos = asFiniteVec3(entry.pos);
            if (!pos) continue;
            const proj = host.renderer.projectWorldToPage(pos);
            points.push({ id: String(entry.id ?? points.length), world: pos, ...proj });
          }
        }
        const nodes: Record<string, { world: [number, number, number]; x: number; y: number; visible: boolean; name: string; kind: string }> = {};
        if (Array.isArray(args.nodeIds)) {
          for (const rawId of args.nodeIds) {
            const id = String(rawId);
            const node = doc.nodes[id];
            if (!node) continue;
            const world: [number, number, number] = [node.t[0], node.t[1] + yOffset, node.t[2]];
            const proj = host.renderer.projectWorldToPage(world);
            nodes[id] = { world, ...proj, name: node.name, kind: node.kind };
          }
        }
        const elements: Record<string, { x: number; y: number; width: number; height: number; cx: number; cy: number }> = {};
        if (Array.isArray(args.selectors)) {
          for (const rawSel of args.selectors) {
            const sel = String(rawSel);
            const elDom = document.querySelector(sel);
            if (!elDom) continue;
            const r = elDom.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) continue;
            elements[sel] = {
              x: Number(r.left.toFixed(1)),
              y: Number(r.top.toFixed(1)),
              width: Number(r.width.toFixed(1)),
              height: Number(r.height.toFixed(1)),
              cx: Number((r.left + r.width * 0.5).toFixed(1)),
              cy: Number((r.top + r.height * 0.5).toFixed(1)),
            };
          }
        }
        return {
          ok: true,
          data: {
            viewport: {
              width: window.innerWidth,
              height: window.innerHeight,
              dpr: window.devicePixelRatio || 1,
            },
            points,
            nodes,
            elements,
          },
        };
      }
    }
    return { ok: false, error: `Unknown studio action '${String(cmd.action)}'` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
