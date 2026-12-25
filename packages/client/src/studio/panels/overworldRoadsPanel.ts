import {
  decodeTerrainBlob,
  encodeTerrainBlob,
  type RoadSurfaceKind,
  type StageRoadSpline,
  type Vec3,
} from '@astrolabe/core';
import { applyFoundationBlendSkirt, bakeRoadSplineIntoTerrain, foundationFootprint } from '@astrolabe/spatial';
import { clampNum, el } from '../app/dom.ts';
import { sha256HexSync } from '../app/stageController.ts';
import { createAccordionSection } from './accordion.ts';
import { bindNumberField, readNumber } from './numberField.ts';
import type { StudioPanelHost } from './types.ts';

const ROAD_SURFACES: ReadonlyArray<{ value: RoadSurfaceKind; label: string }> = [
  { value: 'road', label: 'Paved Road (46)' },
  { value: 'track', label: 'Dirt Track (11)' },
  { value: 'stone', label: 'Cobblestone (55)' },
];

function cloneRoads(host: StudioPanelHost): StageRoadSpline[] {
  return (host.getStagesSnapshot().currentStage.environment.roads ?? []).map((r) => ({
    ...r,
    points: r.points.map((p) => [p[0], p[1], p[2]] as Vec3),
  }));
}

function saveRoads(host: StudioPanelHost, nextRoads: StageRoadSpline[], label: string): void {
  host.store.transactStage(label, (draft) => {
    draft.environment.roads = nextRoads.length > 0 ? nextRoads : undefined;
  });
  const cur = host.getStagesSnapshot().currentStage;
  host.renderer.applyStageEnvironment?.(cur.kind, cur.environment, cur.id);
  host.renderer.invalidateScene();
  host.renderer.render(host.store.activeDoc, host.compileResult);
  host.syncUi();
}

function bakeTerrainMutation(
  host: StudioPanelHost,
  label: string,
  mutator: (
    data: ReturnType<typeof decodeTerrainBlob>,
    origin: [number, number],
  ) => { data: ReturnType<typeof decodeTerrainBlob>; modifiedCells: number },
): number {
  const ground = host.getStagesSnapshot().currentStage.environment.ground;
  if (ground.mode !== 'land') {
    host.showToast('Enable Sculptable Land first to bake roads or blend foundations.', 'warn');
    return 0;
  }
  const raw = host.store.blobs.get(ground.terrainBlobHash);
  if (!raw) {
    host.showToast('Terrain blob is missing.', 'error');
    return 0;
  }
  const data = decodeTerrainBlob(raw);
  const res = mutator(data, [...ground.config.origin] as [number, number]);
  if (res.modifiedCells <= 0) {
    host.showToast('No terrain cells needed updating.');
    return 0;
  }
  const bytes = encodeTerrainBlob(res.data);
  const hash = sha256HexSync(bytes);
  host.store.blobs.putSyncHash(hash, bytes);
  host.store.transactStage(label, (draft) => {
    draft.environment.ground = {
      mode: 'land',
      config: { ...ground.config },
      terrainBlobHash: hash,
    };
  });
  const cur = host.getStagesSnapshot().currentStage;
  host.renderer.applyStageEnvironment?.(cur.kind, cur.environment, cur.id);
  host.renderer.invalidateScene();
  host.renderer.render(host.store.activeDoc, host.compileResult);
  host.showToast(`${label} (${res.modifiedCells} cells).`);
  host.syncUi();
  return res.modifiedCells;
}

