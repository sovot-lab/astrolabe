import {
  buildKitFromSelection,
  BUNDLED_SUBGRAPH_KITS,
  parseAstrolabeKitJson,
  stampKitIntoStore,
  type AstrolabeKitV1,
} from '@astrolabe/spatial';
import { el } from '../app/dom.ts';
import type { StudioPanelHost } from './types.ts';

const USER_KITS_STORAGE_KEY = 'astrolabe.userKits.v1';

/** The typed kit name outlives the panel rebuild that selecting nodes causes. */
const nameDrafts = new WeakMap<StudioPanelHost, string>();

let parsedKits: { raw: string; kits: AstrolabeKitV1[] } | null = null;

export function loadUserKitsFromStorage(): AstrolabeKitV1[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(USER_KITS_STORAGE_KEY);
    if (!raw) return [];
    // Parsing hashes every carried asset, so an unchanged store is parsed once.
    if (parsedKits?.raw === raw) return [...parsedKits.kits];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: AstrolabeKitV1[] = [];
    for (const item of parsed) {
      try {
        out.push(parseAstrolabeKitJson(item));
      } catch {
        // Skip corrupted entries without clearing valid saved kits.
      }
    }
    parsedKits = { raw, kits: out };
    return [...out];
  } catch {
    return [];
  }
}

/** False when browser storage is absent, full, or blocked, so the caller can say the change was not kept. */
export function saveUserKitsToStorage(kits: readonly AstrolabeKitV1[]): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(USER_KITS_STORAGE_KEY, JSON.stringify(kits));
    return true;
  } catch {
    return false;
  }
}

/** Names that reduce to one slug get a numeric suffix instead of replacing a saved kit. */
function withFreeId(kit: AstrolabeKitV1, saved: readonly AstrolabeKitV1[]): AstrolabeKitV1 {
  let id = kit.id;
  for (let n = 2; saved.some((k) => k.id === id); n++) id = `${kit.id}-${n}`;
  return id === kit.id ? kit : { ...kit, id };
}

