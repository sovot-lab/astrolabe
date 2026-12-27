import {
  degToFileRot,
  listAllNodes,
  REGION_NAMES,
  rotationFields,
  STAGE_SKYBOX_PRESETS,
  STAGE_WEATHER_KINDS,
  type DocNode,
  type FlatComponent,
  type NpcShopItem,
  type NpcShopProfile,
  type PortalLinkComponent,
  type StageSkyboxPreset,
  type StageWeatherKind,
} from '@astrolabe/core';
import { getTargetProfile } from '@astrolabe/targets';
import { askDialog } from '../app/confirmDialog.ts';
import { clampNum, el } from '../app/dom.ts';
import { resolveOverworldPixel } from '../render/overworldTerrain.ts';
import { createAccordionSection } from './accordion.ts';
import { buildAmbientZonesSection } from './ambientZonePanel.ts';
import { createIconButton } from './icons.ts';
import { buildLiquidPlanesSection, buildTerrainSculptSection } from './liquidSculptPanel.ts';
import { buildNpcDialogueTreeControls } from './npcDialogueEditor.ts';
import { bindNumberField } from './numberField.ts';
import { buildOverworldRoadsSection } from './overworldRoadsPanel.ts';
import type { StudioPanelHost } from './types.ts';

/** Stage deletion has no undo, so a stage that holds work is named and confirmed first. */
async function deleteStageAfterConfirm(host: StudioPanelHost, stageId: string): Promise<void> {
  const stage = host.getStagesSnapshot().stages.find((s) => s.id === stageId);
  if (!stage) return;
  const count = Object.keys(stage.nodes).length;
  const { ground, liquids } = stage.environment;
  if (count > 0 || ground.mode === 'land' || liquids.length > 0) {
    const answer = await askDialog({
      title: 'Delete stage?',
      message: `Delete stage "${stage.name}" and its ${count} node${count === 1 ? '' : 's'}? This cannot be undone.`,
      choices: [
        { id: 'cancel', label: 'Cancel' },
        { id: 'delete', label: 'Delete stage', primary: true },
      ],
      cancelId: 'cancel',
    });
    if (answer !== 'delete') return;
  }
  host.deleteStage(stageId);
}

