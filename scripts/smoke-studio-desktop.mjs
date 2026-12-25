import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createTwoRoomCryptFixture } from '@astrolabe/core';
import { AstrolabeAgentEngine } from '../packages/mcp/src/agentEngine.ts';
import { AstrolabeLiveBridge } from '../packages/mcp/src/liveBridge.ts';

const require = createRequire(import.meta.url);
const { _electron } = require('playwright');

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envLocalPath = path.join(REPO, '.env.local');
if (existsSync(envLocalPath)) {
  for (const rawLine of readFileSync(envLocalPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();
    if (key.startsWith('ASTROLABE_') && !process.env[key]) process.env[key] = val;
  }
}

const SHOTS_DIR = process.env.ASTROLABE_SHOTS_DIR
  ? path.resolve(process.env.ASTROLABE_SHOTS_DIR)
  : path.join(REPO, 'tmp', 'smoke-shots');
const ARENA2_DIR = process.env.ASTROLABE_ARENA2 ? path.resolve(process.env.ASTROLABE_ARENA2) : '';
if (!ARENA2_DIR || !existsSync(path.join(ARENA2_DIR, 'BLOCKS.BSA'))) {
  throw new Error('ASTROLABE_ARENA2 is required for smoke:studio (copy .env.example to .env.local and set ASTROLABE_ARENA2).');
}
mkdirSync(SHOTS_DIR, { recursive: true });

const electronExe = path.join(REPO, 'node_modules', 'electron', 'dist', 'electron.exe');
if (!existsSync(electronExe)) {
  throw new Error(`Electron executable not found at ${electronExe}`);
}

/** Accepts the discard question when a replacement found unsaved work. */
async function answerDiscard(page) {
  const discard = page.locator('#ask-dialog-discard');
  if (await discard.isVisible()) await discard.click();
}

async function loadSample(page) {
  await page.evaluate(() => window.__astrolabeV2.loadTwoRoomCrypt());
  await answerDiscard(page);
}

/** The close guard asks with a native dialog that Playwright cannot click, so answer it from the main process. */
async function closeApp(app) {
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
  });
  await app.close();
}

const bridge = await AstrolabeLiveBridge.start(0);
const agent = new AstrolabeAgentEngine({ initialDoc: createTwoRoomCryptFixture(), liveBridge: bridge });
const userData = mkdtempSync(path.join(os.tmpdir(), 'astrolabe-v2-desktop-p2-'));

const app = await _electron.launch({
  executablePath: electronExe,
  args: ['--no-sandbox', '--enable-webgl', '--ignore-gpu-blocklist', path.join(REPO, 'packages', 'desktop')],
  env: {
    ...process.env,
    ASTROLABE_ENTRY: 'proto.html',
    ASTROLABE_ARENA2: ARENA2_DIR,
    ASTROLABE_USER_DATA: userData,
    ASTROLABE_DEV_URL: '',
  },
});