function downloadKitJson(kit: AstrolabeKitV1): void {
  try {
    const blob = new Blob([JSON.stringify(kit, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${kit.id}.astrolabe-kit.json`;
    a.click();
    URL.revokeObjectURL(url);
  } catch {
    // Headless DOM environments may not support download object URLs.
  }
}

function stampKitAtOrbitTarget(host: StudioPanelHost, kit: AstrolabeKitV1): void {
  const [tx, ty, tz] = host.renderer.camera.target;
  const anchor: [number, number, number] = [Math.round(tx), Math.round(ty), Math.round(tz)];
  let res: ReturnType<typeof stampKitIntoStore>;
  try {
    res = stampKitIntoStore(host.store, kit, anchor, { origin: 'human' });
  } catch (err) {
    host.showToast(`Stamp failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    return;
  }
  if (res.rootIds.length === 0) {
    host.showToast(`Kit '${kit.name}' contained no valid nodes.`, 'warn');
    return;
  }
  host.selectNodes(res.rootIds);
  host.renderer.invalidateScene();
  host.renderer.render(host.store.activeDoc, host.compileResult);
  host.showToast(`Stamped '${kit.name}' (${res.allNodeIds.length} nodes).`);
  host.syncUi();
}

function createKitCard(
  host: StudioPanelHost,
  kit: AstrolabeKitV1,
  onDelete?: () => void,
): HTMLElement {
  const card = el('div', 'kit-card');
  card.dataset.kitId = kit.id;

  const head = el('div', 'kit-card-head');
  head.append(
    el('span', 'lib-item-cat', kit.category),
    el('span', 'lib-item-cat', `${kit.nodeCount} nodes`),
  );

  const title = el('span', 'lib-item-name', kit.name);
  const desc = el('span', 'lib-item-desc', kit.description);

  const btnRow = el('div', 'kit-card-btns');
  const stampBtn = document.createElement('button');
  stampBtn.type = 'button';
  stampBtn.className = 'solid teal-on';
  stampBtn.dataset.stampKit = kit.id;
  stampBtn.textContent = 'Stamp';
  stampBtn.onclick = () => stampKitAtOrbitTarget(host, kit);

  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.className = 'solid';
  exportBtn.dataset.exportKit = kit.id;
  exportBtn.textContent = 'Export';
  exportBtn.onclick = () => {
    downloadKitJson(kit);
    host.showToast(`Exported ${kit.id}.astrolabe-kit.json.`);
  };

  btnRow.append(stampBtn, exportBtn);
  if (onDelete) {
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'solid';
    delBtn.dataset.deleteKit = kit.id;
    delBtn.textContent = 'Delete';
    delBtn.onclick = onDelete;
    btnRow.appendChild(delBtn);
  }

  card.append(head, title, desc, btnRow);
  return card;
}

/** Renders the Library Kits tab for stamping, saving, importing, and exporting sub-graph kits. */
export function renderLibraryKits(host: StudioPanelHost, body: HTMLElement): void {
  const selectedIds = [...host.selectedNodeIds];
  if (selectedIds.length === 0 && host.selectedNodeId) selectedIds.push(host.selectedNodeId);

  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.id = 'kit-name-input';
  nameInput.className = 'lib-search';
  nameInput.placeholder = 'New kit name...';
  nameInput.value = nameDrafts.get(host) ?? '';
  nameInput.oninput = () => nameDrafts.set(host, nameInput.value);

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.id = 'kit-save-selection-btn';
  saveBtn.className = 'solid teal-on';
  saveBtn.textContent = 'Save Selection';
  saveBtn.disabled = selectedIds.length === 0;
  saveBtn.onclick = () => {
    try {
      const label = nameInput.value.trim() || `Kit ${host.store.activeDoc.nodes[selectedIds[0]!]?.name ?? 'Selection'}`;
      const built = buildKitFromSelection(host.store.activeDoc, selectedIds, { name: label, category: 'Custom' }, host.store.blobs);
      const userKits = loadUserKitsFromStorage();
      const kit = withFreeId(built, userKits);
      userKits.unshift(kit);
      if (!saveUserKitsToStorage(userKits)) {
        downloadKitJson(kit);
        host.showToast(`Kit '${kit.name}' was not saved: browser storage is full or blocked. Keep the downloaded kit file instead.`, 'error');
        return;
      }
      nameInput.value = '';
      nameDrafts.delete(host);
      host.showToast(`Saved kit '${kit.name}' (${kit.nodeCount} nodes).`);
      host.syncUi();
    } catch (err) {
      host.showToast(`Save kit failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const fileIn = document.createElement('input');
  fileIn.type = 'file';
  fileIn.id = 'kit-import-input';
  fileIn.accept = '.json,.astrolabe-kit.json';
  fileIn.hidden = true;
  fileIn.onchange = async () => {
    const file = fileIn.files?.[0];
    if (!file) return;
    try {
      const parsed = parseAstrolabeKitJson(JSON.parse(await file.text()) as unknown);
      // Importing the same file again replaces its earlier copy; a different kit keeps both.
      const content = JSON.stringify({ ...parsed, id: '' });
      const userKits = loadUserKitsFromStorage().filter((k) => JSON.stringify({ ...k, id: '' }) !== content);
      userKits.unshift(withFreeId(parsed, userKits));
      if (!saveUserKitsToStorage(userKits)) {
        host.showToast(`Kit '${parsed.name}' was not saved: browser storage is full or blocked.`, 'error');
        return;
      }
      host.showToast(`Imported kit '${parsed.name}' (${parsed.nodeCount} nodes).`);
      host.syncUi();
    } catch (err) {
      host.showToast(`Import kit failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      fileIn.value = '';
    }
  };

  const importBtn = document.createElement('button');
  importBtn.type = 'button';
  importBtn.id = 'kit-import-btn';
  importBtn.className = 'solid';
  importBtn.textContent = 'Import Kit';
  importBtn.onclick = () => fileIn.click();

  const actionsRow = el('div', 'kit-actions-row');
  actionsRow.append(nameInput, saveBtn);
  body.append(actionsRow, fileIn, importBtn);

  const starterLabel = el('div', 'insp-label', 'Starter Kits');
  body.appendChild(starterLabel);
  for (const kit of BUNDLED_SUBGRAPH_KITS) {
    body.appendChild(createKitCard(host, kit));
  }

  const savedKits = loadUserKitsFromStorage();
  const savedLabel = el('div', 'insp-label', `Saved Kits (${savedKits.length})`);
  body.appendChild(savedLabel);
  if (savedKits.length === 0) {
    body.appendChild(el('div', 'lens-diff', 'Select nodes and click Save Selection to create a reusable kit.'));
    return;
  }
  for (const kit of savedKits) {
    body.appendChild(
      createKitCard(host, kit, () => {
        const next = loadUserKitsFromStorage().filter((k) => k.id !== kit.id);
        if (!saveUserKitsToStorage(next)) {
          host.showToast(`Kit '${kit.name}' was not deleted: browser storage is full or blocked.`, 'error');
          return;
        }
        host.showToast(`Deleted kit '${kit.name}'.`);
        host.syncUi();
      }),
    );
  }
}