/** Builds stage atmosphere, overworld slot, fork link, RMB interior, PortalLink, and NPC inspector sections. */
export function buildStageEnvironmentSection(host: StudioPanelHost): HTMLElement {
  const snap = host.getStagesSnapshot();
  const st = snap.currentStage;
  const atmo = st.environment.atmosphere;
  const root = document.createElement('div');
  root.style.display = 'flex';
  root.style.flexDirection = 'column';
  root.style.gap = '8px';

  let headerAction: HTMLElement | undefined;
  if (snap.stages.length > 1) {
    const delBtn = createIconButton('trash', {
      label: 'Delete',
      title: 'Delete active stage',
      className: 'mini-btn',
      iconSize: 12,
    });
    delBtn.onclick = () => void deleteStageAfterConfirm(host, st.id);
    headerAction = delBtn;
  }

  const stageKindLabel =
    st.kind === 'outdoor_parcel'
      ? 'Parcel'
      : st.kind === 'classic_exterior'
        ? 'RMB'
        : st.kind === 'pocket_skybox'
          ? 'Skybox'
          : st.kind === 'dungeon'
            ? 'Dungeon'
            : st.kind;

  const { section: envSec, body: envBody } = createAccordionSection('stage-env', 'Stage', 'cloud-sun', {
    badge: stageKindLabel,
    headerAction,
  });

  const nameRow = el('div', 'insp-row');
  nameRow.appendChild(el('span', 'field-label', 'Name'));
  const nameIn = document.createElement('input');
  nameIn.type = 'text';
  nameIn.value = st.name;
  nameIn.onchange = () => host.updateStageEnvironment({ name: nameIn.value });
  nameRow.appendChild(nameIn);
  envBody.appendChild(nameRow);

  const skyRow = el('div', 'insp-row');
  skyRow.appendChild(el('span', 'field-label', 'Skybox'));
  const skySel = document.createElement('select');
  skySel.id = 'stage-skybox-select';
  for (const preset of STAGE_SKYBOX_PRESETS) {
    if (host.target === 'bunnyfall' && preset === 'aurbic' && atmo.skybox !== 'aurbic') {
      continue;
    }
    const opt = document.createElement('option');
    opt.value = preset;
    opt.textContent = preset === 'aurbic' ? 'aurbic (custom)' : preset;
    if (preset === atmo.skybox) opt.selected = true;
    skySel.appendChild(opt);
  }
  skySel.onchange = () => host.updateStageEnvironment({ skybox: skySel.value as StageSkyboxPreset });
  skyRow.appendChild(skySel);
  envBody.appendChild(skyRow);

  const weatherRow = el('div', 'insp-row');
  weatherRow.appendChild(el('span', 'field-label', 'Weather'));
  const weatherSel = document.createElement('select');
  weatherSel.id = 'stage-weather-select';
  for (const w of STAGE_WEATHER_KINDS) {
    const opt = document.createElement('option');
    opt.value = w;
    opt.textContent = w;
    if (w === atmo.weather) opt.selected = true;
    weatherSel.appendChild(opt);
  }
  weatherSel.onchange = () => host.updateStageEnvironment({ weather: weatherSel.value as StageWeatherKind });
  weatherRow.appendChild(weatherSel);
  envBody.appendChild(weatherRow);

  if (atmo.skybox !== 'dungeon_dark') {
    const tod = typeof atmo.timeOfDayHours === 'number' ? atmo.timeOfDayHours : 12;
    const timeRow = el('div', 'insp-row');
    timeRow.appendChild(el('span', 'field-label', `Time ${tod.toFixed(1)}h`));
    const timeIn = document.createElement('input');
    timeIn.id = 'stage-time-slider';
    timeIn.type = 'range';
    timeIn.min = '0';
    timeIn.max = '24';
    timeIn.step = '0.5';
    timeIn.value = String(tod);
    timeIn.onchange = () => host.updateStageEnvironment({ timeOfDayHours: Number(timeIn.value) });
    timeRow.appendChild(timeIn);
    envBody.appendChild(timeRow);
  }

  const gRow = el('div', 'insp-row');
  gRow.appendChild(el('span', 'field-label', 'Ground'));
  const gSel = document.createElement('select');
  gSel.id = 'stage-ground-select';
  for (const m of ['grid', 'groundSnap', 'rmbTiles', 'land'] as const) {
    const opt = document.createElement('option');
    opt.value = m;
    opt.textContent = m === 'groundSnap' ? 'Ground Pad' : m === 'rmbTiles' ? 'RMB Tiles' : m === 'land' ? 'Sculptable Land' : 'Dungeon Grid';
    if (st.environment.ground.mode === m) opt.selected = true;
    gSel.appendChild(opt);
  }
  gSel.onchange = () => {
    if (gSel.value === 'land') host.enableSculptableLand();
    else host.updateStageEnvironment({ groundMode: gSel.value as 'grid' | 'groundSnap' | 'rmbTiles' });
  };
  gRow.appendChild(gSel);
  envBody.appendChild(gRow);

  if (st.environment.ground.mode === 'groundSnap') {
    const padRow = el('div', 'insp-row');
    padRow.appendChild(el('span', 'field-label', 'Pad Radius'));
    const padIn = document.createElement('input');
    padIn.type = 'number';
    padIn.min = '8';
    padIn.max = '512';
    padIn.step = '8';
    padIn.value = String(st.environment.ground.padHalfExtentM);
    bindNumberField(padIn, (n) => host.updateStageEnvironment({ padHalfExtentM: clampNum(n, 8, 512) }));
    padRow.appendChild(padIn);
    envBody.appendChild(padRow);
  }

  root.appendChild(envSec);
  root.appendChild(buildTerrainSculptSection(host));
  if (
    st.kind === 'outdoor_parcel' ||
    st.kind === 'classic_exterior' ||
    st.kind === 'pocket_skybox' ||
    Boolean(st.environment.roads?.length)
  ) {
    root.appendChild(buildOverworldRoadsSection(host));
  }
  root.appendChild(buildLiquidPlanesSection(host));
  root.appendChild(buildAmbientZonesSection(host));

  if (st.kind === 'dungeon' || st.kind === 'classic_exterior' || st.kind === 'outdoor_parcel') {
    const { section: slotSec, body: slotBody } = createAccordionSection('overworld-slot', 'Overworld Slot', 'globe');

    const presets = host.assets.listNotableOverworldSlots();
    const presetRow = el('div', 'insp-row');
    presetRow.appendChild(el('span', 'field-label', 'Slot Preset'));
    const presetSel = document.createElement('select');
    presetSel.id = 'overworld-slot-preset';
    const customOpt = document.createElement('option');
    customOpt.value = '';
    customOpt.textContent = 'Custom Pixel';
    presetSel.appendChild(customOpt);
    for (const p of presets) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.label;
      if (p.pixelX === st.metadata.pixelX && p.pixelY === st.metadata.pixelY) {
        opt.selected = true;
      }
      presetSel.appendChild(opt);
    }
    presetSel.onchange = () => {
      const chosen = presets.find((p) => p.id === presetSel.value);
      if (!chosen) return;
      host.updateOverworldSlot({
        pixelX: chosen.pixelX,
        pixelY: chosen.pixelY,
        regionIndex: chosen.regionIndex,
        worldClimate: chosen.worldClimate,
        entranceBlock: chosen.entranceBlock,
        showSurroundings: true,
      });
    };
    presetRow.appendChild(presetSel);
    slotBody.appendChild(presetRow);

    const coordRow = el('div', 'insp-row');
    coordRow.appendChild(el('span', 'field-label', 'Pixel X / Y'));
    const pxIn = document.createElement('input');
    pxIn.id = 'overworld-pixel-x';
    pxIn.type = 'number';
    pxIn.min = '0';
    pxIn.max = '999';
    pxIn.value = String(st.metadata.pixelX ?? 0);
    bindNumberField(pxIn, (pixelX) => host.updateOverworldSlot({ pixelX }));
    const pyIn = document.createElement('input');
    pyIn.id = 'overworld-pixel-y';
    pyIn.type = 'number';
    pyIn.min = '0';
    pyIn.max = '499';
    pyIn.value = String(st.metadata.pixelY ?? 0);
    bindNumberField(pyIn, (pixelY) => host.updateOverworldSlot({ pixelY }));
    coordRow.append(pxIn, pyIn);
    slotBody.appendChild(coordRow);

    if (st.kind === 'dungeon') {
      const entRow = el('div', 'insp-row');
      entRow.appendChild(el('span', 'field-label', 'Surface RMB'));
      const entIn = document.createElement('input');
      entIn.id = 'overworld-entrance-rmb';
      entIn.type = 'text';
      entIn.value = st.metadata.entranceBlock ?? '';
      entIn.placeholder = 'CUSTAA30.RMB';
      entIn.onchange = () => host.updateOverworldSlot({ entranceBlock: entIn.value });
      entRow.appendChild(entIn);
      slotBody.appendChild(entRow);
    }

    const rName = REGION_NAMES[st.metadata.regionIndex] ?? `Region ${st.metadata.regionIndex}`;
    const effPx = resolveOverworldPixel(host.store.activeDoc, st.environment, st.kind);
    const coordNote = effPx.isDefault
      ? `Default preview (${effPx.px}, ${effPx.py})`
      : `Pixel (${effPx.px}, ${effPx.py})`;
    slotBody.appendChild(el('div', 'insp-note', `${rName} · Climate ${st.metadata.worldClimate} · ${coordNote}`));

    const btnRow = el('div', 'insp-row');
    const toggleSurrBtn = createIconButton('globe', {
      id: 'inspector-surroundings-btn',
      label: host.session.readability.overworldSurroundings ? 'Hide Surroundings' : 'Show Surroundings',
      className: host.session.readability.overworldSurroundings ? 'solid teal-on' : 'solid',
      iconSize: 13,
    });
    toggleSurrBtn.onclick = () => {
      host.updateOverworldSlot({ showSurroundings: !host.session.readability.overworldSurroundings });
    };
    btnRow.appendChild(toggleSurrBtn);

    if (st.kind === 'dungeon') {
      const openExtBtn = createIconButton('door-open', {
        id: 'open-slotted-exterior-btn',
        label: 'Edit Surface RMB',
        className: 'primary',
        iconSize: 13,
      });
      openExtBtn.onclick = () => host.openSlottedExteriorStage();
      btnRow.appendChild(openExtBtn);
    }
    slotBody.appendChild(btnRow);
    root.appendChild(slotSec);

    const fk = host.assets.forkGround.getState(host.target);
    const fkShort = getTargetProfile(host.target).shortLabel;
    const { section: fkSec, body: fkBody } = createAccordionSection('live-fork', 'Live Ground Fork', 'database', {
      badge: fk.connected ? 'Live' : 'Base',
    });
    const fkText = fk.connected
      ? `${fk.statusLabel}${fk.riversLoading ? ' · Loading rivers...' : ''}`
      : `${fkShort} · Not linked (select game folder for live ground; using ARENA2 base)`;
    fkBody.appendChild(el('div', 'insp-note', fkText));

    const fkBtnRow = el('div', 'insp-row');
    const linkForkBtn = createIconButton('folder-open', {
      id: 'link-fork-folder-btn',
      label: fk.connected ? `Change ${fkShort} Folder` : `Link ${fkShort} Folder`,
      className: fk.connected ? 'solid teal-on' : 'solid',
      iconSize: 13,
    });
    linkForkBtn.onclick = () => void host.connectForkFolder(host.target);
    fkBtnRow.appendChild(linkForkBtn);
    if (!fk.connected) {
      const autoForkBtn = createIconButton('search', {
        id: 'autodetect-fork-folder-btn',
        label: 'Auto-Detect',
        title: 'Scan standard folders for ARENA2 and Bunnyfall',
        className: 'solid',
        iconSize: 13,
      });
      autoForkBtn.onclick = () => void host.autoDetectInstalls?.();
      fkBtnRow.appendChild(autoForkBtn);
    }
    fkBody.appendChild(fkBtnRow);
    root.appendChild(fkSec);
  }

  return root;
}