try {
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) win.setContentSize(1280, 720);
  });

  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
  });

  await page.waitForFunction(() => Boolean(window.__astrolabeV2), null, { timeout: 20000 });
  await page.evaluate(() => window.__astrolabeV2.arena2AutoPromise);
  await page.waitForTimeout(450);

  const boot = await page.evaluate(() => {
    const v2 = window.__astrolabeV2;
    const W = window.innerWidth;
    const H = window.innerHeight;
    const total = W * H;
    const topbar = document.getElementById('topbar')?.getBoundingClientRect();
    const dock = document.getElementById('bottom-dock')?.getBoundingClientRect();
    const strip = document.getElementById('readability-strip')?.getBoundingClientRect();
    const lens = document.getElementById('lens-card');
    const lensRect = lens && !lens.hidden ? lens.getBoundingClientRect() : null;
    const chromeArea =
      (topbar ? topbar.width * topbar.height : 0) +
      (dock ? dock.width * dock.height : 0) +
      (strip ? strip.width * strip.height : 0) +
      (lensRect ? lensRect.width * lensRect.height : 0);

    let minFontPx = 99;
    for (const el of document.querySelectorAll('button, input, select, span, div')) {
      if (el.offsetParent === null || !el.textContent?.trim()) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (!Number.isNaN(fs) && fs > 0 && fs < minFontPx) minFontPx = fs;
    }
    const docEl = document.documentElement;
    return {
      isWebGL2: v2.isWebGL2,
      glRenderer: v2.glRenderer,
      arena2Connected: v2.assets.connected,
      dungeonCount: v2.assets.listClassicDungeons().length,
      rdbCount: v2.assets.listClassicRdbBlockNames().length,
      unobstructedPct: Number((((total - chromeArea) / total) * 100).toFixed(1)),
      minFontPx,
      overflowX: docEl.scrollWidth - docEl.clientWidth,
      overflowY: docEl.scrollHeight - docEl.clientHeight,
    };
  });

  // 0. Confirm blank dungeon on boot, then load Two-Room Crypt and check Walk Mode (starting at Player Start)
  const bootNodeCount = await page.evaluate(() => Object.keys(window.__astrolabeV2.store.activeDoc.nodes).length);
  if (bootNodeCount !== 0) {
    throw new Error(`Expected blank boot, got ${bootNodeCount} nodes`);
  }
  await loadSample(page);
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(SHOTS_DIR, 'desktop-p0-boot-crypt.png') });
  await page.click('button[data-tool="walk"]');
  await page.waitForTimeout(350);
  const walkCheck = await page.evaluate(() => ({
    walkMode: Boolean(window.__astrolabeV2?.walkMode ?? document.getElementById('walk-exit-btn')),
    hasPromptEl: Boolean(document.getElementById('walk-prompt')),
    hasCrosshair: Boolean(document.getElementById('walk-crosshair') && !document.getElementById('walk-crosshair').hidden),
  }));
  await page.screenshot({ path: path.join(SHOTS_DIR, 'desktop-p0-walk-crypt.png') });
  await page.click('#walk-exit-btn');
  await page.waitForTimeout(250);
  console.log('P0_WALK_CHECK', JSON.stringify(walkCheck));

  // 1. Load real multi-block Privateer's Hold via MAPS.BSA Dungeons tab in Library
  await page.click('#dock-library-btn');
  await page.click('button[data-lib-tab="dungeons"]');
  await page.fill('#classic-dungeon-filter', "Privateer's Hold");
  await page.waitForTimeout(200);
  await page.locator('button[data-dungeon-name]').first().click();
  await page.waitForTimeout(700);

  const phStats = await page.evaluate(() => ({
    title: document.querySelector('.tb-doc-pill')?.textContent ?? '',
    nodeCount: Object.keys(window.__astrolabeV2.store.activeDoc.nodes).length,
    meshCount: window.__astrolabeV2.meshCount,
    drawCalls: window.__astrolabeV2.drawCalls,
  }));
  await page.screenshot({ path: path.join(SHOTS_DIR, 'desktop-p2-privateers-hold.png') });

  const beforeSlice = await page.evaluate(() => document.getElementById('viewport-canvas').toDataURL('image/png').slice(0, 220));
  await page.click('#dock-viewport-btn');
  await page.click('#toggle-slice-btn');
  await page.evaluate(() => {
    const firstRoot = window.__astrolabeV2.store.activeDoc.rootOrder[0];
    if (firstRoot) window.__astrolabeV2.selectNodes([firstRoot]);
  });
  await page.waitForTimeout(100);
  await page.click('#toggle-solo-btn');
  await page.evaluate(() => {
    const r = document.getElementById('slice-range');
    r.value = String(Number(r.min) + (Number(r.max) - Number(r.min)) * 0.42);
    r.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForTimeout(350);
  const afterSlice = await page.evaluate(() => document.getElementById('viewport-canvas').toDataURL('image/png').slice(0, 220));
  await page.screenshot({ path: path.join(SHOTS_DIR, 'desktop-p2-privateers-slice.png') });

  // Reset Slice/Solo & return to Two-Room Crypt for Ray-Pick + ClassicPin + Socket Snap + Live MCP tests
  await page.click('#toggle-slice-btn');
  await page.click('#toggle-solo-btn');
  await page.click('#dock-viewport-btn');
  await loadSample(page);
  await page.waitForTimeout(300);

  // 2. Test Möller-Trumbore ray-triangle picking around viewport center
  const pickHit = await page.evaluate(() => {
    const v2 = window.__astrolabeV2;
    for (let y = 260; y <= 460; y += 20) {
      for (let x = 440; x <= 840; x += 20) {
        const hit = v2.pickAtScreen(x, y);
        if (hit) return hit;
      }
    }
    return null;
  });

  // Select pinned classic light and test ClassicPin Hide -> Revert, then snap a chamber to room-b-shrine
  if (!(await page.locator('#inspector-drawer').isVisible())) {
    await page.click('#dock-inspector-btn');
  }
  await page.locator('#inspector-drawer .insp-tabs button', { hasText: 'Hierarchy' }).click();
  await page.locator('#inspector-drawer .tree-row', { hasText: 'Pinned Entry Lantern' }).click();
  await page.waitForTimeout(150);
  await page.click('#pin-hide-btn');
  const afterHideVisible = await page.evaluate(() => window.__astrolabeV2.store.activeDoc.nodes['room-a-pin-lantern'].visible);
  await page.click('#pin-revert-btn');
  const afterRevertVisible = await page.evaluate(() => window.__astrolabeV2.store.activeDoc.nodes['room-a-pin-lantern'].visible);

  await page.locator('#inspector-drawer .insp-tabs button', { hasText: 'Hierarchy' }).click();
  await page.locator('#inspector-drawer .tree-row', { hasText: 'Room B: Custom Stone Shrine' }).click();
  await page.waitForTimeout(150);
  await page.click('#snap-chamber-btn');
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(SHOTS_DIR, 'desktop-p2-classic-pin.png') });

  // 3. Connect live WebSocket bridge, execute autonomous MCP agent turn, verify live update & Ctrl+Z undo
  // Drop the pin and snap edits first, so the session matches the agent's untouched copy.
  await loadSample(page);
  await page.evaluate((url) => window.__astrolabeV2.connectLiveBridge(url), bridge.url);
  await page.waitForFunction(() => document.getElementById('agent-panel-btn')?.dataset.live === 'true', null, { timeout: 5000 });

  const beforeAgentHasRoom = await page.evaluate(() =>
    Object.values(window.__astrolabeV2.store.activeDoc.nodes).some((n) => n.name === 'Autonomous MCP Sanctum'),
  );
  await agent.callTool('place_room_at_socket', {
    anchorNodeId: 'room-b-shrine',
    edge: 'E',
    name: 'Autonomous MCP Sanctum',
  });
  await page.waitForFunction(
    () => Object.values(window.__astrolabeV2.store.activeDoc.nodes).some((n) => n.name === 'Autonomous MCP Sanctum'),
    null,
    { timeout: 5000 },
  );
  await page.waitForTimeout(300);
  const afterAgentNodes = await page.evaluate(() => Object.keys(window.__astrolabeV2.store.activeDoc.nodes).length);
  await page.screenshot({ path: path.join(SHOTS_DIR, 'desktop-p2-live-agent.png') });

  await page.keyboard.press('Control+z');
  await page.waitForTimeout(200);
  const afterUndoHasRoom = await page.evaluate(() =>
    Object.values(window.__astrolabeV2.store.activeDoc.nodes).some((n) => n.name === 'Autonomous MCP Sanctum'),
  );

  // 3B. Phase 3 checks: Billboards & Action Chains, Linksets & Duplicate & Rotate Rings, 1-click Agent Panel
  await page.evaluate(() => {
    window.__astrolabeV2.disconnectLiveBridge();
  });
  await loadSample(page);
  await page.waitForTimeout(450);

  // Inspect Two-Room Crypt billboards + amber 3D Action Chain arrow
  const actionCount = await page.evaluate(() =>
    Object.values(window.__astrolabeV2.store.activeDoc.nodes).reduce(
      (n, node) => n + node.components.filter((c) => c.kind === 'actionLink').length,
      0,
    ),
  );
  await page.screenshot({ path: path.join(SHOTS_DIR, 'desktop-p3-billboards-actions.png') });

  // Multi-select + Linkset (#link-nodes-btn) + Duplicate (#duplicate-node-btn) + Rotate ring gizmo
  await page.evaluate(() => window.__astrolabeV2.selectNodes(['room-a-lever', 'hall-archway']));
  await page.waitForTimeout(150);
  await page.click('#link-nodes-btn');
  await page.waitForTimeout(150);
  const linkGroupIds = await page.evaluate(() => ({
    lever: window.__astrolabeV2.store.activeDoc.nodes['room-a-lever']?.linkGroupId ?? null,
    arch: window.__astrolabeV2.store.activeDoc.nodes['hall-archway']?.linkGroupId ?? null,
  }));

  await page.evaluate(() => window.__astrolabeV2.selectNodes(['room-a-lever']));
  await page.waitForTimeout(100);
  const nodesBeforeDup = await page.evaluate(() => Object.keys(window.__astrolabeV2.store.activeDoc.nodes).length);
  await page.click('#duplicate-node-btn');
  await page.waitForTimeout(150);
  const nodesAfterDup = await page.evaluate(() => Object.keys(window.__astrolabeV2.store.activeDoc.nodes).length);

  await page.click('button[data-tool="rotate"]');
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(SHOTS_DIR, 'desktop-p3-linkset-rotate.png') });
  await page.click('button[data-tool="select"]');

  // Open 1-click Agent Live panel, connect via UI, wire action + place room via MCP, run Audit, screenshot, and Undo
  await page.click('#agent-panel-btn');
  await page.waitForSelector('#agent-panel', { state: 'visible', timeout: 5000 });
  await page.fill('#agent-url-input', bridge.url);
  await page.click('#agent-connect-btn');
  await page.waitForFunction(() => document.getElementById('agent-panel-btn')?.dataset.live === 'true', null, { timeout: 5000 });
  // The client's edits are newer than the agent's copy, so it sends them; wait for them to land.
  const deadline = Date.now() + 5000;
  while (Object.keys(agent.projectStore.activeDoc.nodes).length !== nodesAfterDup && Date.now() < deadline) {
    await new Promise((resolve) => setImmediate(resolve));
  }

  await agent.callTool('place_room_at_socket', {
    anchorNodeId: 'room-b-shrine',
    edge: 'E',
    name: 'Phase 3 Agent Sanctum',
  });
  await page.waitForFunction(
    () => Object.values(window.__astrolabeV2.store.activeDoc.nodes).some((n) => n.name === 'Phase 3 Agent Sanctum'),
    null,
    { timeout: 5000 },
  );
  await agent.callTool('wire_action_chain', {
    sourceNodeId: 'room-b-reliquary',
    targetNodeId: 'room-b-shrine-trigger',
    actionFlag: 0x08,
    duration: 24,
    label: 'Rotate Reliquary -> Shrine',
  });
  await page.waitForTimeout(250);
  await page.click('#agent-audit-btn');
  await page.waitForSelector('#agent-audit-result', { state: 'visible', timeout: 5000 });
  const auditText = await page.textContent('#agent-audit-result');
  const logCountBeforeUndo = await page.locator('#agent-activity-log .agent-log-item').count();
  await page.screenshot({ path: path.join(SHOTS_DIR, 'desktop-p3-agent-panel.png') });

  await page.click('#agent-undo-btn');
  await page.waitForTimeout(200);
  const logCountAfterUndo = await page.locator('#agent-activity-log .agent-log-item').count();
  await page.click('#agent-panel-btn');

  // 3C. Phase 4 checks: Classic Asset Palette, Group Linkset vs Edit Linked, Per-Face Paint, Scenario + ARENA2 live preservation
  await loadSample(page);
  await page.evaluate(() => {
    window.__astrolabeV2.session.setAssetMode('arena2');
    window.__astrolabeV2.renderer.invalidateScene();
  });
  await page.waitForTimeout(350);

  // 4.1 Classic Asset Palette (Assets tab)
  await page.click('#dock-library-btn');
  await page.click('button[data-lib-tab="assets"]');
  await page.waitForFunction(
    () => [...document.querySelectorAll('.asset-thumb-img')].some((img) => img.src.startsWith('data:image/png')),
    null,
    { timeout: 5000 },
  );
  await page.screenshot({ path: path.join(SHOTS_DIR, 'desktop-p4-asset-palette.png') });
  const assetThumbCount = await page.locator('.asset-thumb-img').count();
  await page.locator('button[data-arch3d-prop]').first().click();
  await page.waitForTimeout(100);
  await page.mouse.click(640, 360);
  await page.waitForTimeout(250);
  const placedArchProp = await page.evaluate(() =>
    Object.values(window.__astrolabeV2.store.activeDoc.nodes).some((n) => n.id.startsWith('added-arch-')),
  );

  // 4.2 True Linkset Group Move (Whole Object) vs single-child Move (Edit Linked)
  await page.evaluate(() => window.__astrolabeV2.selectNodes(['room-a-lever', 'hall-archway']));
  await page.waitForTimeout(100);
  await page.click('#link-nodes-btn');
  await page.evaluate(() => window.__astrolabeV2.selectNodes(['room-a-lever']));
  await page.waitForTimeout(100);
  const beforeGroupMove = await page.evaluate(() => ({
    leverX: window.__astrolabeV2.store.activeDoc.nodes['room-a-lever'].t[0],
    archX: window.__astrolabeV2.store.activeDoc.nodes['hall-archway'].t[0],
  }));
  await page.evaluate(() => window.__astrolabeV2.renderer.cb.onDragDelta('room-a-lever', 'x', 1.25));
  await page.waitForTimeout(100);
  const afterGroupMove = await page.evaluate(() => ({
    leverX: window.__astrolabeV2.store.activeDoc.nodes['room-a-lever'].t[0],
    archX: window.__astrolabeV2.store.activeDoc.nodes['hall-archway'].t[0],
  }));
  await page.locator('#breadcrumb-bar button', { hasText: 'Edit Linked' }).click();
  await page.waitForTimeout(100);
  await page.evaluate(() => window.__astrolabeV2.renderer.cb.onDragDelta('room-a-lever', 'x', 0.75));
  await page.waitForTimeout(100);
  const afterEditLinkedMove = await page.evaluate(() => ({
    leverX: window.__astrolabeV2.store.activeDoc.nodes['room-a-lever'].t[0],
    archX: window.__astrolabeV2.store.activeDoc.nodes['hall-archway'].t[0],
  }));

  // 4.3 Per-face texture paint on room-b-pedestal in Select Face mode
  await page.evaluate(() => window.__astrolabeV2.selectNodes(['room-b-pedestal']));
  await page.locator('#breadcrumb-bar button', { hasText: 'Select Face' }).click();
  await page.waitForSelector('#face-paint-section', { state: 'visible', timeout: 5000 });
  await page.locator('button[data-face-tex="153:2"]').click();
  await page.waitForTimeout(300);
  const paintedTex = await page.evaluate(() => {
    const ped = window.__astrolabeV2.store.activeDoc.nodes['room-b-pedestal'];
    const prim = ped.components.find((c) => c.kind === 'prim');
    return prim?.faceTextures?.[window.__astrolabeV2.renderer.selectedFaceIndex] ?? null;
  });
  await page.screenshot({ path: path.join(SHOTS_DIR, 'desktop-p4-face-paint.png') });
  await page.locator('#breadcrumb-bar button', { hasText: 'Whole Object' }).click();

  // 4.4 Scenario tab + live MCP encounter/loot/face turns preserving ARENA2 mode
  await page.click('#dock-library-btn');
  await page.click('button[data-lib-tab="scenario"]');
  await page.waitForTimeout(150);
  await page.locator('button[data-scenario-preset="enc-imp"]').click();
  await page.waitForTimeout(100);
  await page.mouse.click(640, 360);
  await page.waitForTimeout(200);

  await agent.callTool('add_loot', {
    parentId: 'room-b-shrine',
    containerName: 'Ruby Offering Coffer',
    lootTable: 'gold',
    lockLevel: 2,
    grantsKeyId: 'ruby-key',
  });
  await agent.callTool('paint_prim_face', {
    nodeId: 'room-b-pedestal',
    faceIndex: 1,
    textureArchive: 153,
    textureRecord: 2,
  });
  await page.waitForFunction(
    () => Object.values(window.__astrolabeV2.store.activeDoc.nodes).some((n) => n.name === 'Ruby Offering Coffer'),
    null,
    { timeout: 5000 },
  );
  const assetModeAfterAgent = await page.evaluate(() => window.__astrolabeV2.session.assetMode);
  await page.click('#agent-panel-btn');
  await page.waitForSelector('#agent-panel', { state: 'visible', timeout: 5000 });
  await page.click('#agent-audit-btn');
  await page.waitForSelector('#agent-audit-result', { state: 'visible', timeout: 5000 });
  const p4AuditText = await page.textContent('#agent-audit-result');
  await page.screenshot({ path: path.join(SHOTS_DIR, 'desktop-p4-scenario-agent.png') });
  await page.click('#agent-panel-btn');

  // 4. 50-step Chaos Pass
  await page.click('#dock-viewport-btn');
  let seed = 99;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const ops = [
    () => page.click('button[data-target="dfu"]'),
    () => page.click('button[data-target="dfo"]'),
    () => page.click('#toggle-cutaway-btn'),
    () => page.evaluate(() => {
      const btn = document.getElementById('toggle-solo-btn');
      if (btn && !btn.disabled) btn.click();
    }),
    () => page.click('#dock-snap-cycle'),
    () => page.click('#dock-library-btn'),
    () => page.click('#dock-inspector-btn'),
  ];
  for (let i = 0; i < 50; i++) {
    await ops[Math.floor(rnd() * ops.length)]();
  }
  await page.waitForTimeout(150);

  const reqLog = await app.evaluate(() => globalThis.__astrolabeRequestLog);
  const storeOk = await page.evaluate(() => {
    const doc = window.__astrolabeV2.store.activeDoc;
    return doc.rootOrder.every((id) => Boolean(doc.nodes[id]));
  });

  console.log(
    JSON.stringify(
      {
        errors,
        blockedRequests: reqLog?.blocked ?? [],
        boot,
        phStats,
        slicePixelChanged: beforeSlice !== afterSlice,
        pickHit,
        classicPinCycle: { afterHideVisible, afterRevertVisible },
        liveAgentSync: { beforeAgentHasRoom, afterAgentNodes, afterUndoHasRoom },
        phase3: {
          actionCount,
          linkGroupIds,
          nodesBeforeDup,
          nodesAfterDup,
          auditText,
          logCountBeforeUndo,
          logCountAfterUndo,
        },
        phase4: {
          assetThumbCount,
          placedArchProp,
          groupMovedBoth:
            Number((afterGroupMove.leverX - beforeGroupMove.leverX).toFixed(2)) === 1.25 &&
            Number((afterGroupMove.archX - beforeGroupMove.archX).toFixed(2)) === 1.25,
          editLinkedIsolated:
            Number((afterEditLinkedMove.leverX - afterGroupMove.leverX).toFixed(2)) === 0.75 &&
            afterEditLinkedMove.archX === afterGroupMove.archX,
          paintedTex,
          assetModeAfterAgent,
          p4AuditText,
        },
        chaosStoreOk: storeOk,
      },
      null,
      2,
    ),
  );

  if (
    errors.length > 0 ||
    !boot.isWebGL2 ||
    !boot.arena2Connected ||
    !pickHit ||
    afterHideVisible !== false ||
    afterRevertVisible !== true ||
    beforeAgentHasRoom !== false ||
    afterUndoHasRoom !== false ||
    actionCount < 1 ||
    !linkGroupIds.lever ||
    linkGroupIds.lever !== linkGroupIds.arch ||
    nodesAfterDup !== nodesBeforeDup + 1 ||
    !auditText?.includes('Playability passed') ||
    logCountBeforeUndo < 2 ||
    logCountAfterUndo !== logCountBeforeUndo - 1 ||
    assetThumbCount < 8 ||
    !placedArchProp ||
    Number((afterGroupMove.leverX - beforeGroupMove.leverX).toFixed(2)) !== 1.25 ||
    Number((afterGroupMove.archX - beforeGroupMove.archX).toFixed(2)) !== 1.25 ||
    Number((afterEditLinkedMove.leverX - afterGroupMove.leverX).toFixed(2)) !== 0.75 ||
    afterEditLinkedMove.archX !== afterGroupMove.archX ||
    !Array.isArray(paintedTex) ||
    paintedTex[0] !== 153 ||
    paintedTex[1] !== 2 ||
    assetModeAfterAgent !== 'arena2' ||
    !p4AuditText?.includes('Playability passed') ||
    !storeOk
  ) {
    process.exitCode = 1;
  }
} finally {
  await closeApp(app);
  await bridge.close();
  rmSync(userData, { recursive: true, force: true });
}
