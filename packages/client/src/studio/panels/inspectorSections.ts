import {
  fileRotToDeg,
  nodeFileRotation,
  listAllNodes,
  type ActionLinkComponent,
  type ClassicPinComponent,
  type DocNode,
  type FaceUvAlign,
  type PrimComponent,
  type PrimShape,
} from '@astrolabe/core';
import { isClassicTeleportAction } from '@astrolabe/spatial';
import { ACTION_FLAG_OPTIONS, clampNum, el, suffixIds } from '../app/dom.ts';
import { deleteSelection } from '../app/deleteSelection.ts';
import { duplicateSelection } from '../app/duplicateSelection.ts';
import { moveNodes, rotateNodes } from '../app/transformController.ts';
import { DUNGEON_FACE_TEXTURES } from '../assetCatalog.ts';
import { describeActionPreviewMotion } from '../render/actionPreview.ts';
import { createAccordionSection } from './accordion.ts';
import { createIconButton } from './icons.ts';
import { bindInputGesture } from './inputGesture.ts';
import { bindNumberField } from './numberField.ts';
import { createSoundPickerRow } from './soundPicker.ts';
import type { StudioPanelHost } from './types.ts';

export function buildTransformSection(host: StudioPanelHost, sel: DocNode): HTMLElement {
  const { section: sec, body } = createAccordionSection('transform', 'Transform', 'move-3d', { badge: 'm / deg' });

  const posLbl = el('div', 'vec3-group-label', 'Position (m)');
  const posGrid = document.createElement('div');
  posGrid.className = 'vec3-row';
  (['X', 'Y', 'Z'] as const).forEach((axis, i) => {
    const wrap = document.createElement('label');
    wrap.className = 'axis-input';
    wrap.title = `Position ${axis} (m)`;
    const tag = el('span', `axis-tag axis-${axis.toLowerCase()}`, axis);
    const input = document.createElement('input');
    input.type = 'number';
    input.step = '0.25';
    input.min = '-10000';
    input.max = '10000';
    input.value = String(sel.t[i]!);
    bindNumberField(input, (parsed) => {
      const nextVal = clampNum(parsed, -10000, 10000);
      const delta = nextVal - (host.store.activeDoc.nodes[sel.id] ?? sel).t[i]!;
      moveNodes(host.store, host.linkedTargetsOf(sel.id), i as 0 | 1 | 2, delta, `Move ${sel.name}`);
      return nextVal;
    });
    wrap.append(tag, input);
    posGrid.appendChild(wrap);
  });

  const degs = fileRotToDeg(nodeFileRotation(sel));
  const rotLbl = el('div', 'vec3-group-label', 'Rotation (deg)');
  const rotGrid = document.createElement('div');
  rotGrid.className = 'vec3-row';
  (
    [
      { full: 'Pitch', short: 'P', cls: 'axis-x' },
      { full: 'Yaw', short: 'Y', cls: 'axis-y' },
      { full: 'Roll', short: 'R', cls: 'axis-z' },
    ] as const
  ).forEach((axis, i) => {
    const wrap = document.createElement('label');
    wrap.className = 'axis-input';
    wrap.title = `${axis.full} (deg)`;
    const tag = el('span', `axis-tag ${axis.cls}`, axis.short);
    const input = document.createElement('input');
    input.type = 'number';
    input.step = '5';
    input.min = '-3600';
    input.max = '3600';
    input.value = String(Math.round(degs[i]!));
    bindNumberField(input, (parsed) => {
      const targetDeg = clampNum(parsed, -3600, 3600);
      const deltaDeg = targetDeg - fileRotToDeg(nodeFileRotation(host.store.activeDoc.nodes[sel.id] ?? sel))[i]!;
      const targets = host.renderer.subSelect === 'face' ? [sel.id] : host.linkedTargetsOf(sel.id);
      rotateNodes(host.store, targets, sel.id, i as 0 | 1 | 2, deltaDeg, `Rotate ${sel.name}`);
      return Math.round(targetDeg);
    });
    wrap.append(tag, input);
    rotGrid.appendChild(wrap);
  });

  body.append(posLbl, posGrid, rotLbl, rotGrid);
  return sec;
}

