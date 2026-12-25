import {
  decodeTerrainBlob,
  sampleTerrainHeight,
  type AmbientSoundComponent,
  type DocComponent,
  type DocNode,
  type EncounterComponent,
  type FlatComponent,
  type LightComponent,
  type PrimComponent,
  type Vec3,
} from '@astrolabe/core';
import { deleteSelection } from '../app/deleteSelection.ts';
import { movingWith, placedPatch } from '../app/transformController.ts';
import { alignNodesToPlane, groundSnapNodes, mirrorNodesAcrossAxis, type BatchAlignMode } from '@astrolabe/spatial';
import { clampNum, el } from '../app/dom.ts';
import { createAccordionSection } from './accordion.ts';
import { createIconButton } from './icons.ts';
import { readNumber } from './numberField.ts';
import type { StudioPanelHost } from './types.ts';

const ENCOUNTER_BEHAVIORS: ReadonlyArray<NonNullable<EncounterComponent['behavior']>> = [
  'guard', 'patrol', 'ambush', 'boss',
];

function collectSelectedNodes(host: StudioPanelHost): DocNode[] {
  const doc = host.store.activeDoc;
  const out: DocNode[] = [];
  for (const id of host.selectedNodeIds) {
    const n = doc.nodes[id];
    if (n) out.push(n);
  }
  return out;
}

/** The value every entry has, or undefined when they differ. */
function sharedValue<T>(values: readonly T[]): T | undefined {
  return values.every((v) => v === values[0]) ? values[0] : undefined;
}

/** A blank field stands for values that differ. */
function makeBatchNumInput(id: string, value: number | undefined, opts: { min?: number; max?: number; step?: number; placeholder?: string } = {}): HTMLInputElement {
  const inp = document.createElement('input');
  inp.id = id;
  inp.type = 'number';
  inp.value = value === undefined ? '' : String(value);
  if (value === undefined) inp.placeholder = 'mixed';
  if (opts.min !== undefined) inp.min = String(opts.min);
  if (opts.max !== undefined) inp.max = String(opts.max);
  if (opts.step !== undefined) inp.step = String(opts.step);
  if (opts.placeholder) inp.placeholder = opts.placeholder;
  inp.defaultValue = inp.value;
  return inp;
}

/** The number the user typed over the shown one; blank or untouched is null. */
function editedNumber(inp: HTMLInputElement, min: number, max: number): number | null {
  const n = inp.value === inp.defaultValue ? null : readNumber(inp.value);
  return n === null ? null : clampNum(n, min, max);
}