/** Builds the Overworld Roads & Paths accordion with spline controls and foundation skirt blending. */
export function buildOverworldRoadsSection(host: StudioPanelHost): HTMLElement {
  const roads = cloneRoads(host);
  const { section, body } = createAccordionSection('overworld-roads', 'Overworld Roads & Paths', 'route', {
    badge: String(roads.length),
  });

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.id = 'add-road-spline-btn';
  addBtn.className = 'solid teal-on';
  addBtn.textContent = 'Add Road Spline';
  addBtn.onclick = () => {
    const next = cloneRoads(host);
    const [tx, ty, tz] = host.renderer.camera.target;
    const cx = Math.round(tx);
    const cy = Math.round(ty);
    const cz = Math.round(tz);
    next.push({
      id: `road-${Date.now().toString(36).slice(-4)}-${next.length + 1}`,
      name: `Road ${next.length + 1}`,
      surface: 'road',
      widthM: 4.0,
      blendWidthM: 3.0,
      points: [
        [cx - 10, cy, cz - 8],
        [cx, cy, cz],
        [cx + 10, cy, cz + 6],
      ],
    });
    saveRoads(host, next, 'Add road spline');
  };
  body.appendChild(addBtn);

  const list = el('div', 'road-list');
  roads.forEach((road, ri) => {
    const card = el('div', 'road-card');
    card.dataset.roadId = road.id;

    const head = el('div', 'road-card-head');
    const nameIn = document.createElement('input');
    nameIn.type = 'text';
    nameIn.value = road.name;
    nameIn.setAttribute('aria-label', `Road name ${road.name}`);
    nameIn.onchange = () => {
      const next = cloneRoads(host);
      if (!next[ri]) return;
      next[ri]!.name = nameIn.value.trim() || next[ri]!.name;
      saveRoads(host, next, 'Rename road spline');
    };
    const surfSel = document.createElement('select');
    surfSel.setAttribute('aria-label', `Surface for ${road.name}`);
    for (const s of ROAD_SURFACES) {
      const opt = document.createElement('option');
      opt.value = s.value;
      opt.textContent = s.label;
      if (s.value === road.surface) opt.selected = true;
      surfSel.appendChild(opt);
    }
    surfSel.onchange = () => {
      const next = cloneRoads(host);
      if (!next[ri]) return;
      next[ri]!.surface = surfSel.value as RoadSurfaceKind;
      saveRoads(host, next, 'Change road surface');
    };
    head.append(nameIn, surfSel);

    const dimsRow = el('div', 'vec3-row');
    const makeNum = (tag: string, val: number, min: number, max: number, onCommit: (n: number) => void) => {
      const lbl = el('label', 'axis-input');
      lbl.appendChild(el('span', 'axis-tag', tag));
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.min = String(min);
      inp.max = String(max);
      inp.step = '0.5';
      inp.value = String(val);
      bindNumberField(inp, (n) => onCommit(clampNum(n, min, max)));
      lbl.appendChild(inp);
      return lbl;
    };
    dimsRow.append(
      makeNum('W', road.widthM, 1, 24, (w) => {
        const next = cloneRoads(host);
        if (!next[ri]) return;
        next[ri]!.widthM = w;
        saveRoads(host, next, 'Edit road width');
      }),
      makeNum('Bld', road.blendWidthM, 0.5, 24, (b) => {
        const next = cloneRoads(host);
        if (!next[ri]) return;
        next[ri]!.blendWidthM = b;
        saveRoads(host, next, 'Edit road blend');
      }),
    );

    const btnRow = el('div', 'road-card-btns');
    const addPtBtn = document.createElement('button');
    addPtBtn.type = 'button';
    addPtBtn.className = 'solid';
    addPtBtn.textContent = `+ Point (${road.points.length})`;
    addPtBtn.onclick = () => {
      const next = cloneRoads(host);
      const r = next[ri];
      if (!r) return;
      const last = r.points[r.points.length - 1] ?? [0, 0, 0];
      const prev = r.points[r.points.length - 2] ?? [last[0] - 6, last[1], last[2]];
      const dx = last[0] - prev[0];
      const dz = last[2] - prev[2];
      const len = Math.hypot(dx, dz) || 1;
      r.points.push([
        Number((last[0] + (dx / len) * 6).toFixed(2)),
        last[1],
        Number((last[2] + (dz / len) * 6).toFixed(2)),
      ]);
      saveRoads(host, next, 'Extend road spline');
    };
    const bakeBtn = document.createElement('button');
    bakeBtn.type = 'button';
    bakeBtn.className = 'solid teal-on';
    bakeBtn.dataset.bakeRoad = road.id;
    bakeBtn.textContent = 'Bake to Land';
    bakeBtn.onclick = () => {
      const now = cloneRoads(host).find((r) => r.id === road.id) ?? road;
      bakeTerrainMutation(host, `Bake road '${now.name}'`, (data, origin) =>
        bakeRoadSplineIntoTerrain(data, origin, now),
      );
    };
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'solid';
    delBtn.textContent = 'Delete';
    delBtn.onclick = () => {
      const next = cloneRoads(host).filter((r) => r.id !== road.id);
      saveRoads(host, next, 'Delete road spline');
    };
    btnRow.append(addPtBtn, bakeBtn, delBtn);

    card.append(head, dimsRow, btnRow);
    list.appendChild(card);
  });
  body.appendChild(list);

  body.appendChild(el('div', 'vec3-group-label', 'Smooth Foundation Skirt'));
  const skirtRow = el('div', 'road-skirt-row');
  const skirtIn = document.createElement('input');
  skirtIn.id = 'foundation-skirt-width';
  skirtIn.type = 'number';
  skirtIn.min = '1';
  skirtIn.max = '24';
  skirtIn.step = '0.5';
  skirtIn.value = String(host.session.foundationSkirtM);
  bindNumberField(skirtIn, (n) => (host.session.foundationSkirtM = clampNum(n, 1, 24)));
  skirtIn.setAttribute('aria-label', 'Foundation skirt width in meters');

  const blendBtn = document.createElement('button');
  blendBtn.type = 'button';
  blendBtn.id = 'blend-foundation-btn';
  blendBtn.className = 'solid';
  blendBtn.textContent = 'Blend Selected Foundation';
  blendBtn.onclick = () => {
    const sel = host.selectedNodeId ? host.store.activeDoc.nodes[host.selectedNodeId] : undefined;
    if (!sel) {
      host.showToast('Select a building or floor node first.', 'warn');
      return;
    }
    const footprint = foundationFootprint(sel, host.renderer.spatialWorld);
    const skirtM = clampNum(readNumber(skirtIn.value) ?? host.session.foundationSkirtM, 1, 24);
    bakeTerrainMutation(host, `Blend foundation for ${sel.name}`, (data, origin) =>
      applyFoundationBlendSkirt(data, origin, footprint, skirtM),
    );
  };
  skirtRow.append(el('span', 'field-label', 'Skirt (m)'), skirtIn, blendBtn);
  body.appendChild(skirtRow);
  return section;
}