export function buildSelectionActionsSection(host: StudioPanelHost, sel: DocNode): HTMLElement {
  const count = host.selectedNodeIds.size || 1;
  const groupSuffix = sel.linkGroupId ? ` · G${sel.linkGroupId}` : '';
  const { section: sec, body } = createAccordionSection('selection', 'Selection & Linkset', 'link', {
    badge: `${count} sel${groupSuffix}`,
  });

  const row = document.createElement('div');
  row.className = 'pin-btn-row';

  const dupBtn = createIconButton('copy', {
    id: 'duplicate-node-btn',
    label: 'Duplicate',
    shortcut: 'Ctrl+D',
    className: 'solid',
    iconSize: 13,
  });
  dupBtn.onclick = () => duplicateSelection(host, host.selectedNodeIds.size > 0 ? [...host.selectedNodeIds] : [sel.id]);

  const linkBtn = createIconButton('link', {
    id: 'link-nodes-btn',
    label: 'Link',
    shortcut: 'Ctrl+L',
    className: 'solid',
    iconSize: 13,
  });
  linkBtn.disabled = host.selectedNodeIds.size < 2;
  linkBtn.onclick = () => {
    const ids = [...host.selectedNodeIds];
    if (host.store.linkNodes(ids)) {
      host.showToast(`Linked ${ids.length} nodes`);
    }
  };

  const unlinkBtn = document.createElement('button');
  unlinkBtn.type = 'button';
  unlinkBtn.id = 'unlink-nodes-btn';
  unlinkBtn.className = 'solid';
  unlinkBtn.textContent = 'Unlink';
  unlinkBtn.disabled = !sel.linkGroupId;
  unlinkBtn.onclick = () => {
    const ids = host.selectedNodeIds.size > 0 ? [...host.selectedNodeIds] : [sel.id];
    host.store.unlinkNodes(ids);
    host.showToast('Unlinked nodes');
  };

  const delBtn = createIconButton('trash', {
    id: 'delete-node-btn',
    label: 'Delete',
    className: 'solid',
    iconSize: 13,
  });
  delBtn.disabled = sel.id === host.store.activeDoc.focusNodeId;
  delBtn.onclick = () => {
    deleteSelection(host, host.selectedNodeIds.size > 0 ? [...host.selectedNodeIds] : [sel.id]);
  };

  const lockBtn = document.createElement('button');
  lockBtn.type = 'button';
  lockBtn.id = 'lock-node-btn';
  lockBtn.className = sel.locked ? 'teal-on' : 'solid';
  lockBtn.textContent = sel.locked ? 'Unlock' : 'Lock';
  lockBtn.title = 'A locked object cannot be moved, edited, or deleted here';
  lockBtn.onclick = () => {
    host.store.updateNode(sel.id, { locked: !sel.locked }, `${sel.locked ? 'Unlock' : 'Lock'} ${sel.name}`);
    host.syncUi();
  };

  row.append(dupBtn, linkBtn, unlinkBtn, lockBtn, delBtn);
  body.appendChild(row);
  return sec;
}

/** Writes one change to the node's prim as it is now, not as it was when the panel was built. */
function patchPrimNode(host: StudioPanelHost, sel: DocNode, patch: (cur: PrimComponent) => PrimComponent, label: string): void {
  const node = host.store.activeDoc.nodes[sel.id] ?? sel;
  const components = node.components.map((c) => (c.kind === 'prim' ? patch(c) : c));
  host.store.updateNode(sel.id, { components }, label);
}