/** Builds the multi-select batch editor accordion when two or more nodes are selected. */
export function buildBatchInspectorSection(host: StudioPanelHost): HTMLElement {
  const nodes = collectSelectedNodes(host);
  const ids = nodes.map((n) => n.id);
  const { section: sec, body } = createAccordionSection('batch-edit', 'MULTI-SELECT BATCH EDIT', 'layers', {
    badge: `${nodes.length} selected`,
  });
  sec.id = 'batch-inspector-section';

  // Layout buttons read the nodes as they are now, so an edit made since the build is kept.
  const current = (): DocNode[] => ids.flatMap((id) => host.store.activeDoc.nodes[id] ?? []);
  const componentsOf = <T>(kind: DocComponent['kind']): T[] =>
    nodes.flatMap((n) => n.components.filter((c) => c.kind === kind) as unknown as T[]);

  const applyBatch = (label: string, updater: (node: DocNode) => DocNode, invalidate = true, includeLocked = false) => {
    const free = includeLocked ? ids : current().filter((n) => !n.locked).map((n) => n.id);
    const count = host.store.batchUpdateNodes(free, (node) => {
      const next = updater(node);
      if (next.t === node.t && next.r === node.r && next.q === node.q && next.components === node.components) return next;
      // Records the original position, so Adopt can put an imported object back.
      const pin = host.promoteClassicPinToSet(node)?.find((c) => c.kind === 'classicPin');
      return pin ? { ...next, components: next.components.map((c) => (c.kind === 'classicPin' ? pin : c)) } : next;
    }, label);
    if (invalidate) host.renderer.invalidateScene();
    host.syncUi();
    const kept = ids.length - free.length;
    host.showToast(kept > 0 ? `${label} (${count} updated, ${kept} locked)` : `${label} (${count} updated)`);
    return count;
  };

  /** Writes only the changed fields to every selected component of one kind. */
  const applyFields = (kind: DocComponent['kind'], label: string, patch: Record<string, unknown>, invalidate: boolean) => {
    const changed = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== null));
    if (Object.keys(changed).length === 0) {
      host.showToast('Change a batch field first.');
      return;
    }
    applyBatch(`${label} (${Object.keys(changed).join(', ')})`, (n) =>
      n.components.some((c) => c.kind === kind)
        ? { ...n, components: n.components.map((c) => (c.kind === kind ? ({ ...c, ...changed } as DocComponent) : c)) }
        : n,
      invalidate,
    );
  };

  // Batch offset ΔX / ΔY / ΔZ
  body.appendChild(el('div', 'vec3-group-label', 'Offset Position (m)'));
  const offsetGrid = el('div', 'vec3-row');
  const dxIn = makeBatchNumInput('batch-offset-x', 0, { min: -1000, max: 1000, step: 0.5 });
  const dyIn = makeBatchNumInput('batch-offset-y', 0, { min: -1000, max: 1000, step: 0.5 });
  const dzIn = makeBatchNumInput('batch-offset-z', 0, { min: -1000, max: 1000, step: 0.5 });
  const wrapAxis = (axis: 'X' | 'Y' | 'Z', inp: HTMLInputElement) => {
    const lbl = document.createElement('label');
    lbl.className = 'axis-input';
    lbl.title = `Delta ${axis} (m)`;
    lbl.append(el('span', `axis-tag axis-${axis.toLowerCase()}`, `Δ${axis}`), inp);
    return lbl;
  };
  offsetGrid.append(wrapAxis('X', dxIn), wrapAxis('Y', dyIn), wrapAxis('Z', dzIn));
  const applyOffsetBtn = document.createElement('button');
  applyOffsetBtn.type = 'button';
  applyOffsetBtn.id = 'batch-apply-offset-btn';
  applyOffsetBtn.className = 'solid';
  applyOffsetBtn.textContent = 'Apply Offset';
  applyOffsetBtn.onclick = () => {
    const dx = readNumber(dxIn.value) ?? 0;
    const dy = readNumber(dyIn.value) ?? 0;
    const dz = readNumber(dzIn.value) ?? 0;
    if (dx === 0 && dy === 0 && dz === 0) return;
    const offsetAxis = (v: number, d: number): number => (d === 0 ? v : clampNum(Number((v + d).toFixed(2)), -10000, 10000));
    const targets = movingWith(host, ids);
    const label = `Offset ${nodes.length} nodes`;
    const count = host.store.batchUpdateNodes(targets, (node) => ({
      ...node,
      ...placedPatch(node, (p) => [offsetAxis(p[0], dx), offsetAxis(p[1], dy), offsetAxis(p[2], dz)]),
    }), label);
    host.renderer.invalidateScene();
    host.syncUi();
    const kept = current().filter((n) => n.locked).length;
    host.showToast(kept > 0 ? `${label} (${count} updated, ${kept} locked)` : `${label} (${count} updated)`);
  };
  body.append(offsetGrid, applyOffsetBtn);

  // Batch layout and alignment controls
  body.appendChild(el('div', 'vec3-group-label', 'Layout & Alignment'));
  const alignRow = el('div', 'batch-layout-grid');
  const mkLayoutBtn = (id: string, text: string, title: string, onclick: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.id = id;
    b.className = 'solid mini-btn';
    b.textContent = text;
    b.title = title;
    b.onclick = onclick;
    return b;
  };
  const boundsOf = (id: string) => host.renderer.spatialWorld?.nodeBounds(id);
  const runAlign = (mode: BatchAlignMode, label: string) => {
    const nextPos = alignNodesToPlane(current(), mode, { boundsOf });
    applyBatch(label, (n) => (nextPos[n.id] ? { ...n, t: nextPos[n.id]! } : n));
  };
  alignRow.append(
    mkLayoutBtn('batch-align-floor-btn', 'Floor', 'Align bottom of selected nodes to lowest floor plane', () => runAlign('floor', 'Align to floor')),
    mkLayoutBtn('batch-align-minx-btn', 'Wall W', 'Align selected nodes to west (-X) outer plane', () => runAlign('minX', 'Align to west wall')),
    mkLayoutBtn('batch-align-maxx-btn', 'Wall E', 'Align selected nodes to east (+X) outer plane', () => runAlign('maxX', 'Align to east wall')),
    mkLayoutBtn('batch-align-minz-btn', 'Wall S', 'Align selected nodes to south (-Z) outer plane', () => runAlign('minZ', 'Align to south wall')),
    mkLayoutBtn('batch-align-maxz-btn', 'Wall N', 'Align selected nodes to north (+Z) outer plane', () => runAlign('maxZ', 'Align to north wall')),
  );

  const transformRow = el('div', 'batch-layout-grid');
  const runGroundSnap = () => {
    const ground = host.getStagesSnapshot?.().currentStage.environment.ground;
    let cachedLand: ReturnType<typeof decodeTerrainBlob> | null = null;
    if (ground?.mode === 'land') {
      const raw = host.store.blobs.get(ground.terrainBlobHash);
      if (raw) {
        try {
          cachedLand = decodeTerrainBlob(raw);
        } catch {
          cachedLand = null;
        }
      }
    }
    const selSet = new Set(ids);
    const nextPos = groundSnapNodes(current(), (x, z, curY) => {
      if (ground?.mode === 'land' && cachedLand) {
        return sampleTerrainHeight(cachedLand, x, z, ground.config.origin) ?? ground.config.baseY;
      }
      if (ground?.mode === 'groundSnap') return ground.padY;
      const hit = host.renderer.spatialWorld
        ?.floorsAt(x, z, { maxY: curY + 4.0, includeShell: true })
        .find((f) => !selSet.has(f.nodeId));
      return hit ? hit.y : 0;
    }, boundsOf);
    applyBatch('Ground-snap selection', (n) => (nextPos[n.id] ? { ...n, t: nextPos[n.id]! } : n));
  };
  const runMirror = (axis: 'x' | 'z') => {
    const mirrored = mirrorNodesAcrossAxis(current(), axis);
    applyBatch(`Mirror selection across ${axis.toUpperCase()}`, (n) => {
      const m = mirrored[n.id];
      if (!m) return n;
      const components = (m.components ?? n.components).map((c) => {
        if (c.kind !== 'flat' || !(c as FlatComponent).npcProfile || (c as FlatComponent).npcProfile?.yawDeg === undefined) {
          return c;
        }
        const f = c as FlatComponent;
        const yaw = f.npcProfile!.yawDeg!;
        const nextYaw = axis === 'x' ? -yaw : 180 - yaw;
        return { ...f, npcProfile: { ...f.npcProfile!, yawDeg: Number((((nextYaw + 180) % 360 + 360) % 360 - 180).toFixed(1)) } };
      });
      return { ...n, t: m.t, r: m.r, q: m.q, components };
    });
    const turned = nodes.filter((n) => mirrored[n.id]?.rotatedOnly).map((n) => n.name);
    if (turned.length > 0) {
      host.showToast(`Moved and turned but not mirrored: ${turned.join(', ')}. Check these shapes by hand.`, 'warn');
    }
  };
  transformRow.append(
    mkLayoutBtn('batch-ground-snap-btn', 'Ground Snap', 'Snap bottom of each selected node to underlying ground or floor', runGroundSnap),
    mkLayoutBtn('batch-mirror-x-btn', 'Mirror X', 'Mirror selection positions and headings across group X center', () => runMirror('x')),
    mkLayoutBtn('batch-mirror-z-btn', 'Mirror Z', 'Mirror selection positions and headings across group Z center', () => runMirror('z')),
  );
  body.append(alignRow, transformRow);

  // Batch Visible / Locked toggles
  const stateRow = el('div', 'pin-btn-row');
  const mkStateBtn = (id: string, text: string, onclick: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.id = id;
    b.className = 'solid mini-btn';
    b.textContent = text;
    b.onclick = onclick;
    return b;
  };
  const anyHidden = nodes.some((n) => n.visible === false);
  const anyUnlocked = nodes.some((n) => !n.locked);
  stateRow.append(
    mkStateBtn('batch-visible-btn', anyHidden ? 'Visible: On' : 'Visible: Off', () => {
      applyBatch(anyHidden ? 'Show selected nodes' : 'Hide selected nodes', (n) => ({ ...n, visible: anyHidden }));
    }),
    mkStateBtn('batch-locked-btn', anyUnlocked ? 'Lock All' : 'Unlock All', () => {
      applyBatch(anyUnlocked ? 'Lock selected nodes' : 'Unlock selected nodes', (n) => ({ ...n, locked: anyUnlocked }), false, true);
    }),
  );
  body.appendChild(stateRow);

  // Conditional batch Texture for prim nodes
  const firstPrim = nodes.map((n) => n.components.find((c) => c.kind === 'prim') as PrimComponent | undefined).find(Boolean);
  if (firstPrim) {
    body.appendChild(el('div', 'vec3-group-label', 'Batch Prim Texture'));
    const texRow = el('div', 'insp-split-2');
    const archWrap = document.createElement('label');
    archWrap.className = 'num-field';
    const prims = componentsOf<PrimComponent>('prim');
    const archIn = makeBatchNumInput('batch-tex-archive', sharedValue(prims.map((p) => p.textureArchive)), { min: 0, max: 999, step: 1 });
    archWrap.append(el('span', undefined, 'Archive'), archIn);
    const recWrap = document.createElement('label');
    recWrap.className = 'num-field';
    const recIn = makeBatchNumInput('batch-tex-record', sharedValue(prims.map((p) => p.textureRecord)), { min: 0, max: 999, step: 1 });
    recWrap.append(el('span', undefined, 'Record'), recIn);
    texRow.append(archWrap, recWrap);
    const applyTexBtn = document.createElement('button');
    applyTexBtn.type = 'button';
    applyTexBtn.id = 'batch-apply-texture-btn';
    applyTexBtn.className = 'solid mini-btn';
    applyTexBtn.textContent = 'Apply Texture';
    applyTexBtn.onclick = () => {
      const archive = editedNumber(archIn, 0, 999);
      const record = editedNumber(recIn, 0, 999);
      applyFields('prim', 'Batch texture', {
        textureArchive: archive === null ? null : Math.round(archive),
        textureRecord: record === null ? null : Math.round(record),
      }, true);
    };
    body.append(texRow, applyTexBtn);
  }

  // Conditional batch Light for light nodes
  const firstLight = nodes.map((n) => n.components.find((c) => c.kind === 'light') as LightComponent | undefined).find(Boolean);
  if (firstLight) {
    body.appendChild(el('div', 'vec3-group-label', 'Batch Point Light'));
    const lightRow = el('div', 'insp-split-2');
    const radWrap = document.createElement('label');
    radWrap.className = 'num-field';
    const lights = componentsOf<LightComponent>('light');
    const hexOf = (l: LightComponent): string => (l.color && /^#[0-9a-f]{6}$/i.test(l.color) ? l.color : '#ffc770');
    const color = sharedValue(lights.map(hexOf));
    const radIn = makeBatchNumInput('batch-light-radius', sharedValue(lights.map((l) => clampNum(Number(l.radius) || 8, 1, 24))), { min: 1, max: 24, step: 0.5 });
    radWrap.append(el('span', undefined, 'Radius (m)'), radIn);
    const colWrap = document.createElement('label');
    colWrap.className = 'num-field';
    const colIn = document.createElement('input');
    colIn.id = 'batch-light-color';
    colIn.type = 'color';
    colIn.value = color ?? hexOf(firstLight);
    const shownColor = colIn.value;
    let colorTouched = false;
    colIn.oninput = colIn.onchange = () => { colorTouched = true; };
    colWrap.append(el('span', undefined, color === undefined ? 'Color (mixed)' : 'Color'), colIn);
    lightRow.append(radWrap, colWrap);
    const applyLightBtn = document.createElement('button');
    applyLightBtn.type = 'button';
    applyLightBtn.id = 'batch-apply-light-btn';
    applyLightBtn.className = 'solid mini-btn';
    applyLightBtn.textContent = 'Apply Light';
    applyLightBtn.onclick = () => {
      applyFields('light', 'Batch light', {
        radius: editedNumber(radIn, 1, 24),
        color: colorTouched || colIn.value !== shownColor ? colIn.value : null,
      }, true);
    };
    body.append(lightRow, applyLightBtn);
  }

  // Conditional batch Encounter for encounter nodes
  const firstEnc = nodes.map((n) => n.components.find((c) => c.kind === 'encounter') as EncounterComponent | undefined).find(Boolean);
  if (firstEnc) {
    body.appendChild(el('div', 'vec3-group-label', 'Batch Encounter'));
    const encRow = el('div', 'insp-split-2');
    const behWrap = document.createElement('label');
    behWrap.className = 'num-field';
    const behSel = document.createElement('select');
    behSel.id = 'batch-encounter-behavior';
    const encounters = componentsOf<EncounterComponent>('encounter');
    const behavior = sharedValue(encounters.map((e) => e.behavior ?? 'guard'));
    if (behavior === undefined) {
      const mixed = document.createElement('option');
      mixed.value = '';
      mixed.textContent = 'mixed';
      mixed.disabled = true;
      mixed.selected = true;
      behSel.appendChild(mixed);
    }
    for (const b of ENCOUNTER_BEHAVIORS) {
      const opt = document.createElement('option');
      opt.value = b;
      opt.textContent = b;
      if (behavior === b) opt.selected = true;
      behSel.appendChild(opt);
    }
    const shownBehavior = behSel.value;
    behWrap.append(el('span', undefined, 'Behavior'), behSel);
    const tierWrap = document.createElement('label');
    tierWrap.className = 'num-field';
    const tierIn = makeBatchNumInput('batch-encounter-tier', sharedValue(encounters.map((e) => e.levelTier)), { min: 1, max: 20, step: 1 });
    tierWrap.append(el('span', undefined, 'Level Tier'), tierIn);
    encRow.append(behWrap, tierWrap);
    const applyEncBtn = document.createElement('button');
    applyEncBtn.type = 'button';
    applyEncBtn.id = 'batch-apply-encounter-btn';
    applyEncBtn.className = 'solid mini-btn';
    applyEncBtn.textContent = 'Apply Encounter';
    applyEncBtn.onclick = () => {
      const tier = editedNumber(tierIn, 1, 20);
      applyFields('encounter', 'Batch encounter', {
        behavior: behSel.value !== shownBehavior ? behSel.value : null,
        levelTier: tier === null ? null : Math.round(tier),
      }, false);
    };
    body.append(encRow, applyEncBtn);
  }

  // Conditional batch Ambient Sound for sound emitter nodes
  const firstSound = nodes.map((n) => n.components.find((c) => c.kind === 'ambientSound') as AmbientSoundComponent | undefined).find(Boolean);
  if (firstSound) {
    body.appendChild(el('div', 'vec3-group-label', 'Batch Ambient Sound'));
    const sndRow = el('div', 'insp-split-2');
    const sRadWrap = document.createElement('label');
    sRadWrap.className = 'num-field';
    const sounds = componentsOf<AmbientSoundComponent>('ambientSound');
    const volumeOf = (c: AmbientSoundComponent): number =>
      clampNum(Number.isFinite(Number(c.volume)) ? Number(c.volume) : 0.75, 0, 1);
    const sRadIn = makeBatchNumInput('batch-sound-radius', sharedValue(sounds.map((c) => clampNum(Number(c.radius) || 14, 1, 60))), { min: 1, max: 60, step: 0.5 });
    sRadWrap.append(el('span', undefined, 'Radius (m)'), sRadIn);
    const sVolWrap = document.createElement('label');
    sVolWrap.className = 'num-field';
    const sVolIn = makeBatchNumInput('batch-sound-volume', sharedValue(sounds.map(volumeOf)), { min: 0, max: 1, step: 0.05 });
    sVolWrap.append(el('span', undefined, 'Volume'), sVolIn);
    sndRow.append(sRadWrap, sVolWrap);
    const applySndBtn = document.createElement('button');
    applySndBtn.type = 'button';
    applySndBtn.id = 'batch-apply-sound-btn';
    applySndBtn.className = 'solid mini-btn';
    applySndBtn.textContent = 'Apply Sound';
    applySndBtn.onclick = () => {
      applyFields('ambientSound', 'Batch sound', {
        radius: editedNumber(sRadIn, 1, 60),
        volume: editedNumber(sVolIn, 0, 1),
      }, false);
    };
    body.append(sndRow, applySndBtn);
  }

  // Batch actions: Copy, Link, Unlink, Delete Selected
  const actionRow = el('div', 'pin-btn-row');
  const copyBtn = createIconButton('copy', {
    id: 'batch-copy-btn',
    label: 'Copy',
    shortcut: 'Ctrl+C',
    className: 'solid mini-btn',
    iconSize: 12,
  });
  copyBtn.onclick = () => { host.copySelection(); };

  const linkBtn = createIconButton('link', {
    id: 'batch-link-btn',
    label: 'Link',
    shortcut: 'Ctrl+L',
    className: 'solid mini-btn',
    iconSize: 12,
  });
  linkBtn.onclick = () => {
    if (host.store.linkNodes(ids)) {
      host.showToast(`Linked ${ids.length} nodes`);
      host.syncUi();
    }
  };

  const unlinkBtn = document.createElement('button');
  unlinkBtn.type = 'button';
  unlinkBtn.id = 'batch-unlink-btn';
  unlinkBtn.className = 'solid mini-btn';
  unlinkBtn.textContent = 'Unlink';
  unlinkBtn.disabled = !nodes.some((n) => Boolean(n.linkGroupId));
  unlinkBtn.onclick = () => {
    host.store.unlinkNodes(ids);
    host.showToast('Unlinked selected nodes');
    host.syncUi();
  };

  const delBtn = createIconButton('trash', {
    id: 'batch-delete-btn',
    label: 'Delete Selected',
    className: 'solid mini-btn danger-btn',
    iconSize: 12,
  });
  delBtn.onclick = () => {
    deleteSelection(host, ids);
  };

  actionRow.append(copyBtn, linkBtn, unlinkBtn, delBtn);
  body.appendChild(actionRow);
  return sec;
}
