import { el } from '../app/dom.ts';
import { pressOpen } from '../app/pressHold.ts';
import type { WalkHudSnapshot } from '../walkPlaytest.ts';
import type { StudioPanelHost } from './types.ts';
import { hideWalkOverlays, renderWalkDamageVignette, renderWalkDialogueOverlay, renderWalkJournalPanel, renderWalkShopOverlay } from './walkDialogueOverlay.ts';

let lastWalkHudSig = '';

function nextLightLabel(mode: 'lit' | 'torchlight' | 'fullbright'): string {
  if (mode === 'torchlight') return 'Light: Torch';
  if (mode === 'fullbright') return 'Light: Fullbright';
  return 'Light: Lit';
}

/** Renders the distraction-free Walk Mode bar, center crosshair, and bottom-right debug card. */
export function renderWalkHud(
  host: StudioPanelHost,
  walkHudEl: HTMLElement | undefined,
  debugCardEl?: HTMLElement,
  crosshairEl?: HTMLElement,
  force = false,
): void {
  if (!walkHudEl) return;
  const walking = host.renderer.walkMode;
  walkHudEl.hidden = !walking;
  if (debugCardEl) debugCardEl.hidden = !walking;
  if (crosshairEl) crosshairEl.hidden = !walking;
  const promptResetEl = walkHudEl.ownerDocument.getElementById('walk-prompt');
  if (!walking) {
    if (promptResetEl) promptResetEl.hidden = true;
    hideWalkOverlays(walkHudEl);
    lastWalkHudSig = '';
    return;
  }

  const doc = host.store.activeDoc;
  const lightMode = host.session.readability.lightingMode;
  const snap: WalkHudSnapshot = host.renderer.walkRuntime.snapshotHud(
    doc,
    document.pointerLockElement === walkHudEl.ownerDocument.getElementById('viewport-canvas'),
  );
  const playerHp = snap.playerHp ?? 100;
  const playerMaxHp = snap.playerMaxHp ?? 100;
  const combatantSig = snap.activeCombatant
    ? `${snap.activeCombatant.nodeId}:${snap.activeCombatant.name}:${snap.activeCombatant.hp}/${snap.activeCombatant.maxHp}`
    : '';
  const canAttack = Boolean(snap.canAttack);
  const liquidSig = snap.inLiquid
    ? `${snap.inLiquid.key}:${snap.inLiquid.kind}:${snap.inLiquid.submerged}:${snap.inLiquid.swimmable}:${snap.inLiquid.damagePerSec}`
    : '';
  const zoneSig = snap.activeZone
    ? `${snap.activeZone.key}:${snap.activeZone.weight.toFixed(2)}:${snap.activeZone.musicTrack ?? ''}:${snap.activeZone.ambientSound ?? ''}:${snap.activeZone.fogColor?.map((v) => v.toFixed(2)).join(',') ?? ''}`
    : '';
  const audio = host.renderer.walkRuntime.ambientMixer.getAudioSettings();
  const audioPct = Math.round(audio.volume * 100);
  const journalOpen = Boolean(host.renderer.walkRuntime.journalOpen);
  const dlgSig = snap.activeDialogue
    ? `${snap.activeDialogue.npcNodeId}:${snap.activeDialogue.nodeId}:${snap.activeDialogue.choices.map((c) => `${c.available ? 1 : 0}`).join('')}`
    : '';
  const shopSig = snap.activeShop
    ? `${snap.activeShop.npcNodeId}:${snap.activeShop.unlocked ? 1 : 0}:${snap.activeShop.playerGold}:${snap.activeShop.items.map((i) => `${i.id}=${i.remainingStock ?? '*'}:${i.canBuy ? 1 : 0}`).join(',')}`
    : '';
  const jrnSig = snap.questJournal
    ? `${snap.questJournal.completedCount}/${snap.questJournal.totalCount}:${snap.questJournal.activeObjective?.nodeId ?? ''}`
    : '';
  const damageFlashBucket = Math.round((snap.damageFlash ?? 0) * 10);
  const invSig = (snap.inventory ?? []).map((it) => `${it.itemId ?? it.name}x${it.count}`).join(',');
  // Volume and mute stay out: the slider updates them in place, and a rebuild would drop the drag.
  const sig = `${walking}|${lightMode}|${journalOpen ? 1 : 0}|${dlgSig}|${shopSig}|${jrnSig}|${invSig}|${damageFlashBucket}|${snap.promptLocked ? 1 : 0}|${snap.promptUnlockable ? 1 : 0}|${snap.flyMode}|${snap.pointerLocked}|${playerHp}/${playerMaxHp}|${snap.playerGold ?? 0}|${combatantSig}|${canAttack}|${liquidSig}|${zoneSig}|${snap.keys.join(',')}|${snap.completedBeats.join(',')}|${snap.killedCount}|${snap.canSimulateKill}|${snap.canSimulateTrigger}|${snap.prompt ?? ''}|${snap.message ?? ''}`;
  if (!force && (sig === lastWalkHudSig || pressOpen(walkHudEl.ownerDocument))) return;
  lastWalkHudSig = sig;
  walkHudEl.replaceChildren();

  const modeBadge = el(
    'span',
    snap.flyMode ? 'walk-hud-badge is-fly' : 'walk-hud-badge',
    snap.flyMode ? 'Walk Mode (Fly)' : snap.grounded === false ? 'Walk Mode (Airborne)' : 'Walk Mode (Grounded)',
  );
  const keysHint = el(
    'span',
    'walk-hud-keys',
    snap.pointerLocked
      ? 'WASD Move · Esc Unlock · E Use · X Attack · N Fly · F Exit'
      : 'WASD Move · Click Look · E Use · X Attack · N Fly · F Exit',
  );

  const audioGroup = el('div', 'walk-hud-audio');
  const muteBtn = document.createElement('button');
  muteBtn.type = 'button';
  muteBtn.id = 'walk-audio-mute-btn';
  muteBtn.className = audio.muted ? 'solid' : 'teal-on';
  muteBtn.setAttribute('aria-pressed', String(audio.muted));
  muteBtn.textContent = audio.muted ? 'Unmute' : 'Mute';
  muteBtn.onclick = () => {
    host.renderer.walkRuntime.ambientMixer.toggleMute();
    renderWalkHud(host, walkHudEl, debugCardEl, crosshairEl, true);
  };
  const volSlider = document.createElement('input');
  volSlider.type = 'range';
  volSlider.id = 'walk-audio-volume';
  volSlider.className = 'walk-hud-volume';
  volSlider.min = '0';
  volSlider.max = '100';
  volSlider.step = '5';
  volSlider.value = String(audio.muted ? 0 : audioPct);
  volSlider.setAttribute('aria-label', 'Walk audio volume');
  volSlider.oninput = () => {
    const pct = Number(volSlider.value);
    host.renderer.walkRuntime.ambientMixer.setMasterVolume(pct / 100);
    const nextAudio = host.renderer.walkRuntime.ambientMixer.getAudioSettings();
    muteBtn.setAttribute('aria-pressed', String(nextAudio.muted));
    muteBtn.textContent = nextAudio.muted ? 'Unmute' : 'Mute';
    muteBtn.className = nextAudio.muted ? 'solid' : 'teal-on';
  };
  audioGroup.append(muteBtn, volSlider);

  const flyBtn = document.createElement('button');
  flyBtn.id = 'walk-fly-toggle';
  flyBtn.className = snap.flyMode ? 'teal-on' : 'solid';
  flyBtn.textContent = snap.flyMode ? 'Fly: On [N]' : 'Fly: Off [N]';
  flyBtn.onclick = () => {
    host.renderer.walkRuntime.flyMode = !host.renderer.walkRuntime.flyMode;
    host.renderer.walkRuntime.velY = 0;
    renderWalkHud(host, walkHudEl, debugCardEl, crosshairEl, true);
  };

  const exitBtn = document.createElement('button');
  exitBtn.id = 'walk-exit-btn';
  exitBtn.className = 'primary';
  exitBtn.textContent = 'Exit Walk [F]';
  exitBtn.onclick = () => host.toggleWalkMode();

  const topRow = el('div', 'walk-hud-row walk-hud-head');
  topRow.append(modeBadge, keysHint, audioGroup, flyBtn, exitBtn);
  walkHudEl.appendChild(topRow);

  const subRow = el('div', 'walk-hud-sub');
  const hpHurt = (snap.damageFlash ?? 0) > 0 || playerHp <= playerMaxHp * 0.35;
  const hpChip = el('span', hpHurt ? 'walk-hud-chip walk-hud-hp is-hurt' : 'walk-hud-chip walk-hud-hp', `HP ${playerHp}/${playerMaxHp}`);
  hpChip.id = 'walk-player-hp';
  subRow.appendChild(hpChip);

  if (snap.activeCombatant) {
    const c = snap.activeCombatant;
    const enemyChip = el('span', 'walk-hud-chip walk-hud-enemy-hp', `${c.name} ${c.hp}/${c.maxHp}`);
    enemyChip.id = 'walk-combatant-hp';
    subRow.appendChild(enemyChip);
  }

  if (snap.inLiquid) {
    const liq = snap.inLiquid;
    const isHazard = liq.damagePerSec > 0;
    const label = isHazard
      ? `Hazard: ${liq.kind} (-${liq.damagePerSec} HP/s)`
      : liq.submerged
        ? `Submerged (${liq.kind})`
        : `Swimming (${liq.kind})`;
    const liquidChip = el(
      'span',
      isHazard ? 'walk-hud-chip walk-hud-liquid is-hazard' : 'walk-hud-chip walk-hud-liquid',
      label,
    );
    liquidChip.id = 'walk-liquid-chip';
    subRow.appendChild(liquidChip);
  }

  if (snap.activeZone) {
    const z = snap.activeZone;
    const zoneChip = el('span', 'walk-hud-chip walk-hud-zone');
    zoneChip.id = 'walk-zone-chip';
    const dot = el('span', 'walk-hud-zone-dot');
    if (z.fogColor) {
      const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
      dot.style.backgroundColor = `rgb(${byte(z.fogColor[0])}, ${byte(z.fogColor[1])}, ${byte(z.fogColor[2])})`;
    }
    const zoneLabel = z.musicTrack ? `Zone: ${z.key} · ${z.musicTrack}` : `Zone: ${z.key}`;
    zoneChip.append(dot, document.createTextNode(zoneLabel));
    subRow.appendChild(zoneChip);
  }

  const attackBtn = document.createElement('button');
  attackBtn.type = 'button';
  attackBtn.id = 'walk-attack-btn';
  attackBtn.className = canAttack ? 'walk-hud-attack-btn is-ready' : 'walk-hud-attack-btn';
  attackBtn.textContent = 'Attack [X]';
  attackBtn.disabled = !canAttack;
  attackBtn.onclick = () => {
    host.renderer.walkRuntime.attack(host.store.activeDoc, host.renderer.camera.walkPos);
    renderWalkHud(host, walkHudEl, debugCardEl, crosshairEl, true);
    host.renderer.render(host.store.activeDoc, host.compileResult);
  };
  subRow.appendChild(attackBtn);

  const promptEl = walkHudEl.ownerDocument.getElementById('walk-prompt');
  const promptCls = snap.promptLocked
    ? 'walk-hud-prompt is-locked'
    : snap.promptUnlockable
      ? 'walk-hud-prompt is-unlockable'
      : 'walk-hud-prompt';
  const promptText = snap.prompt
    ? snap.promptLocked
      ? `[LOCKED] ${snap.prompt.replace(/^Locked:\s*/i, '')}`
      : `[E] ${snap.prompt}`
    : '';
  if (promptEl) {
    promptEl.replaceChildren();
    if (promptText) promptEl.appendChild(el('span', promptCls, promptText));
    if (snap.message) promptEl.appendChild(el('span', 'walk-hud-msg', snap.message));
    promptEl.hidden = Boolean(snap.activeDialogue || snap.activeShop) || (!snap.prompt && !snap.message);
  }
  const refreshHud = () => renderWalkHud(host, walkHudEl, debugCardEl, crosshairEl, true);
  if (snap.questJournal && snap.questJournal.totalCount > 0) {
    const j = snap.questJournal;
    const objBtn = document.createElement('button');
    objBtn.type = 'button';
    objBtn.id = 'walk-objective-pill';
    objBtn.className = journalOpen ? 'walk-hud-chip walk-objective-pill is-open' : 'walk-hud-chip walk-objective-pill';
    objBtn.textContent = j.activeObjective
      ? `Objective: ${j.activeObjective.title} (${j.completedCount}/${j.totalCount}) · [J]`
      : `Quest Complete (${j.totalCount}/${j.totalCount}) · [J]`;
    objBtn.onclick = () => {
      host.renderer.walkRuntime.toggleJournal();
      refreshHud();
    };
    subRow.appendChild(objBtn);
  }
  if ((snap.playerGold ?? 0) > 0 || snap.activeShop) {
    const goldChip = el('span', 'walk-hud-chip', `Gold: ${snap.playerGold ?? 0}g`);
    goldChip.id = 'walk-player-gold';
    subRow.appendChild(goldChip);
  }
  if (snap.inventory && snap.inventory.length > 0) {
    const bagText = snap.inventory.map((it) => (it.count > 1 ? `${it.name} x${it.count}` : it.name)).join(', ');
    const invChip = el('span', 'walk-hud-chip', `Bag: ${bagText}`);
    invChip.id = 'walk-player-inventory';
    subRow.appendChild(invChip);
  }
  if (snap.keys.length > 0) subRow.appendChild(el('span', 'walk-hud-chip', `Keys: ${snap.keys.join(', ')}`));
  if (snap.completedBeats.length > 0) subRow.appendChild(el('span', 'walk-hud-chip', `Beats: ${snap.completedBeats.length}`));
  if (snap.killedCount > 0) subRow.appendChild(el('span', 'walk-hud-chip', `Killed: ${snap.killedCount}`));
  if (!promptEl) {
    if (promptText) subRow.appendChild(el('span', promptCls, promptText));
    if (snap.message) subRow.appendChild(el('span', 'walk-hud-msg', snap.message));
  }
  walkHudEl.appendChild(subRow);
  renderWalkDamageVignette(host, walkHudEl, snap);
  renderWalkDialogueOverlay(host, walkHudEl, snap, refreshHud);
  renderWalkShopOverlay(host, walkHudEl, snap, refreshHud);
  renderWalkJournalPanel(host, walkHudEl, snap, refreshHud);

  if (debugCardEl) {
    debugCardEl.replaceChildren();
    debugCardEl.appendChild(el('div', 'insp-label', 'Playtest Debug'));
    const btnRow = el('div', 'walk-debug-grid');

    const simKillBtn = document.createElement('button');
    simKillBtn.id = 'walk-sim-kill-btn';
    simKillBtn.className = 'solid';
    simKillBtn.textContent = 'Simulate Kill';
    simKillBtn.disabled = !snap.canSimulateKill;
    simKillBtn.onclick = () => {
      host.renderer.walkRuntime.simulateKill(host.store.activeDoc, host.renderer.camera.walkPos);
      renderWalkHud(host, walkHudEl, debugCardEl, crosshairEl, true);
      host.renderer.render(host.store.activeDoc, host.compileResult);
    };

    const simTrigBtn = document.createElement('button');
    simTrigBtn.id = 'walk-sim-trigger-btn';
    simTrigBtn.className = 'solid';
    simTrigBtn.textContent = 'Simulate Trigger';
    simTrigBtn.disabled = !snap.canSimulateTrigger;
    simTrigBtn.onclick = () => {
      host.renderer.walkRuntime.simulateTrigger(host.store.activeDoc, host.renderer.camera.walkPos);
      renderWalkHud(host, walkHudEl, debugCardEl, crosshairEl, true);
      host.renderer.render(host.store.activeDoc, host.compileResult);
    };

    const resetBtn = document.createElement('button');
    resetBtn.id = 'walk-sim-reset-btn';
    resetBtn.className = 'solid';
    resetBtn.textContent = 'Reset Sim';
    resetBtn.onclick = () => host.resetWalkSimulation();

    const lightBtn = document.createElement('button');
    lightBtn.id = 'walk-lighting-btn';
    lightBtn.className = lightMode !== 'lit' ? 'teal-on' : 'solid';
    lightBtn.textContent = nextLightLabel(lightMode);
    lightBtn.onclick = () => {
      host.session.readability.lightingMode =
        lightMode === 'lit' ? 'torchlight' : lightMode === 'torchlight' ? 'fullbright' : 'lit';
      renderWalkHud(host, walkHudEl, debugCardEl, crosshairEl, true);
      host.renderer.render(host.store.activeDoc, host.compileResult);
    };

    btnRow.append(simKillBtn, simTrigBtn, resetBtn, lightBtn);
    debugCardEl.appendChild(btnRow);
  }
}