export function buildPrimShapeSection(host: StudioPanelHost, sel: DocNode, prim: PrimComponent): HTMLElement {
  const { section: sec, body } = createAccordionSection('prim-shape', 'Advanced Shape', 'shapes', {
    badge: prim.shape,
  });

  const shapeSelect = document.createElement('select');
  (['box', 'cylinder', 'wedge', 'prism', 'cone', 'archway'] as PrimShape[]).forEach((sh) => {
    const opt = document.createElement('option');
    opt.value = sh;
    opt.textContent = sh;
    if (prim.shape === sh) opt.selected = true;
    shapeSelect.appendChild(opt);
  });
  shapeSelect.onchange = () => {
    patchPrimNode(host, sel, (cur) => ({ ...cur, shape: shapeSelect.value as PrimShape }), `Shape ${shapeSelect.value}`);
  };
  body.appendChild(shapeSelect);

  const makeSlider = (
    label: string,
    value: number,
    min: number,
    max: number,
    step: number,
    patchPrim: (cur: PrimComponent, val: number) => PrimComponent,
  ) => {
    const row = document.createElement('div');
    row.className = 'slider-row';
    const span = el('span', undefined, label);
    const range = document.createElement('input');
    range.type = 'range';
    range.min = String(min);
    range.max = String(max);
    range.step = String(step);
    range.value = String(value);
    const valLbl = el('span', undefined, String(value));
    bindInputGesture(host, range, `Adjust ${label.toLowerCase()}`, () => {
      const num = Number(range.value);
      valLbl.textContent = String(num);
      const curNode = host.store.activeDoc.nodes[sel.id];
      if (!curNode) return;
      const nextComps = curNode.components.map((c) => (c.kind === 'prim' ? patchPrim(c, num) : c));
      host.store.updateNodeCoalesced(sel.id, { components: nextComps }, `Adjust ${label.toLowerCase()}`);
    });
    row.append(span, range, valLbl);
    return row;
  };

  body.appendChild(makeSlider('Hollow', prim.hollow ?? 0, 0, 0.85, 0.05, (p, v) => ({ ...p, hollow: v })));
  body.appendChild(makeSlider('Taper', prim.taper?.[0] ?? 0, -0.6, 0.6, 0.05, (p, v) => ({ ...p, taper: [v, v] })));
  body.appendChild(makeSlider('Twist', prim.twist ?? 0, -90, 90, 5, (p, v) => ({ ...p, twist: v })));
  return sec;
}