/** Builds node-specific Classic RMB Building Interior, PortalLink, and NPC sections when applicable. */
export function buildMultiStageNodeSections(host: StudioPanelHost, sel: DocNode): HTMLElement[] {
  const out: HTMLElement[] = [];

  if (typeof sel.meta?.rmbBlockName === 'string' && typeof sel.meta?.buildingIndex === 'number') {
    const hasInt = Boolean(sel.meta.hasClassicInterior);
    const { section: bSec, body: bBody } = createAccordionSection('classic-building', `Classic Building #${sel.meta.buildingIndex}`, 'home');
    bBody.appendChild(
      el(
        'div',
        'insp-note',
        hasInt
          ? `Populated classic interior in ${sel.meta.rmbBlockName}.`
          : `Empty classic building in ${sel.meta.rmbBlockName}; creating an editable interior shell.`,
      ),
    );
    const openBtn = createIconButton('door-open', {
      id: 'open-building-interior-btn',
      label: hasInt ? 'Open Classic Interior' : 'Create Interior Shell',
      className: 'primary',
      iconSize: 13,
    });
    openBtn.onclick = () => host.openOrCreateBuildingInterior(sel.id);
    bBody.appendChild(openBtn);
    out.push(bSec);
  }

  const portal = sel.components.find((c) => c.kind === 'portalLink') as PortalLinkComponent | undefined;
  if (portal) {
    const stages = host.getStagesSnapshot().stages;
    const { section: pSec, body: pBody } = createAccordionSection('portal-link', 'Stage Portal Link', 'door-open');

    const latest = (): DocNode => host.store.activeDoc.nodes[sel.id] ?? sel;
    const updatePortal = (patch: Partial<PortalLinkComponent>, msg: string) => {
      const next = latest().components.map((c) => (c.kind === 'portalLink' ? { ...c, ...patch } : c));
      host.store.updateNode(sel.id, { components: next }, msg);
    };

    const stRow = el('div', 'insp-row');
    stRow.appendChild(el('span', 'field-label', 'Target Stage'));
    const stSel = document.createElement('select');
    stSel.id = 'portal-target-stage-select';
    for (const s of stages) {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = `${s.name} (${s.kind})`;
      if (s.id === portal.targetStageId) opt.selected = true;
      stSel.appendChild(opt);
    }
    if (!stages.some((s) => s.id === portal.targetStageId)) {
      const missing = document.createElement('option');
      missing.value = portal.targetStageId;
      missing.textContent = `Missing stage (${portal.targetStageId})`;
      missing.selected = true;
      stSel.appendChild(missing);
    }
    stSel.onchange = () => updatePortal({ targetStageId: stSel.value }, 'Change portal target stage');
    stRow.appendChild(stSel);
    pBody.appendChild(stRow);

    const kindRow = el('div', 'insp-row');
    kindRow.appendChild(el('span', 'field-label', 'Portal Kind'));
    const kindSel = document.createElement('select');
    for (const pk of ['dungeon_door', 'building_door', 'gate', 'ladder', 'teleporter'] as const) {
      const opt = document.createElement('option');
      opt.value = pk;
      opt.textContent = pk;
      if (pk === portal.portalKind) opt.selected = true;
      kindSel.appendChild(opt);
    }
    kindSel.onchange = () => updatePortal({ portalKind: kindSel.value as PortalLinkComponent['portalKind'] }, 'Change portal kind');
    kindRow.appendChild(kindSel);
    pBody.appendChild(kindRow);

    const tagRow = el('div', 'insp-row');
    tagRow.appendChild(el('span', 'field-label', 'Spawn Tag'));
    const tagIn = document.createElement('input');
    tagIn.type = 'text';
    tagIn.value = portal.targetSpawnTag ?? 'entry';
    tagIn.onchange = () => updatePortal({ targetSpawnTag: tagIn.value.trim() || undefined }, 'Edit portal spawn tag');
    tagRow.appendChild(tagIn);
    pBody.appendChild(tagRow);

    const keyRow = el('div', 'insp-row');
    keyRow.appendChild(el('span', 'field-label', 'Lock Key'));
    const keyIn = document.createElement('input');
    keyIn.type = 'text';
    keyIn.placeholder = '(unlocked)';
    keyIn.value = portal.lockKeyId ?? '';
    keyIn.onchange = () => updatePortal({ lockKeyId: keyIn.value.trim() || undefined }, 'Edit portal key lock');
    keyRow.appendChild(keyIn);
    pBody.appendChild(keyRow);

    const jumpBtn = createIconButton('route', {
      id: 'portal-jump-stage-btn',
      label: 'Jump to Target Stage',
      className: 'solid teal-on',
      iconSize: 13,
    });
    if (!stages.some((s) => s.id === portal.targetStageId)) {
      jumpBtn.disabled = true;
      jumpBtn.title = 'The target stage was deleted. Choose another one above.';
    }
    jumpBtn.onclick = () => {
      const now = latest().components.find((c) => c.kind === 'portalLink') as PortalLinkComponent | undefined;
      host.switchStage((now ?? portal).targetStageId);
    };
    pBody.appendChild(jumpBtn);
    out.push(pSec);
  } else if (sel.kind === 'exit' || sel.kind === 'trigger') {
    const stages = host.getStagesSnapshot().stages;
    if (stages.length > 1) {
      const { section: addSec, body: addBody } = createAccordionSection('portal-link', 'Stage Portal Link', 'door-open');
      const attachBtn = createIconButton('link', {
        id: 'attach-portal-link-btn',
        label: 'Attach Portal Link to Stage...',
        className: 'solid',
        iconSize: 13,
      });
      attachBtn.onclick = () => {
        const curId = host.getStagesSnapshot().activeStageId;
        const other = stages.find((s) => s.id !== curId) ?? stages[0]!;
        const nextComp: PortalLinkComponent = {
          kind: 'portalLink',
          targetStageId: other.id,
          targetSpawnTag: 'entry',
          portalKind: 'dungeon_door',
          bidirectional: true,
        };
        const node = host.store.activeDoc.nodes[sel.id] ?? sel;
        host.store.updateNode(sel.id, { components: [...node.components, nextComp] }, 'Attach PortalLink');
      };
      addBody.appendChild(attachBtn);
      out.push(addSec);
    }
  }

  const flat = sel.components.find((c) => c.kind === 'flat') as FlatComponent | undefined;
  if (flat?.npcProfile) {
    type NpcProfile = NonNullable<FlatComponent['npcProfile']>;
    type ConditionalRule = NonNullable<NpcProfile['conditionalLines']>[number];
    const prof = flat.npcProfile;
    const condLen = prof.conditionalLines?.length ?? 0;
    const treeLen = prof.dialogueNodes?.length ?? 0;
    const badgeParts: string[] = [];
    if (condLen) badgeParts.push(`${condLen} cond`);
    if (treeLen) badgeParts.push(`${treeLen} tree`);
    const { section: nSec, body: nBody } = createAccordionSection('npc-profile', 'NPC Profile', 'user', {
      badge: badgeParts.length > 0 ? badgeParts.join(' · ') : undefined,
    });

    const getLatestNpc = (): NpcProfile => {
      const curNode = host.store.activeDoc.nodes[sel.id] ?? sel;
      const curFlat = curNode.components.find((c) => c.kind === 'flat') as FlatComponent | undefined;
      return curFlat?.npcProfile ?? prof;
    };

    const updateNpc = (patch: Partial<NpcProfile>, msg: string) => {
      const curNode = host.store.activeDoc.nodes[sel.id] ?? sel;
      const curProf = getLatestNpc();
      const next = curNode.components.map((c) =>
        c.kind === 'flat' ? { ...c, npcProfile: { ...curProf, ...patch } } : c,
      );
      const turn = patch.yawDeg === undefined ? {} : rotationFields(degToFileRot([0, patch.yawDeg, 0]));
      host.store.updateNode(sel.id, { components: next, ...turn }, msg);
    };

    const nameRow = el('div', 'insp-row');
    nameRow.appendChild(el('span', 'field-label', 'NPC Name'));
    const nameIn = document.createElement('input');
    nameIn.id = 'npc-name-input';
    nameIn.type = 'text';
    nameIn.value = prof.name;
    nameIn.onchange = () => updateNpc({ name: nameIn.value.trim() || getLatestNpc().name }, 'Rename NPC');
    nameRow.appendChild(nameIn);
    nBody.appendChild(nameRow);

    const linesRow = el('div', 'insp-row');
    linesRow.appendChild(el('span', 'field-label', 'Dialogue'));
    const linesIn = document.createElement('input');
    linesIn.id = 'npc-lines-input';
    linesIn.type = 'text';
    linesIn.placeholder = 'Pipe-separated lines';
    linesIn.value = prof.lines.join(' | ');
    linesIn.onchange = () =>
      updateNpc(
        { lines: linesIn.value.split('|').map((s) => s.trim()).filter(Boolean) },
        'Edit NPC dialogue',
      );
    linesRow.appendChild(linesIn);
    nBody.appendChild(linesRow);

    const routeRow = el('div', 'insp-row');
    routeRow.appendChild(el('span', 'field-label', 'Route'));
    const routeSel = document.createElement('select');
    routeSel.id = 'npc-route-select';
    const noneOpt = document.createElement('option');
    noneOpt.value = '';
    noneOpt.textContent = 'None';
    routeSel.appendChild(noneOpt);
    for (const n of listAllNodes(host.store.activeDoc)) {
      if (n.components.some((c) => c.kind === 'waypointPath')) {
        const opt = document.createElement('option');
        opt.value = n.id;
        opt.textContent = n.name;
        if (prof.routeNodeId === n.id) opt.selected = true;
        routeSel.appendChild(opt);
      }
    }
    routeSel.onchange = () => updateNpc({ routeNodeId: routeSel.value || undefined }, 'Set NPC route');
    routeRow.appendChild(routeSel);
    nBody.appendChild(routeRow);

    const dimsRow = el('div', 'insp-split-2');
    const heightWrap = document.createElement('label');
    heightWrap.className = 'num-field';
    heightWrap.appendChild(el('span', undefined, 'Height (m)'));
    const heightIn = document.createElement('input');
    heightIn.id = 'npc-height-input';
    heightIn.type = 'number';
    heightIn.min = '0.5';
    heightIn.max = '5';
    heightIn.step = '0.1';
    heightIn.value = String(prof.heightM ?? 1.8);
    bindNumberField(heightIn, (parsed) => {
      const nextH = clampNum(parsed, 0.5, 5);
      updateNpc({ heightM: Number(nextH.toFixed(2)) }, 'Set NPC height');
      return nextH;
    });
    heightWrap.appendChild(heightIn);

    const yawWrap = document.createElement('label');
    yawWrap.className = 'num-field';
    yawWrap.appendChild(el('span', undefined, 'Yaw (deg)'));
    const yawIn = document.createElement('input');
    yawIn.id = 'npc-yaw-input';
    yawIn.type = 'number';
    yawIn.min = '-360';
    yawIn.max = '360';
    yawIn.step = '5';
    yawIn.value = String(prof.yawDeg ?? 0);
    bindNumberField(yawIn, (parsed) => {
      const nextYaw = clampNum(parsed, -360, 360);
      updateNpc({ yawDeg: Number(nextYaw.toFixed(1)) }, 'Set NPC yaw');
      return nextYaw;
    });
    yawWrap.appendChild(yawIn);

    dimsRow.append(heightWrap, yawWrap);
    nBody.appendChild(dimsRow);

    const condRules: ConditionalRule[] = prof.conditionalLines ?? [];
    nBody.appendChild(el('div', 'vec3-group-label', `Conditional Dialogue (${condRules.length})`));
    const condList = el('div', 'npc-cond-list');

    const getCurrentConds = (): ConditionalRule[] => {
      const cur = getLatestNpc();
      return (cur.conditionalLines ?? []).map((r) => ({ ...r, lines: [...r.lines] }));
    };

    condRules.forEach((rule, idx) => {
      const card = el('div', 'npc-cond-rule');
      card.dataset.condIndex = String(idx);

      const head = el('div', 'npc-cond-head');
      head.appendChild(el('span', 'wp-point-index', `Rule #${idx + 1}`));
      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'mini-btn danger-btn npc-cond-remove';
      rmBtn.textContent = 'Remove';
      rmBtn.onclick = () => {
        const nextConds = getCurrentConds();
        nextConds.splice(idx, 1);
        updateNpc({ conditionalLines: nextConds.length > 0 ? nextConds : undefined }, 'Remove NPC conditional rule');
        host.syncUi();
      };
      head.appendChild(rmBtn);

      const keyIn = document.createElement('input');
      keyIn.type = 'text';
      keyIn.className = 'npc-cond-key';
      keyIn.placeholder = 'When key ID collected';
      keyIn.value = rule.whenKeyId ?? '';
      keyIn.onchange = () => {
        const nextConds = getCurrentConds();
        if (!nextConds[idx]) return;
        nextConds[idx] = { ...nextConds[idx]!, whenKeyId: keyIn.value.trim() || undefined };
        updateNpc({ conditionalLines: nextConds }, 'Edit NPC key condition');
      };

      const beatIn = document.createElement('input');
      beatIn.type = 'text';
      beatIn.className = 'npc-cond-beat';
      beatIn.placeholder = 'When beat ID completed';
      beatIn.value = rule.whenBeatId ?? '';
      beatIn.onchange = () => {
        const nextConds = getCurrentConds();
        if (!nextConds[idx]) return;
        nextConds[idx] = { ...nextConds[idx]!, whenBeatId: beatIn.value.trim() || undefined };
        updateNpc({ conditionalLines: nextConds }, 'Edit NPC beat condition');
      };

      const killedIn = document.createElement('input');
      killedIn.type = 'text';
      killedIn.className = 'npc-cond-killed';
      killedIn.placeholder = 'When encounter ID defeated';
      killedIn.value = rule.whenKilledId ?? '';
      killedIn.onchange = () => {
        const nextConds = getCurrentConds();
        if (!nextConds[idx]) return;
        nextConds[idx] = { ...nextConds[idx]!, whenKilledId: killedIn.value.trim() || undefined };
        updateNpc({ conditionalLines: nextConds }, 'Edit NPC kill condition');
      };

      const linesArea = document.createElement('textarea');
      linesArea.className = 'npc-cond-lines';
      linesArea.rows = 2;
      linesArea.placeholder = 'One dialogue line per row';
      linesArea.value = rule.lines.join('\n');
      linesArea.onchange = () => {
        const nextConds = getCurrentConds();
        if (!nextConds[idx]) return;
        nextConds[idx] = {
          ...nextConds[idx]!,
          lines: linesArea.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
        };
        updateNpc({ conditionalLines: nextConds }, 'Edit NPC conditional lines');
      };

      card.append(head, keyIn, beatIn, killedIn, linesArea);
      condList.appendChild(card);
    });

    const addCondBtn = document.createElement('button');
    addCondBtn.type = 'button';
    addCondBtn.id = 'npc-add-cond-rule-btn';
    addCondBtn.className = 'solid';
    addCondBtn.textContent = 'Add Rule';
    addCondBtn.onclick = () => {
      const nextConds = getCurrentConds();
      nextConds.push({ lines: [''] });
      updateNpc({ conditionalLines: nextConds }, 'Add NPC conditional rule');
      host.syncUi();
    };

    nBody.append(condList, addCondBtn, buildNpcDialogueTreeControls(host, getLatestNpc, updateNpc), buildNpcShopControls(host, getLatestNpc, updateNpc));
    out.push(nSec);
  }

  return out;
}

