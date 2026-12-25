import { createProceduralAssetKit } from '@astrolabe/core';
import { el } from '../app/dom.ts';
import { bindTablistArrows } from '../app/focusTrap.ts';
import { openWorldDataJsonFile } from '../desktopBridge.ts';
import {
  CLASSIC_ARCH3D_ARCHITECTURE,
  CLASSIC_ARCH3D_PROPS,
  CLASSIC_FLAT_PROPS,
  classicEnemyTextureArchive,
  classicLootTexture,
  SCENARIO_PRESETS,
} from '../assetCatalog.ts';
import { keepDrawerScroll } from './drawerScroll.ts';
import { createIconButton } from './icons.ts';
import { renderLibraryKits } from './kitsPanel.ts';
import type { StudioPanelHost } from './types.ts';

function renderWorldDataImportButtons(host: StudioPanelHost, kind: 'RDB' | 'RMB'): HTMLElement {
  const row = el('div', 'worlddata-import-row');
  const fileIn = document.createElement('input');
  fileIn.type = 'file';
  fileIn.accept = '.json';
  fileIn.hidden = true;
  let pendingMode: 'new' | 'insert' = 'new';
  const handleJson = (rawText: string, fileName: string, mode: 'new' | 'insert') => {
    try {
      const parsed = JSON.parse(rawText) as unknown;
      host.importWorldDataJson?.(parsed, fileName, mode);
    } catch (err) {
      host.showToast(`Import failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  fileIn.onchange = async () => {
    const file = fileIn.files?.[0];
    if (!file) return;
    try {
      handleJson(await file.text(), file.name, pendingMode);
    } finally {
      fileIn.value = '';
    }
  };
  const trigger = async (mode: 'new' | 'insert') => {
    const opened = await openWorldDataJsonFile();
    if (opened === 'cancelled') return;
    if (opened) {
      handleJson(new TextDecoder('utf-8').decode(opened.data), opened.name, mode);
      return;
    }
    pendingMode = mode;
    fileIn.click();
  };
  const openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.id = `import-${kind.toLowerCase()}-json-new-btn`;
  openBtn.className = 'solid mini-btn';
  openBtn.textContent = `Open .${kind}.json`;
  openBtn.onclick = () => void trigger('new');
  const insertBtn = document.createElement('button');
  insertBtn.type = 'button';
  insertBtn.id = `import-${kind.toLowerCase()}-json-insert-btn`;
  insertBtn.className = 'solid mini-btn teal-on';
  insertBtn.textContent = `Insert .${kind}.json`;
  insertBtn.onclick = () => void trigger('insert');
  row.append(fileIn, openBtn, insertBtn);
  return row;
}

function renderLibraryAssets(host: StudioPanelHost, body: HTMLElement): void {
  const mode = host.session.assetMode;
  const search = document.createElement('input');
  search.id = 'asset-palette-filter';
  search.className = 'lib-search';
  search.placeholder = 'Filter ARCH3D props or flats...';
  search.value = host.assetSearch;

  const archKitHead = document.createElement('div');
  archKitHead.className = 'insp-label';
  archKitHead.textContent = 'Modular ARCH3D Architecture (3.2m Grid)';
  const archKitGrid = document.createElement('div');
  archKitGrid.className = 'asset-thumb-grid';

  const archHead = document.createElement('div');
  archHead.className = 'insp-label';
  archHead.textContent = 'Classic ARCH3D Props';
  const archGrid = document.createElement('div');
  archGrid.className = 'asset-thumb-grid';

  const flatHead = document.createElement('div');
  flatHead.className = 'insp-label';
  flatHead.textContent = 'Classic Flats & Clutter';
  const flatGrid = document.createElement('div');
  flatGrid.className = 'asset-thumb-grid';

  const attachThumb = (imgEl: HTMLImageElement, arch: number, rec: number, transparentZero: boolean, spriteKind?: 'flat') => {
    void host.assets.getTextureThumbnailUrl(arch, rec, mode, transparentZero, spriteKind).then((url) => {
      if (imgEl.isConnected) imgEl.src = url;
    });
  };

  const attachArchThumb = (imgEl: HTMLImageElement, modelId: number, arch: number, rec: number, kitHint: string) => {
    void host.assets.getArch3dThumbnailUrl(modelId, arch, rec, mode, kitHint).then((url) => {
      if (imgEl.isConnected) imgEl.src = url;
    });
  };

  const appendArchCards = (grid: HTMLElement, rawProps: typeof CLASSIC_ARCH3D_PROPS, q: string) => {
    grid.replaceChildren();
    for (const prop of host.assets.listAvailableArch3dProps(rawProps)) {
      if (q && !prop.label.toLowerCase().includes(q) && !String(prop.modelId).includes(q)) continue;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'asset-thumb-card';
      card.dataset.arch3dProp = String(prop.modelId);
      const img = document.createElement('img');
      img.className = 'asset-thumb-img';
      img.alt = prop.label;
      const lbl = document.createElement('span');
      lbl.textContent = prop.label;
      card.append(img, lbl);
      attachArchThumb(img, prop.modelId, prop.thumbArchive, prop.thumbRecord, prop.category);
      card.onclick = () => {
        host.startPlacement(
          prop.label,
          (pos) => ({
            id: `added-arch-${prop.modelId}-${Date.now().toString(36).slice(-4)}-${Math.random().toString(36).slice(2, 5)}`,
            parentId: host.defaultParentRoomId(),
            name: prop.label,
            kind: 'mesh',
            t: pos,
            r: [0, 0, 0],
            s: [1, 1, 1],
            components: [{ kind: 'archRef', modelId: prop.modelId, description: prop.description }],
          }),
          prop.modelId,
        );
      };
      grid.appendChild(card);
    }
  };

  const fill = () => {
    const q = host.assetSearch.trim().toLowerCase();
    appendArchCards(archKitGrid, CLASSIC_ARCH3D_ARCHITECTURE, q);
    appendArchCards(archGrid, CLASSIC_ARCH3D_PROPS, q);

    flatGrid.replaceChildren();
    for (const fp of CLASSIC_FLAT_PROPS) {
      if (q && !fp.label.toLowerCase().includes(q)) continue;
      const card = document.createElement('button');
      card.className = 'asset-thumb-card';
      card.dataset.flatProp = `${fp.archive}:${fp.record}`;
      const img = document.createElement('img');
      img.className = 'asset-thumb-img is-sprite';
      img.alt = fp.label;
      const lbl = document.createElement('span');
      lbl.textContent = fp.label;
      card.append(img, lbl);
      attachThumb(img, fp.archive, fp.record, true, 'flat');
      card.onclick = () => {
        host.startPlacement(fp.label, (pos) => ({
          id: `added-flat-${fp.archive}-${fp.record}-${Date.now().toString(36).slice(-4)}-${Math.random().toString(36).slice(2, 5)}`,
          parentId: host.defaultParentRoomId(),
          name: fp.label,
          kind: 'flat',
          t: pos,
          r: [0, 0, 0],
          s: [1, 1, 1],
          components: [{ kind: 'flat', textureArchive: fp.archive, textureRecord: fp.record, flags: 0, magnitude: 1 }],
        }));
      };
      flatGrid.appendChild(card);
    }
  };

  search.oninput = () => {
    host.assetSearch = search.value;
    fill();
  };
  fill();
  body.append(search, archKitHead, archKitGrid, archHead, archGrid, flatHead, flatGrid);
}

function renderLibraryScenario(host: StudioPanelHost, body: HTMLElement): void {
  const note = document.createElement('div');
  note.className = 'insp-label';
  note.textContent = 'Markers, Lights, Encounters, Loot, and Beats';
  body.appendChild(note);

  const quickMarkers: Array<{
    presetId: string;
    cat: string;
    name: string;
    desc: string;
    kind: 'spawn' | 'exit' | 'light';
  }> = [
    { presetId: 'marker-spawn', cat: 'START', name: 'Player Start (199.10)', desc: 'Sets player entry point inside your entrance hall.', kind: 'spawn' },
    { presetId: 'marker-exit', cat: 'EXIT', name: 'Dungeon Exit (199.8)', desc: 'Sets walkable dungeon exit anchor near the exit door.', kind: 'exit' },
    { presetId: 'marker-light', cat: 'LIGHT', name: 'Amber Brazier Light', desc: 'Adds a warm 9 m point light visible in Torchlight mode.', kind: 'light' },
  ];
  for (const m of quickMarkers) {
    const mc = document.createElement('button');
    mc.className = 'lib-item';
    mc.dataset.scenarioPreset = m.presetId;
    mc.append(
      el('span', 'lib-item-cat', m.cat),
      el('span', 'lib-item-name', m.name),
      el('span', 'lib-item-desc', m.desc),
    );
    mc.onclick = () => {
      host.startPlacement(m.name, (pos) => ({
        id: `added-${m.kind}-${Date.now().toString(36).slice(-4)}-${Math.random().toString(36).slice(2, 5)}`,
        parentId: host.defaultParentRoomId(),
        name: m.name,
        kind: m.kind,
        t: [pos[0], Number((pos[1] + (m.kind === 'light' ? 2.2 : 0.05)).toFixed(2)), pos[2]],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components:
          m.kind === 'spawn'
            ? [{ kind: 'spawn', tag: 'start', isStarting: true }]
            : m.kind === 'exit'
              ? [{ kind: 'exit', tag: 'exit' }]
              : [{ kind: 'light', radius: 9, color: '#ffa84c', unknown1: 0, unknown2: 0 }],
      }));
    };
    body.appendChild(mc);
  }

  const mode = host.session.assetMode;
  for (const p of SCENARIO_PRESETS) {
    const card = document.createElement('button');
    card.className = 'lib-item lib-item-with-thumb';
    card.dataset.scenarioPreset = p.id;
    const img = document.createElement('img');
    img.className = 'lib-thumb-img';
    img.alt = p.label;
    const texSpec = p.kind === 'encounter'
      ? classicEnemyTextureArchive(p.enemyId ?? 134)
      : p.kind === 'loot'
        ? classicLootTexture(p.lootTable ?? 'gold')
        : { archive: 199, record: 11 };
    void host.assets.getTextureThumbnailUrl(texSpec.archive, texSpec.record, mode, true, p.kind === 'encounter' ? 'encounter' : 'loot').then((url) => {
      if (img.isConnected) img.src = url;
    });
    const textCol = el('div', 'lib-item-text');
    textCol.append(
      el('span', 'lib-item-cat', p.kind.toUpperCase()),
      el('span', 'lib-item-name', p.label),
      el('span', 'lib-item-desc', p.summary),
    );
    card.append(img, textCol);
    card.onclick = () => {
      host.startPlacement(p.label, (pos) => {
        const id = `added-${p.id}-${Date.now().toString(36).slice(-4)}-${Math.random().toString(36).slice(2, 5)}`;
        const t: [number, number, number] = [pos[0], p.kind === 'scenario' ? Number((pos[1] + 0.2).toFixed(2)) : pos[1], pos[2]];
        const comp =
          p.kind === 'encounter'
            ? ({ kind: 'encounter', enemyId: p.enemyId ?? 134, enemyName: p.enemyName ?? p.label, count: p.count ?? 1, levelTier: p.levelTier ?? 3 } as const)
            : p.kind === 'loot'
              ? ({ kind: 'loot', containerName: p.containerName ?? p.label, lootTable: p.lootTable ?? 'gold', lockLevel: p.lockLevel ?? 0, grantsKeyId: p.grantsKeyId } as const)
              : ({ kind: 'scenarioBeat', beatKind: p.beatKind ?? 'objective', order: p.order ?? 1, title: p.title ?? p.label, text: p.text ?? p.summary } as const);
        return {
          id,
          parentId: host.defaultParentRoomId(),
          name: p.label,
          kind: p.kind,
          t,
          r: [0, 0, 0],
          s: [1, 1, 1],
          components: [{ ...comp }],
        };
      });
    };
    body.appendChild(card);
  }

  const wpCard = document.createElement('button');
  wpCard.className = 'lib-item';
  wpCard.dataset.scenarioPreset = 'waypoint-patrol';
  wpCard.append(
    el('span', 'lib-item-cat', 'WAYPOINT'),
    el('span', 'lib-item-name', 'Patrol Waypoint Loop'),
    el('span', 'lib-item-desc', 'Places a 4-point animated patrol route for guards.'),
  );
  wpCard.onclick = () => {
    host.startPlacement('Patrol Waypoint Loop', (pos) => ({
      id: `added-wp-${Date.now().toString(36).slice(-4)}-${Math.random().toString(36).slice(2, 5)}`,
      parentId: host.defaultParentRoomId(),
      name: 'Patrol Waypoint Loop',
      kind: 'waypoint',
      t: pos,
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{
        kind: 'waypointPath',
        points: [
          [pos[0], pos[1], pos[2]],
          [pos[0] + 4, pos[1], pos[2]],
          [pos[0] + 4, pos[1], pos[2] + 4],
          [pos[0], pos[1], pos[2] + 4],
        ],
        loop: true,
        waitSec: 0.4,
        speed: 2.2,
      }],
    }));
  };
  body.appendChild(wpCard);

  const scriptCard = document.createElement('button');
  scriptCard.className = 'lib-item';
  scriptCard.dataset.scenarioPreset = 'script-rule';
  scriptCard.append(
    el('span', 'lib-item-cat', 'SCRIPT'),
    el('span', 'lib-item-name', 'Portable Script Rule'),
    el('span', 'lib-item-desc', 'Places an event-driven trigger/interact script rule.'),
  );
  scriptCard.onclick = () => {
    host.startPlacement('Portable Script Rule', (pos) => ({
      id: `added-script-${Date.now().toString(36).slice(-4)}-${Math.random().toString(36).slice(2, 5)}`,
      parentId: host.defaultParentRoomId(),
      name: 'Portable Script Rule',
      kind: 'script',
      t: [pos[0], Number((pos[1] + 0.3).toFixed(2)), pos[2]],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{
        kind: 'scriptRule',
        triggerEvent: 'onEnter',
        actions: [{ type: 'message', value: 'A faint chill sweeps across the stones.' }],
      }],
    }));
  };
  body.appendChild(scriptCard);

  const portalCard = document.createElement('button');
  portalCard.className = 'lib-item';
  portalCard.dataset.scenarioPreset = 'portal-link';
  portalCard.append(
    el('span', 'lib-item-cat', 'PORTAL'),
    el('span', 'lib-item-name', 'Stage Portal Link'),
    el('span', 'lib-item-desc', 'Places an interactive doorway linking to another stage.'),
  );
  portalCard.onclick = () => {
    const snap = host.getStagesSnapshot();
    const other = snap.stages.find((s) => s.id !== snap.activeStageId) ?? snap.currentStage;
    host.startPlacement('Stage Portal Link', (pos) => ({
      id: `added-portal-${Date.now().toString(36).slice(-4)}-${Math.random().toString(36).slice(2, 5)}`,
      parentId: host.defaultParentRoomId(),
      name: `Portal to ${other.name}`,
      kind: 'exit',
      t: pos,
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        { kind: 'exit', tag: 'portal' },
        {
          kind: 'portalLink',
          targetStageId: other.id,
          targetSpawnTag: 'entry',
          portalKind: 'dungeon_door',
          bidirectional: true,
        },
      ],
    }));
  };
  body.appendChild(portalCard);

  const soundCard = document.createElement('button');
  soundCard.className = 'lib-item';
  soundCard.dataset.scenarioPreset = 'ambient-sound';
  soundCard.append(
    el('span', 'lib-item-cat', 'SOUND'),
    el('span', 'lib-item-name', 'Ambient Sound'),
    el('span', 'lib-item-desc', 'Places a looping DAGGER.SND spatial audio emitter.'),
  );
  soundCard.onclick = () => {
    host.startPlacement('Ambient Sound', (pos) => ({
      id: `added-sound-${Date.now().toString(36).slice(-4)}-${Math.random().toString(36).slice(2, 5)}`,
      parentId: host.defaultParentRoomId(),
      name: 'Ambient Sound',
      kind: 'sound',
      t: [pos[0], Number((pos[1] + 1.2).toFixed(2)), pos[2]],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{
        kind: 'ambientSound',
        soundIndex: 3,
        soundName: 'Dungeon Wind Low',
        radius: 14,
        volume: 0.75,
        loop: true,
      }],
    }));
  };
  body.appendChild(soundCard);

  const npcCard = document.createElement('button');
  npcCard.className = 'lib-item';
  npcCard.dataset.scenarioPreset = 'npc-flat';
  npcCard.append(
    el('span', 'lib-item-cat', 'NPC'),
    el('span', 'lib-item-name', 'Quest / Town NPC'),
    el('span', 'lib-item-desc', 'Places an ARENA2 NPC billboard with dialogue lines.'),
  );
  npcCard.onclick = () => {
    host.startPlacement('Quest / Town NPC', (pos) => ({
      id: `added-npc-${Date.now().toString(36).slice(-4)}-${Math.random().toString(36).slice(2, 5)}`,
      parentId: host.defaultParentRoomId(),
      name: 'Wayfarer Watchman',
      kind: 'flat',
      t: pos,
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{
        kind: 'flat',
        textureArchive: 184,
        textureRecord: 0,
        npcProfile: {
          name: 'Wayfarer Watchman',
          lines: ['The crypt below stirs once more.'],
          heightM: 1.75,
        },
      }],
    }));
  };
  body.appendChild(npcCard);
}

export function renderLibraryPanel(host: StudioPanelHost, libraryEl: HTMLElement): void {
  libraryEl.hidden = !host.libraryOpen;
  if (!host.libraryOpen) return;

  const restoreScroll = keepDrawerScroll(libraryEl, host.libraryTab);
  libraryEl.replaceChildren();
  const head = document.createElement('div');
  head.className = 'drawer-head';
  const headLeft = el('div', 'drawer-head-left');
  headLeft.appendChild(el('span', 'drawer-head-title', 'Library'));
  const close = createIconButton('x', {
    title: 'Close Library',
    className: 'icon-btn sm',
    iconSize: 14,
  });
  close.onclick = () => {
    host.libraryOpen = false;
    host.syncUi();
  };
  head.append(headLeft, close);

  const tabs = document.createElement('div');
  tabs.className = 'lib-tabs';
  (
    [
      { id: 'dungeons', label: 'Dungeons' },
      { id: 'blocks', label: 'RDB' },
      { id: 'rmb', label: 'RMB' },
      { id: 'assets', label: 'Assets' },
      { id: 'scenario', label: 'Scenario' },
      { id: 'kits', label: 'Kits' },
      { id: 'parts', label: 'Parts' },
    ] as const
  ).forEach((t) => {
    const tb = document.createElement('button');
    tb.type = 'button';
    tb.textContent = t.label;
    if (host.libraryTab === t.id) tb.className = 'active';
    tb.dataset.libTab = t.id;
    tb.onclick = () => {
      host.libraryTab = t.id;
      renderLibraryPanel(host, libraryEl);
    };
    tabs.appendChild(tb);
  });
  bindTablistArrows(tabs);

  const body = document.createElement('div');
  body.className = 'drawer-body';

  const newBlankBtn = createIconButton('file-plus', {
    id: 'new-blank-dungeon-lib-btn',
    label: 'New Blank Dungeon',
    className: 'solid teal-on',
    iconSize: 14,
  });
  newBlankBtn.onclick = () => host.createNewBlankDungeon();

  const resetBtn = createIconButton('archway', {
    label: 'Load Two-Room Crypt (Prototype)',
    className: 'solid',
    iconSize: 14,
  });
  resetBtn.onclick = () => host.loadTwoRoomCrypt();
  body.append(newBlankBtn, resetBtn);

  if (host.libraryTab === 'dungeons') {
    const seedLabel = el('div', 'insp-label', 'Offline Seed Generator (Template)');
    const seedInput = document.createElement('textarea');
    seedInput.id = 'agent-prompt-input';
    seedInput.className = 'agent-prompt-input';
    seedInput.rows = 2;
    seedInput.placeholder = 'Describe rooms, patrols, boss HP, or Dungeon Only...';
    seedInput.value = host.promptDraft;
    seedInput.oninput = () => {
      host.promptDraft = seedInput.value;
    };
    const seedBtn = document.createElement('button');
    seedBtn.type = 'button';
    seedBtn.id = 'agent-build-prompt-btn';
    seedBtn.className = 'primary';
    seedBtn.textContent = 'Generate Seed';
    seedBtn.onclick = () => {
      const promptText = seedInput.value;
      host.promptDraft = promptText;
      seedBtn.disabled = true;
      void import('../promptBuilder.ts')
        .then(({ buildDungeonFromPrompt }) => {
          host.session.leaveMode('walk');
          const bsa = host.assets.getBlocksBsa() ?? undefined;
          if (bsa) host.session.setAssetMode('arena2');
          const res = buildDungeonFromPrompt(host.store, promptText, {
            blocksBsa: bsa,
            getArch3dMesh: (id) => host.assets.getArch3dMesh(id),
          });
          host.session.selectOnly(host.store.activeDoc.focusNodeId ?? null);
          host.renderer.invalidateScene();
          host.renderer.frameDocument(host.store.activeDoc);
          host.markPromptBuilt(res.summary);
          host.runInlineAudit();
          host.showToast(res.summary);
        })
        .finally(() => {
          seedBtn.disabled = false;
        });
    };
    body.append(seedLabel, seedInput, seedBtn);
  }
  if (host.libraryTab === 'dungeons') {
    if (!host.assets.connected) {
      body.appendChild(el('div', 'lens-diff', 'Connect ARENA2 to browse MAPS.BSA classic dungeons.'));
    } else {
      const wrCard = document.createElement('button');
      wrCard.id = 'load-woodcroft-reliquary-btn';
      wrCard.className = 'lib-item';
      wrCard.append(
        el('span', 'lib-item-cat', 'Populated Multi-Part ARENA2 · 3 Wings + 7 Caps'),
        el('span', 'lib-item-name', 'Woodcroft Reliquary (Monsters, Treasure, Props)'),
      );
      wrCard.onclick = () => host.loadWoodcroftReliquary();
      body.appendChild(wrCard);

      const dSearch = document.createElement('input');
      dSearch.id = 'classic-dungeon-filter';
      dSearch.className = 'lib-search';
      dSearch.placeholder = "Filter MAPS.BSA (e.g. Privateer's Hold)...";
      dSearch.value = host.dungeonSearch;
      const listBox = document.createElement('div');
      listBox.style.display = 'flex';
      listBox.style.flexDirection = 'column';
      listBox.style.gap = '6px';
      const fillDungeons = () => {
        listBox.replaceChildren();
        const q = host.dungeonSearch.trim().toLowerCase();
        const matches = host.assets
          .listClassicDungeons()
          .filter((d) => !q || d.name.toLowerCase().includes(q) || d.regionName.toLowerCase().includes(q))
          .slice(0, 14);
        for (const d of matches) {
          const b = document.createElement('button');
          b.className = 'lib-item';
          b.dataset.dungeonName = d.name;
          b.append(
            el('span', 'lib-item-cat', `${d.regionName} · ${d.blockCount} blocks`),
            el('span', 'lib-item-name', d.name),
          );
          b.onclick = () => host.loadClassicDungeon(d.regionIndex, d.locationId);
          listBox.appendChild(b);
        }
      };
      dSearch.oninput = () => {
        host.dungeonSearch = dSearch.value;
        fillDungeons();
      };
      fillDungeons();
      body.append(dSearch, listBox);
    }
  } else if (host.libraryTab === 'blocks') {
    body.appendChild(renderWorldDataImportButtons(host, 'RDB'));
    if (!host.assets.connected) {
      body.appendChild(el('div', 'lens-diff', 'Connect ARENA2 to browse BLOCKS.BSA .RDB blocks.'));
    } else {
      const search = document.createElement('input');
      search.id = 'classic-block-filter';
      search.className = 'lib-search';
      search.placeholder = 'Filter BLOCKS.BSA .RDB (e.g. N0000001)...';
      search.value = host.blockSearch;
      const listBox = document.createElement('div');
      listBox.style.display = 'flex';
      listBox.style.flexDirection = 'column';
      listBox.style.gap = '6px';
      const fillMatches = () => {
        listBox.replaceChildren();
        const matches = host.assets
          .listClassicRdbBlockNames()
          .filter((n) => !host.blockSearch.trim() || n.toUpperCase().includes(host.blockSearch.trim().toUpperCase()))
          .slice(0, 14);
        for (const blockName of matches) {
          const b = document.createElement('button');
          b.className = 'lib-item';
          b.dataset.rdbBlock = blockName;
          b.append(
            el('span', 'lib-item-cat', 'BLOCKS.BSA · Classic RDB'),
            el('span', 'lib-item-name', blockName),
          );
          b.onclick = () => host.loadClassicBlock(blockName);
          listBox.appendChild(b);
        }
      };
      search.oninput = () => {
        host.blockSearch = search.value;
        fillMatches();
      };
      fillMatches();
      body.append(search, listBox);
    }
  } else if (host.libraryTab === 'rmb') {
    body.appendChild(renderWorldDataImportButtons(host, 'RMB'));
    if (!host.assets.connected) {
      body.appendChild(el('div', 'lens-diff', 'Connect ARENA2 to browse all 920 classic exterior .RMB blocks.'));
    } else {
      const search = document.createElement('input');
      search.id = 'classic-rmb-filter';
      search.className = 'lib-search';
      search.placeholder = 'Filter BLOCKS.BSA .RMB (e.g. PALAAA01, GRVEAL00)...';
      search.value = host.rmbSearch;
      const listBox = document.createElement('div');
      listBox.style.display = 'flex';
      listBox.style.flexDirection = 'column';
      listBox.style.gap = '6px';
      const fillRmb = () => {
        listBox.replaceChildren();
        const q = host.rmbSearch.trim().toUpperCase();
        const matches = host.assets
          .listClassicRmbBlockNames()
          .filter((n) => !q || n.toUpperCase().includes(q))
          .slice(0, 18);
        for (const blockName of matches) {
          const b = document.createElement('button');
          b.className = 'lib-item';
          b.dataset.rmbBlock = blockName;
          b.append(
            el('span', 'lib-item-cat', 'BLOCKS.BSA · Classic RMB Exterior'),
            el('span', 'lib-item-name', blockName),
          );
          b.onclick = () => host.loadClassicRmbBlock(blockName);
          listBox.appendChild(b);
        }
      };
      search.oninput = () => {
        host.rmbSearch = search.value;
        fillRmb();
      };
      fillRmb();
      body.append(search, listBox);
    }
  } else if (host.libraryTab === 'assets') {
    renderLibraryAssets(host, body);
  } else if (host.libraryTab === 'scenario') {
    renderLibraryScenario(host, body);
  } else if (host.libraryTab === 'kits') {
    renderLibraryKits(host, body);
  } else {
    const importInput = document.createElement('input');
    importInput.id = 'import-poim-input';
    importInput.type = 'file';
    importInput.accept = '.obj,.glb';
    importInput.hidden = true;
    importInput.onchange = async () => {
      const file = importInput.files?.[0];
      if (!file) return;
      try {
        const buf = await file.arrayBuffer();
        await host.importCustomMeshFile(file.name, new Uint8Array(buf));
      } catch (err) {
        host.showToast(`Mesh import failed: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        importInput.value = '';
      }
    };
    const importBtn = createIconButton('plus', {
      id: 'import-poim-btn',
      label: 'Import .OBJ / .GLB',
      className: 'solid teal-on',
      iconSize: 13,
    });
    importBtn.onclick = () => importInput.click();
    body.append(importInput, importBtn);

    const partMode = host.session.assetMode;
    for (const preset of createProceduralAssetKit()) {
      const card = document.createElement('button');
      card.className = 'lib-item lib-item-with-thumb';
      card.dataset.kitPreset = preset.id;
      const img = document.createElement('img');
      img.className = 'lib-thumb-img';
      img.alt = preset.label;
      void host.assets.getTextureThumbnailUrl(preset.textureArchive, preset.textureRecord, partMode, false).then((url) => {
        if (img.isConnected) img.src = url;
      });
      const textCol = el('div', 'lib-item-text');
      textCol.append(
        el('span', 'lib-item-cat', preset.category),
        el('span', 'lib-item-name', preset.label),
        el('span', 'lib-item-desc', preset.summary),
      );
      card.append(img, textCol);
      card.onclick = () => {
        host.startPlacement(preset.label, (pos) => {
          const rootId = `added-${preset.id}-${Date.now().toString(36).slice(-4)}-${Math.random().toString(36).slice(2, 5)}`;
          return preset.parts.map((part, i) => ({
            ...part,
            id: i === 0 ? rootId : `${rootId}-${i}`,
            parentId: i > 0 ? rootId : part.kind === 'room' ? null : host.defaultParentRoomId(),
            name: i === 0 ? preset.label : part.name,
            t: part.t.map((v, axis) => Number((v + pos[axis]!).toFixed(2))) as [number, number, number],
            r: [0, 0, 0],
            s: [1, 1, 1],
          }));
        });
      };
      body.appendChild(card);
    }
  }

  libraryEl.append(head, tabs, body);
  restoreScroll(body);
}