export function buildFacePainterSection(host: StudioPanelHost, sel: DocNode, prim: PrimComponent): HTMLElement {
  const faceIndex = host.renderer.selectedFaceIndex;
  const currentTex = prim.faceTextures?.[faceIndex] ?? [prim.textureArchive, prim.textureRecord];
  const currentUv: FaceUvAlign = prim.faceUvs?.[faceIndex] ?? { scale: [1, 1], offset: [0, 0], angle: 0 };
  const { section: sec, body } = createAccordionSection('face-painter', 'Face Texture & UV', 'palette', {
    badge: `#${faceIndex} · ${currentTex[0]}.${currentTex[1]}`,
  });
  sec.id = 'face-paint-section';

  const updateFaceUv = (patch: (uv: Required<FaceUvAlign>) => Partial<FaceUvAlign>) => {
    patchPrimNode(host, sel, (cur) => {
      const uv = cur.faceUvs?.[faceIndex];
      const now = { scale: uv?.scale ?? [1, 1], offset: uv?.offset ?? [0, 0], angle: uv?.angle ?? 0 } as Required<FaceUvAlign>;
      return { ...cur, faceUvs: { ...(cur.faceUvs ?? {}), [faceIndex]: { ...now, ...patch(now) } } };
    }, `Align face #${faceIndex} UV`);
    host.renderer.invalidateScene();
  };

  const uvGrid = document.createElement('div');
  uvGrid.className = 'vec3-row';
  const makeUvInput = (lbl: string, id: string, val: number, step: number, onSet: (n: number) => void) => {
    const wrap = document.createElement('label');
    wrap.className = 'num-field';
    wrap.appendChild(el('span', undefined, lbl));
    const input = document.createElement('input');
    input.id = id;
    input.type = 'number';
    input.step = String(step);
    input.value = String(val);
    bindNumberField(input, onSet);
    wrap.appendChild(input);
    return wrap;
  };
  uvGrid.append(
    makeUvInput('Scale U', 'face-uv-scale-u', currentUv.scale?.[0] ?? 1, 0.25, (n) =>
      updateFaceUv((uv) => ({ scale: [clampNum(n, 0.1, 16), uv.scale[1]] })),
    ),
    makeUvInput('Scale V', 'face-uv-scale-v', currentUv.scale?.[1] ?? 1, 0.25, (n) =>
      updateFaceUv((uv) => ({ scale: [uv.scale[0], clampNum(n, 0.1, 16)] })),
    ),
    makeUvInput('Angle°', 'face-uv-angle', currentUv.angle ?? 0, 15, (n) =>
      updateFaceUv(() => ({ angle: clampNum(n, -360, 360) })),
    ),
  );
  const uvOffsetRow = document.createElement('div');
  uvOffsetRow.className = 'vec3-row';
  uvOffsetRow.append(
    makeUvInput('Offset U', 'face-uv-offset-u', currentUv.offset?.[0] ?? 0, 0.1, (n) =>
      updateFaceUv((uv) => ({ offset: [clampNum(n, -16, 16), uv.offset[1]] })),
    ),
    makeUvInput('Offset V', 'face-uv-offset-v', currentUv.offset?.[1] ?? 0, 0.1, (n) =>
      updateFaceUv((uv) => ({ offset: [uv.offset[0], clampNum(n, -16, 16)] })),
    ),
  );
  body.append(uvGrid, uvOffsetRow);

  const grid = document.createElement('div');
  grid.className = 'face-swatch-grid';
  const mode = host.session.assetMode;
  for (const sw of DUNGEON_FACE_TEXTURES) {
    const btn = document.createElement('button');
    btn.className = 'face-swatch-btn';
    btn.dataset.faceTex = `${sw.archive}:${sw.record}`;
    if (currentTex[0] === sw.archive && currentTex[1] === sw.record) btn.classList.add('active');
    const img = document.createElement('img');
    img.alt = sw.label;
    void host.assets.getTextureThumbnailUrl(sw.archive, sw.record, mode).then((url) => {
      if (img.isConnected) img.src = url;
    });
    const span = document.createElement('span');
    span.textContent = sw.label;
    btn.append(img, span);
    btn.onclick = () => {
      patchPrimNode(host, sel, (cur) => ({
        ...cur,
        faceTextures: { ...(cur.faceTextures ?? {}), [faceIndex]: [sw.archive, sw.record] as [number, number] },
      }), `Paint face #${faceIndex} (${sw.archive}.${sw.record})`);
      host.renderer.invalidateScene();
      host.renderer.render(host.store.activeDoc, host.compileResult);
      host.showToast(`Painted face #${faceIndex} with ${sw.label}`);
    };
    grid.appendChild(btn);
  }
  body.appendChild(grid);
  return sec;
}

export function buildClassicPinSection(host: StudioPanelHost, sel: DocNode, pin: ClassicPinComponent): HTMLElement {
  const { section: sec, body } = createAccordionSection('classic-pin', 'Classic Override', 'pin', {
    badge: `${pin.blockName} · ${pin.mode}`,
  });
  const row = document.createElement('div');
  row.className = 'pin-btn-row';

  const setBtn = document.createElement('button');
  setBtn.id = 'pin-set-btn';
  setBtn.className = 'solid';
  setBtn.textContent = 'Set Override';
  setBtn.onclick = () => host.setClassicPinMode(host.store.activeDoc.nodes[sel.id] ?? sel, 'set');

  const hideBtn = document.createElement('button');
  hideBtn.id = 'pin-hide-btn';
  hideBtn.className = 'solid';
  hideBtn.textContent = 'Hide Classic';
  hideBtn.onclick = () => host.setClassicPinMode(host.store.activeDoc.nodes[sel.id] ?? sel, 'hide');

  const revertBtn = document.createElement('button');
  revertBtn.id = 'pin-revert-btn';
  revertBtn.className = 'solid';
  revertBtn.textContent = 'Revert';
  revertBtn.onclick = () => host.setClassicPinMode(host.store.activeDoc.nodes[sel.id] ?? sel, 'adopt');

  row.append(setBtn, hideBtn, revertBtn);
  body.appendChild(row);
  return sec;
}

