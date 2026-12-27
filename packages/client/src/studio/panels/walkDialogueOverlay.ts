import { el } from '../app/dom.ts';
import type { WalkHudSnapshot } from '../walkPlaytest.ts';
import type { StudioPanelHost } from './types.ts';

function ensureSibling(walkHudEl: HTMLElement, id: string, className: string): HTMLElement {
  const doc = walkHudEl.ownerDocument;
  const existing = doc.getElementById(id);
  if (existing) return existing;
  const node = doc.createElement('div');
  node.id = id;
  node.className = className;
  node.hidden = true;
  (walkHudEl.parentElement ?? doc.body).appendChild(node);
  return node;
}

export function hideWalkOverlays(walkHudEl: HTMLElement): void {
  const doc = walkHudEl.ownerDocument;
  const dlg = doc.getElementById('walk-dialogue-overlay');
  if (dlg) dlg.hidden = true;
  const shop = doc.getElementById('walk-shop-overlay');
  if (shop) shop.hidden = true;
  const jrn = doc.getElementById('walk-journal-panel');
  if (jrn) jrn.hidden = true;
  const vig = doc.getElementById('walk-damage-vignette');
  if (vig) vig.hidden = true;
}

/** Updates the non-blocking red edge vignette briefly shown when traps, hazards, or enemies deal damage. */
export function renderWalkDamageVignette(
  host: StudioPanelHost,
  walkHudEl: HTMLElement,
  snap: WalkHudSnapshot,
): void {
  const vig = ensureSibling(walkHudEl, 'walk-damage-vignette', 'walk-damage-vignette');
  const flash = Math.max(0, Math.min(1, snap.damageFlash ?? 0));
  if (!host.renderer.walkMode || flash <= 0.01) {
    vig.hidden = true;
    vig.style.opacity = '0';
    return;
  }
  vig.hidden = false;
  const maxAlpha = host.session.readability.reducedMotion ? 0.25 : 0.72;
  vig.style.opacity = (flash * maxAlpha).toFixed(2);
  vig.setAttribute('aria-hidden', 'true');
}

/** Renders the branching NPC dialogue choice card in Walk Mode (keys 1..9 or click). */
export function renderWalkDialogueOverlay(
  host: StudioPanelHost,
  walkHudEl: HTMLElement,
  snap: WalkHudSnapshot,
  onRefresh: () => void,
): void {
  const panel = ensureSibling(walkHudEl, 'walk-dialogue-overlay', 'walk-dialogue-overlay');
  const dlg = snap.activeDialogue;
  if (!host.renderer.walkMode || !dlg) {
    panel.hidden = true;
    return;
  }

  const doc = walkHudEl.ownerDocument;
  if (doc.pointerLockElement && typeof doc.exitPointerLock === 'function') {
    doc.exitPointerLock();
  }

  panel.hidden = false;
  panel.replaceChildren();

  const head = el('div', 'walk-dialogue-head');
  head.appendChild(el('span', 'walk-dialogue-speaker', dlg.npcName));
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.id = 'walk-dialogue-close-btn';
  closeBtn.className = 'solid mini-btn';
  closeBtn.textContent = 'Leave [Esc]';
  closeBtn.onclick = () => {
    host.renderer.walkRuntime.closeDialogue();
    onRefresh();
  };
  head.appendChild(closeBtn);

  const bodyText = el('div', 'walk-dialogue-text', dlg.text || '...');
  const choicesEl = el('div', 'walk-dialogue-choices');

  for (const ch of dlg.choices) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = ch.available ? 'walk-dialogue-choice' : 'walk-dialogue-choice is-locked';
    btn.dataset.dialogueChoice = String(ch.index);
    btn.disabled = !ch.available;

    const num = el('span', 'walk-dialogue-key', `[${ch.index + 1}]`);
    const labelTxt = ch.lockedReason ? `${ch.label} (${ch.lockedReason})` : ch.label;
    btn.append(num, el('span', 'walk-dialogue-label', labelTxt));
    if (ch.endsConversation && ch.available) {
      btn.appendChild(el('span', 'walk-dialogue-end', 'End'));
    }
    btn.onclick = () => {
      host.renderer.walkRuntime.selectDialogueChoice(host.store.activeDoc, ch.index);
      onRefresh();
      host.renderer.render(host.store.activeDoc, host.compileResult);
    };
    choicesEl.appendChild(btn);
  }

  panel.append(head, bodyText, choicesEl);
}