function buildNpcShopControls(
  host: StudioPanelHost,
  getLatestNpc: () => NonNullable<FlatComponent['npcProfile']>,
  updateNpc: (patch: Partial<NonNullable<FlatComponent['npcProfile']>>, msg: string) => void,
): HTMLElement {
  const wrap = el('div', 'npc-tree-wrap');
  const prof = getLatestNpc();
  const shop = prof.shopProfile;
  const toggleRow = document.createElement('label');
  toggleRow.className = 'insp-check-row';
  const toggleIn = document.createElement('input');
  toggleIn.id = 'npc-shop-enabled-check';
  toggleIn.type = 'checkbox';
  toggleIn.checked = Boolean(shop);
  toggleIn.onchange = () => {
    if (toggleIn.checked) {
      updateNpc({ shopProfile: { shopName: `${getLatestNpc().name}'s Shop`, stock: [] } }, 'Enable NPC merchant shop');
    } else {
      updateNpc({ shopProfile: undefined }, 'Disable NPC merchant shop');
    }
    host.syncUi();
  };
  toggleRow.append(toggleIn, el('span', undefined, 'Merchant Shop'));
  wrap.appendChild(toggleRow);
  if (!shop) return wrap;

  const getShop = (): NpcShopProfile => {
    const cur = getLatestNpc().shopProfile;
    return cur
      ? { ...cur, stock: cur.stock.map((s) => ({ ...s, itemSpec: { ...s.itemSpec } })) }
      : { shopName: `${getLatestNpc().name}'s Shop`, stock: [] };
  };
  const patchShop = (mut: (s: NpcShopProfile) => void, msg: string) => {
    const next = getShop();
    mut(next);
    updateNpc({ shopProfile: next }, msg);
  };
  const makeField = (label: string, value: string, placeholder: string, onChange: (v: string) => void, id?: string): HTMLElement => {
    const f = el('label', 'npc-tree-field');
    f.appendChild(el('span', 'field-label', label));
    const inp = document.createElement('input');
    if (id) inp.id = id;
    inp.type = 'text';
    inp.value = value;
    inp.placeholder = placeholder;
    inp.onchange = () => onChange(inp.value.trim());
    f.appendChild(inp);
    return f;
  };
  const makeNum = (label: string, value: number | undefined, min: number, onChange: (v: number | undefined) => void): HTMLElement => {
    const f = el('label', 'npc-tree-field');
    f.appendChild(el('span', 'field-label', label));
    const inp = document.createElement('input');
    inp.type = 'number';
    inp.min = String(min);
    inp.step = '1';
    inp.value = value === undefined ? '' : String(value);
    inp.onchange = () => {
      const raw = inp.value.trim();
      if (!raw) {
        onChange(undefined);
        return;
      }
      const parsed = Math.max(min, Math.round(Number(raw) || min));
      inp.value = String(parsed);
      onChange(parsed);
    };
    f.appendChild(inp);
    return f;
  };

  const meta = el('div', 'npc-shop-stack');
  meta.append(
    makeField('Shop Name', shop.shopName, 'Merchant Shop', (v) => patchShop((s) => { s.shopName = v || `${getLatestNpc().name}'s Shop`; }, 'Edit shop name'), 'npc-shop-name-input'),
    makeField('Unlock Key', shop.unlockKeyId ?? '', 'key-id', (v) => patchShop((s) => { s.unlockKeyId = v || undefined; }, 'Edit shop unlock key'), 'npc-shop-unlock-key-input'),
    makeField('Locked Msg', shop.lockedMessage ?? '', 'Locked until quest completes', (v) => patchShop((s) => { s.lockedMessage = v || undefined; }, 'Edit shop locked message'), 'npc-shop-locked-msg-input'),
  );
  wrap.appendChild(meta);
  wrap.appendChild(el('div', 'vec3-group-label', `Stock (${shop.stock.length})`));

  const listEl = el('div', 'npc-tree-list');
  shop.stock.forEach((item, idx) => {
    const card = el('div', 'npc-tree-card');
    card.dataset.shopItemIdx = String(idx);
    const head = el('div', 'npc-tree-card-head');
    head.appendChild(el('span', 'field-label', `Item #${idx + 1}`));
    const rmBtn = document.createElement('button');
    rmBtn.type = 'button';
    rmBtn.className = 'solid mini-btn danger-btn';
    rmBtn.textContent = 'Remove';
    rmBtn.onclick = () => {
      patchShop((s) => { s.stock.splice(idx, 1); }, 'Remove shop item');
      host.syncUi();
    };
    head.appendChild(rmBtn);

    const stack = el('div', 'npc-shop-stack');
    stack.append(
      makeField('ID', item.id, 'item-slug', (v) => patchShop((s) => { if (s.stock[idx] && v) s.stock[idx]!.id = v; }, 'Edit shop item ID')),
      makeField('Name', item.name, 'Healing Potion', (v) => patchShop((s) => { if (s.stock[idx] && v) s.stock[idx]!.name = v; }, 'Edit shop item name')),
      makeField('Item ID', item.itemSpec.matchMode === 'exact' ? (item.itemSpec.itemId ?? '') : '', 'exact-item-id', (v) => patchShop((s) => {
        const cur = s.stock[idx];
        if (!cur || !v) return;
        cur.itemSpec = { matchMode: 'exact', itemId: v, label: cur.name, consume: false, count: 1 };
      }, 'Edit shop item spec')),
    );
    const numGrid = el('div', 'npc-tree-grid');
    numGrid.append(
      makeNum('Price (g)', item.priceGold, 0, (v) => patchShop((s) => { if (s.stock[idx]) s.stock[idx]!.priceGold = v ?? 0; }, 'Edit shop item price')),
      makeNum('Stock', item.stockCount, 1, (v) => patchShop((s) => { if (s.stock[idx]) s.stock[idx]!.stockCount = v; }, 'Edit shop item stock')),
    );
    card.append(head, stack, numGrid);
    listEl.appendChild(card);
  });

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.id = 'npc-add-shop-item-btn';
  addBtn.className = 'solid mini-btn';
  addBtn.textContent = 'Add Stock Item';
  addBtn.onclick = () => {
    patchShop((s) => {
      let n = s.stock.length + 1;
      let id = `item-${n}`;
      while (s.stock.some((it) => it.id === id)) id = `item-${++n}`;
      const newItem: NpcShopItem = {
        id,
        name: `Supply ${n}`,
        priceGold: 25,
        stockCount: 3,
        itemSpec: { matchMode: 'exact', itemId: id, label: `Supply ${n}`, consume: false, count: 1 },
      };
      s.stock.push(newItem);
    }, 'Add shop item');
    host.syncUi();
  };

  wrap.append(listEl, addBtn);
  return wrap;
}
