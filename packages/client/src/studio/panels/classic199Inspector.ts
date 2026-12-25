import { listAllNodes, type DocNode, type FlatComponent } from '@astrolabe/core';
import {
  CLASSIC_199_RECORDS,
  CLASSIC_MOBILE_NAMES,
  decodeClassic199Flat,
  promoteClassic199Node,
} from '@astrolabe/spatial';
import { el } from '../app/dom.ts';
import { createAccordionSection } from './accordion.ts';
import { bindNumberField } from './numberField.ts';
import type { StudioPanelHost } from './types.ts';

/** Renders a decoded Classic 199.* marker Inspector section with optional Promote to Rich Node action. */
export function buildClassic199Section(host: StudioPanelHost, sel: DocNode): HTMLElement | null {
  const flat = sel.components.find((c): c is FlatComponent => c.kind === 'flat' && c.textureArchive === 199);
  if (!flat) return null;
  const info = decodeClassic199Flat(flat);

  const { section: sec, body } = createAccordionSection('classic-199', 'Classic 199.* Marker', 'layers', {
    badge: `199.${flat.textureRecord}`,
  });
  sec.id = 'classic-199-section';

  const card = el('div', 'classic-199-card');
  card.appendChild(el('div', 'classic-199-role', `${info.role} (199.${info.record})`));
  card.appendChild(el('div', 'insp-note', info.summary));
  if (info.waterLevel !== null) {
    const wlText = info.waterLevel === 10000 ? 'Dry (10000)' : `${(-info.waterLevel * 0.025).toFixed(2)} m (${info.waterLevel})`;
    card.appendChild(el('div', 'classic-199-detail', `Water Level: ${wlText} · Castle: ${info.castleBlock ? 'Yes' : 'No'}`));
  }
  if (info.record === 12 || info.record === 15 || info.record === 16) {
    card.appendChild(el('div', 'classic-199-detail', `Mobile: ${info.mobileName} (#${info.mobileId})`));
  }
  body.appendChild(card);

  const updateFlat = (patch: Partial<FlatComponent>, label: string) => {
    const node = host.store.activeDoc.nodes[sel.id] ?? sel;
    const base = host.promoteClassicPinToSet(node) ?? node.components;
    const next = base.map((c) => (c.kind === 'flat' && c.textureArchive === 199 ? { ...c, ...patch } : c));
    host.store.updateNode(sel.id, { components: next }, label);
    host.renderer.invalidateScene();
    host.syncUi();
  };

  const recRow = el('div', 'insp-row');
  recRow.appendChild(el('span', 'field-label', 'Record'));
  const recSel = document.createElement('select');
  recSel.id = 'classic-199-record-select';
  const knownRecords = Object.values(CLASSIC_199_RECORDS);
  for (const r of knownRecords) {
    const opt = document.createElement('option');
    opt.value = String(r.record);
    opt.textContent = `199.${r.record} - ${r.role}`;
    if (r.record === flat.textureRecord) opt.selected = true;
    recSel.appendChild(opt);
  }
  if (!CLASSIC_199_RECORDS[flat.textureRecord]) {
    const cur = document.createElement('option');
    cur.value = String(flat.textureRecord);
    cur.textContent = `199.${flat.textureRecord} - Custom`;
    cur.selected = true;
    recSel.appendChild(cur);
  }
  recSel.onchange = () => updateFlat({ textureRecord: Number(recSel.value) }, `Set 199 record on ${sel.name}`);
  recRow.appendChild(recSel);
  body.appendChild(recRow);

  if (info.record === 12 || info.record === 15 || info.record === 16) {
    const mobRow = el('div', 'insp-row');
    mobRow.appendChild(el('span', 'field-label', 'Mobile'));
    const mobSel = document.createElement('select');
    mobSel.id = 'classic-199-mobile-select';
    for (const [idStr, name] of Object.entries(CLASSIC_MOBILE_NAMES)) {
      const id = Number(idStr);
      const opt = document.createElement('option');
      opt.value = idStr;
      opt.textContent = `${id}: ${name}`;
      if (id === info.mobileId) opt.selected = true;
      mobSel.appendChild(opt);
    }
    if (!(info.mobileId in CLASSIC_MOBILE_NAMES)) {
      const opt = document.createElement('option');
      opt.value = String(info.mobileId);
      opt.textContent = `${info.mobileId}: Unknown`;
      mobSel.appendChild(opt);
      mobSel.value = opt.value;
    }
    mobSel.onchange = () => {
      const id = Number(mobSel.value) & 0xffff;
      // On 199.15 and 199.16 the second byte is the spawn distance type, not part of the id.
      const patch = info.record === 12 ? { magnitude: id & 0xff, soundIndex: (id >> 8) & 0xff } : { magnitude: id & 0xff };
      updateFlat(patch, `Set classic mobile #${id} on ${sel.name}`);
    };
    mobRow.appendChild(mobSel);
    body.appendChild(mobRow);
  }

  // Limits follow the RDB flat record: two bytes for Flags, one for the others. A larger saved value is shown as is.
  const numField = (id: string, label: string, val: number, max: number, onCommit: (n: number) => void) => {
    const row = el('div', 'insp-row');
    row.appendChild(el('span', 'field-label', label));
    const inp = document.createElement('input');
    inp.id = id;
    inp.type = 'number';
    inp.step = '1';
    inp.min = '0';
    inp.max = String(max);
    inp.value = String(val);
    bindNumberField(inp, (parsed) => {
      const n = Math.max(0, Math.min(max, Math.round(parsed)));
      onCommit(n);
      return n;
    });
    row.appendChild(inp);
    return row;
  };

  body.append(
    numField('classic-199-flags-input', 'Flags', flat.flags ?? 0, 65535, (flags) => updateFlat({ flags }, `Set classic flags on ${sel.name}`)),
    numField('classic-199-mag-input', 'Magnitude', flat.magnitude ?? 0, 255, (magnitude) => updateFlat({ magnitude }, `Set classic magnitude on ${sel.name}`)),
    numField('classic-199-sound-input', 'Sound/Hi', flat.soundIndex ?? 0, 255, (soundIndex) => updateFlat({ soundIndex }, `Set classic soundIndex on ${sel.name}`)),
    numField('classic-199-action-input', 'Action', flat.action ?? 0, 255, (action) => updateFlat({ action }, `Set classic action on ${sel.name}`)),
  );

  if (info.canPromote && info.promoteTargetKind) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'promote-classic-199-btn';
    btn.className = 'solid teal-on';
    btn.textContent = `Promote to ${info.promoteTargetKind === 'encounter' ? 'Encounter' : info.promoteTargetKind === 'loot' ? 'Loot' : 'Scenario Beat'}`;
    btn.title = 'Convert this classic 199.* flat into an editable rich node and detach its classic pin';
    btn.onclick = () => {
      const maxBeat = listAllNodes(host.store.activeDoc).reduce((acc, n) => {
        const b = n.components.find((c) => c.kind === 'scenarioBeat');
        return b?.kind === 'scenarioBeat' ? Math.max(acc, b.order) : acc;
      }, 0);
      const promoted = promoteClassic199Node(host.store.activeDoc.nodes[sel.id] ?? sel, maxBeat + 1);
      if (!promoted) return;
      host.store.updateNode(sel.id, promoted.patch, `Promote ${sel.name} to ${promoted.targetKind}`);
      host.renderer.invalidateScene();
      host.syncUi();
      host.renderer.render(host.store.activeDoc, host.compileResult);
      host.showToast(`Promoted 199.${flat.textureRecord} to ${promoted.targetKind}`);
    };
    body.appendChild(btn);
  }

  return sec;
}