export function buildActionLinkSection(host: StudioPanelHost, sel: DocNode): HTMLElement {
  const doc = host.store.activeDoc;
  const existing = sel.components.filter((c) => c.kind === 'actionLink');
  const { section: sec, body } = createAccordionSection('action-link', 'RDB Action Chain', 'git-branch', {
    badge: `${existing.length} linked`,
  });

  const slots = sel.components.flatMap((c, index) => (c.kind === 'actionLink' ? [{ al: c, index }] : []));
  slots.forEach(({ al, index }, nth) => {
    const box = el('div', 'action-link-item');
    body.appendChild(box);
    const tgtName = al.targetNodeId ? (doc.nodes[al.targetNodeId]?.name ?? al.targetNodeId) : 'Self';
    const flagLabel = ACTION_FLAG_OPTIONS.find((f) => f.value === al.actionFlag)?.label ?? `0x${al.actionFlag.toString(16)}`;
    const chip = document.createElement('div');
    chip.className = 'action-link-row';
    chip.appendChild(el('span', undefined, `${flagLabel} -> ${tgtName} (${al.duration} ticks)`));
    const rm = document.createElement('button');
    rm.textContent = 'Remove';
    rm.onclick = () => {
      const node = host.store.activeDoc.nodes[sel.id] ?? sel;
      const base = host.promoteClassicPinToSet(node) ?? node.components;
      const next = base.filter((c, i) => i !== index || c.kind !== 'actionLink');
      host.store.updateNode(sel.id, { components: next }, `Remove action link on ${sel.name}`);
      host.renderer.invalidateScene();
    };
    chip.appendChild(rm);
    box.appendChild(chip);

    const paramRow = el('div', 'vec3-row');
    const mkParam = (id: string, tag: string, val: number, onCommit: (n: number) => void, max?: number) => {
      const lbl = document.createElement('label');
      lbl.className = 'axis-input';
      const inp = document.createElement('input');
      inp.id = id;
      inp.type = 'number';
      inp.step = '1';
      inp.value = String(val);
      bindNumberField(inp, (parsed) => {
        const n = max === undefined ? Math.round(parsed) : Math.min(max, Math.max(0, Math.round(parsed)));
        onCommit(n);
        return n;
      });
      lbl.append(el('span', 'axis-tag', tag), inp);
      return lbl;
    };
    const updateAl = (patch: Partial<ActionLinkComponent>, label: string) => {
      const curNode = host.store.activeDoc.nodes[sel.id] ?? sel;
      const base = host.promoteClassicPinToSet(curNode) ?? curNode.components;
      const next = base.map((c, i) => (i === index && c.kind === 'actionLink' ? { ...c, ...patch } : c));
      host.store.updateNode(sel.id, { components: next }, label);
      host.renderer.invalidateScene();
      host.renderer.render(host.store.activeDoc, host.compileResult);
    };
    paramRow.append(
      mkParam('action-axis-input', 'Ax', al.axis, (axis) => updateAl({ axis }, `Set action axis on ${sel.name}`), 255),
      mkParam('action-duration-input', 'Dur', al.duration, (duration) => updateAl({ duration }, `Set action duration on ${sel.name}`)),
      mkParam('action-magnitude-input', 'Mag', al.magnitude, (magnitude) => updateAl({ magnitude }, `Set action magnitude on ${sel.name}`)),
    );
    box.appendChild(paramRow);

    if (!isClassicTeleportAction(al.actionFlag)) {
      const targetNode = al.targetNodeId && al.targetNodeId !== sel.id ? doc.nodes[al.targetNodeId] : undefined;
      const targetAl = targetNode?.components.find((c): c is ActionLinkComponent => c.kind === 'actionLink');
      const driveAl = targetAl && !isClassicTeleportAction(targetAl.actionFlag) ? targetAl : al;
      const curPct = Math.round(host.renderer.actionPreview.getProgress(sel.id) * 100);
      const previewRow = el('div', 'action-preview-strip');
      const previewHead = el('div', 'action-preview-head');
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.id = 'action-preview-toggle-btn';
      toggleBtn.className = curPct >= 50 ? 'solid teal-on' : 'solid';
      toggleBtn.textContent = curPct >= 50 ? 'Open' : 'Closed';
      const motionLbl = el('span', 'action-preview-motion', describeActionPreviewMotion(driveAl));
      const pctLbl = el('span', 'action-preview-pct', `${curPct}%`);
      pctLbl.id = 'action-preview-pct';
      const slider = document.createElement('input');
      slider.type = 'range';
      slider.id = 'action-preview-scrubber';
      slider.min = '0';
      slider.max = '100';
      slider.step = '1';
      slider.value = String(curPct);
      slider.setAttribute('aria-label', 'Action preview progress');
      const applyPct = (pct: number) => {
        const clamped = Math.max(0, Math.min(100, Math.round(pct)));
        host.renderer.actionPreview.setProgress(sel.id, clamped / 100);
        slider.value = String(clamped);
        pctLbl.textContent = `${clamped}%`;
        toggleBtn.textContent = clamped >= 50 ? 'Open' : 'Closed';
        toggleBtn.className = clamped >= 50 ? 'solid teal-on' : 'solid';
        host.renderer.render(host.store.activeDoc, host.compileResult);
      };
      toggleBtn.onclick = () => {
        const next = host.renderer.actionPreview.toggleOpenClosed(sel.id);
        applyPct(next * 100);
      };
      slider.oninput = () => applyPct(Number(slider.value));
      previewHead.append(toggleBtn, motionLbl, pctLbl);
      previewRow.append(previewHead, slider);
      box.appendChild(previewRow);
    }
    suffixIds(box, nth === 0 ? '' : `-${nth + 1}`);
  });

  const flagSel = document.createElement('select');
  flagSel.id = 'action-flag-select';
  for (const f of ACTION_FLAG_OPTIONS) {
    const opt = document.createElement('option');
    opt.value = String(f.value);
    opt.textContent = f.label;
    if (existing[0]?.actionFlag === f.value) opt.selected = true;
    flagSel.appendChild(opt);
  }

  const current = existing[0];
  if (current && !ACTION_FLAG_OPTIONS.some((f) => f.value === current.actionFlag)) {
    const opt = document.createElement('option');
    opt.value = String(current.actionFlag);
    opt.textContent = `Flag 0x${current.actionFlag.toString(16).padStart(2, '0')}`;
    flagSel.appendChild(opt);
    flagSel.value = opt.value;
  }

  const targetSel = document.createElement('select');
  targetSel.id = 'action-target-select';
  const all = listAllNodes(doc).filter((n) => n.id !== sel.id && n.id !== doc.focusNodeId);
  // The stored target stays listed, so Wire never writes a different one by default.
  const stored = current?.targetNodeId;
  const listed = all.slice(0, 150);
  const past = all.slice(150).find((n) => n.id === stored);
  if (past) listed.push(past);
  const choices = listed.map((n) => ({ value: n.id, label: `${n.name} (${n.kind})` }));
  if (stored && !listed.some((n) => n.id === stored)) {
    choices.push({ value: stored, label: `${doc.nodes[stored]?.name ?? stored} (not listed)` });
  }
  for (const c of choices) {
    const opt = document.createElement('option');
    opt.value = c.value;
    opt.textContent = c.label;
    targetSel.appendChild(opt);
  }
  if (stored) targetSel.value = stored;
  const shortNote = all.length > listed.length
    ? el('div', 'insp-note', `List shows ${listed.length} of ${all.length} nodes. Use Pick in 3D for the others.`)
    : null;
  if (shortNote) shortNote.id = 'action-target-note';

  let selectedSoundIndex = existing[0]?.soundIndex ?? 0;
  const soundRow = createSoundPickerRow(host, {
    soundIndex: selectedSoundIndex,
    label: 'Sound',
    idPrefix: 'action-sound',
    // A classic action stores its sound in one byte.
    max: 255,
    onChange: (soundIndex) => {
      selectedSoundIndex = soundIndex;
      const curNode = host.store.activeDoc.nodes[sel.id] ?? sel;
      if (curNode.components.some((c) => c.kind === 'actionLink')) {
        const base = host.promoteClassicPinToSet(curNode) ?? curNode.components;
        const next = base.map((c) =>
          c.kind === 'actionLink' ? { ...c, soundIndex } : c,
        );
        host.store.updateNode(sel.id, { components: next }, `Set action sound #${soundIndex} on ${sel.name}`);
      }
    },
  });

  const actionRow = el('div', 'pin-btn-row');
  const wireBtn = document.createElement('button');
  wireBtn.id = 'action-wire-btn';
  wireBtn.className = 'solid';
  wireBtn.textContent = 'Wire Action Link';
  wireBtn.disabled = choices.length === 0;
  // An existing link keeps its trigger, motion, duration, and lock level; only the target and a changed flag move.
  const wire = (targetId: string): void => {
    const node = host.store.activeDoc.nodes[sel.id] ?? sel;
    const flag = Number(flagSel.value);
    const name = host.store.activeDoc.nodes[targetId]?.name ?? targetId;
    const components = [...(host.promoteClassicPinToSet(node) ?? node.components)];
    const index = components.findIndex((c) => c.kind === 'actionLink');
    const old = components[index] as ActionLinkComponent | undefined;
    const sound = selectedSoundIndex > 0 ? { soundIndex: selectedSoundIndex } : {};
    if (old) {
      components[index] = {
        ...old,
        ...(flag !== current?.actionFlag ? { actionFlag: flag } : {}),
        ...sound,
        targetNodeId: targetId,
        ...(!old.label || old.label.startsWith('Action -> ') ? { label: `Action -> ${name}` } : {}),
      };
    } else {
      const actionFlag = flag || 0x12;
      components.push({
        kind: 'actionLink',
        triggerFlag: 0x02,
        actionFlag,
        axis: actionFlag === 0x01 ? 2 : 3,
        magnitude: actionFlag === 0x01 ? 96 : 90,
        duration: 20,
        lockLevel: 0,
        targetNodeId: targetId,
        ...sound,
        label: `Action -> ${name}`,
      });
    }
    host.store.updateNode(sel.id, { components }, `Wire action on ${sel.name}`);
    host.renderer.invalidateScene();
    host.renderer.render(host.store.activeDoc, host.compileResult);
  };
  wireBtn.onclick = () => {
    if (!targetSel.value) return;
    wire(targetSel.value);
    host.showToast(`Wired action from ${sel.name}`);
  };

  const pickBtn = document.createElement('button');
  pickBtn.id = 'action-pick-target-btn';
  pickBtn.className = 'solid';
  pickBtn.textContent = 'Pick in 3D';
  pickBtn.title = 'Click the target object directly in the 3D viewport';
  pickBtn.onclick = () => {
    host.startTargetPick(sel.name, (targetId) => {
      if (targetId === sel.id) {
        host.showToast('Cannot link a node to itself');
        return;
      }
      wire(targetId);
      host.showToast(`Picked ${host.store.activeDoc.nodes[targetId]?.name ?? targetId}`);
    });
  };
  actionRow.append(wireBtn, pickBtn);

  body.append(flagSel, targetSel, ...(shortNote ? [shortNote] : []), soundRow, actionRow);
  return sec;
}

export { buildScenarioSections } from './scenarioInspector.ts';