/** Renders the merchant shop overlay in Walk Mode when unlocked (or displays its locked reason). */
export function renderWalkShopOverlay(
  host: StudioPanelHost,
  walkHudEl: HTMLElement,
  snap: WalkHudSnapshot,
  onRefresh: () => void,
): void {
  const panel = ensureSibling(walkHudEl, 'walk-shop-overlay', 'walk-dialogue-overlay');
  const shop = snap.activeShop;
  if (!host.renderer.walkMode || !shop) {
    panel.hidden = true;
    return;
  }

  const doc = walkHudEl.ownerDocument;
  if (doc.pointerLockElement && typeof doc.exitPointerLock === 'function') {
    doc.exitPointerLock();
  }

  panel.hidden = false;
  panel.replaceChildren();

  const head = el('div', 'walk-dialogue-head');
  head.appendChild(el('span', 'walk-dialogue-speaker', `${shop.shopName} (${shop.playerGold}g)`));
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.id = 'walk-shop-close-btn';
  closeBtn.className = 'solid mini-btn';
  closeBtn.textContent = 'Leave [Esc]';
  closeBtn.onclick = () => {
    host.renderer.walkRuntime.closeShop();
    onRefresh();
  };
  head.appendChild(closeBtn);
  panel.appendChild(head);

  if (!shop.unlocked) {
    panel.appendChild(el('div', 'walk-dialogue-text', shop.lockedReason ?? 'This merchant is not open yet.'));
    return;
  }

  const listEl = el('div', 'walk-dialogue-choices');
  for (const item of shop.items) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = item.canBuy ? 'walk-dialogue-choice' : 'walk-dialogue-choice is-locked';
    row.dataset.shopItem = item.id;
    row.disabled = !item.canBuy;
    const stockTxt = item.remainingStock === null ? '' : item.remainingStock > 0 ? ` (${item.remainingStock} left)` : ' (Sold out)';
    row.append(
      el('span', 'walk-dialogue-key', `${item.priceGold}g`),
      el('span', 'walk-dialogue-label', `${item.name}${stockTxt}`),
      el('span', 'walk-dialogue-end', item.canBuy ? 'Buy' : !item.inStock ? 'Empty' : 'Need gold'),
    );
    row.onclick = () => {
      host.renderer.walkRuntime.buyShopItem(host.store.activeDoc, item.id);
      onRefresh();
    };
    listEl.appendChild(row);
  }
  panel.appendChild(listEl);
}

const STATUS_LABELS: Record<string, string> = {
  completed: 'Done',
  active: 'Active',
  locked: 'Locked',
  upcoming: 'Upcoming',
};

/** Renders the toggleable Walk Mode Quest Journal card (`J` key). */
export function renderWalkJournalPanel(
  host: StudioPanelHost,
  walkHudEl: HTMLElement,
  snap: WalkHudSnapshot,
  onRefresh: () => void,
): void {
  const panel = ensureSibling(walkHudEl, 'walk-journal-panel', 'walk-journal-panel');
  const open = Boolean(host.renderer.walkMode && host.renderer.walkRuntime.journalOpen);
  if (!open) {
    panel.hidden = true;
    return;
  }

  panel.hidden = false;
  panel.replaceChildren();

  const journal = snap.questJournal;
  const docTitle = host.store.activeDoc.title || host.store.activeDoc.stage.name || 'Active Quest';
  const head = el('div', 'walk-journal-head');
  const titleWrap = el('div', 'walk-journal-title-wrap');
  titleWrap.append(
    el('span', 'walk-journal-title', docTitle),
    el('span', 'walk-journal-progress', `${journal?.completedCount ?? 0} / ${journal?.totalCount ?? 0}`),
  );
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.id = 'walk-journal-close-btn';
  closeBtn.className = 'solid mini-btn';
  closeBtn.textContent = 'Close [J]';
  closeBtn.onclick = () => {
    host.renderer.walkRuntime.toggleJournal(false);
    onRefresh();
  };
  head.append(titleWrap, closeBtn);

  const renderBeatCard = (entry: NonNullable<WalkHudSnapshot['questJournal']>['entries'][number]): HTMLElement => {
    const card = el('div', `walk-journal-entry is-${entry.status}`);
    card.dataset.journalBeat = entry.nodeId;
    const eHead = el('div', 'walk-journal-entry-head');
    eHead.append(
      el('span', 'walk-journal-entry-title', `${entry.order}. ${entry.title}`),
      el('span', `walk-journal-status is-${entry.status}`, STATUS_LABELS[entry.status] ?? entry.status),
    );
    card.appendChild(eHead);
    if (entry.text) card.appendChild(el('div', 'walk-journal-entry-text', entry.text));
    if (entry.status === 'locked' && entry.requiredKeyId) {
      card.appendChild(el('div', 'walk-journal-req', `Requires key: ${entry.requiredKeyId}`));
    }
    return card;
  };

  const list = el('div', 'walk-journal-list');
  if (!journal || journal.entries.length === 0) {
    list.appendChild(el('div', 'walk-journal-empty', 'No scenario beats authored for this stage yet.'));
  } else if (journal.quests.length > 1) {
    for (const grp of journal.quests) {
      const gWrap = el('div', 'walk-journal-group');
      gWrap.dataset.journalQuest = grp.questId;
      const gHead = el('div', 'walk-journal-entry-head');
      gHead.append(
        el('span', 'walk-journal-title', `${grp.questTitle} (${grp.completedCount}/${grp.totalCount})`),
        el('span', `walk-journal-status is-${grp.status}`, STATUS_LABELS[grp.status] ?? grp.status),
      );
      gWrap.appendChild(gHead);
      for (const entry of grp.entries) gWrap.appendChild(renderBeatCard(entry));
      list.appendChild(gWrap);
    }
  } else {
    for (const entry of journal.entries) list.appendChild(renderBeatCard(entry));
  }

  panel.append(head, list);
  if (snap.keys.length > 0) {
    const keysBar = el('div', 'walk-journal-keys', `Collected keys: ${snap.keys.join(', ')}`);
    panel.appendChild(keysBar);
  }
}
