import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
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

const ARENA2_DIR = process.env.ASTROLABE_ARENA2 ? path.resolve(process.env.ASTROLABE_ARENA2) : '';
if (!ARENA2_DIR || !existsSync(path.join(ARENA2_DIR, 'BLOCKS.BSA'))) {
  throw new Error('ASTROLABE_ARENA2 is required for smoke:gauntlet (copy .env.example to .env.local and set ASTROLABE_ARENA2).');
}

const PACKAGED_EXE = path.join(REPO, 'dist-installers', 'win-unpacked', 'Astrolabe.exe');
if (!existsSync(PACKAGED_EXE)) {
  throw new Error(`Packaged app not found at ${PACKAGED_EXE}. Run npm run dist:win first.`);
}

const ASHVEIL_PATH = path.join(REPO, 'exports', 'ashveil-barrows-guide', 'ashveil-barrows.astrolabe');
if (!existsSync(ASHVEIL_PATH)) {
  throw new Error(`Guide archive not found at ${ASHVEIL_PATH}.`);
}
const ashveilBytes = new Uint8Array(readFileSync(ASHVEIL_PATH));

const SYNTHETIC_RDB_JSON = {
  Name: 'CUST0001.RDB',
  Index: 901,
  Position: 123,
  RdbBlock: {
    ModelReferenceList: [{ ModelId: '72100', ModelIdNum: 72100, Description: 'DOR' }],
    ObjectRootList: [
      {
        RdbObjects: [
          {
            Position: 10,
            Index: 0,
            XPos: 128,
            YPos: 0,
            ZPos: 128,
            Type: 'Model',
            Resources: {
              ModelResource: {
                XRotation: 0,
                YRotation: 0,
                ZRotation: 0,
                ModelIndex: 0,
                TriggerFlag_StartingLock: 2,
                SoundIndex: 0,
                ActionResource: {
                  Position: 18,
                  Axis: 4,
                  Duration: 10,
                  Magnitude: 512,
                  NextObjectOffset: -1,
                  PreviousObjectOffset: -1,
                  NextObjectIndex: -1,
                  Flags: 8,
                },
              },
            },
          },
          {
            Position: 40,
            Index: 1,
            XPos: 64,
            YPos: 0,
            ZPos: 64,
            Type: 'Flat',
            Resources: {
              FlatResource: {
                Position: 44,
                TextureArchive: 334,
                TextureRecord: 0,
                Flags: 0,
                Magnitude: 0,
                SoundIndex: 0,
                NextObjectOffset: -1,
                Action: 0,
                BunnyfallPerson: { Name: 'Gatekeeper', Lines: ['Enter cautiously.'] },
              },
            },
          },
        ],
      },
    ],
  },
};

const SYNTHETIC_RMB_JSON = {
  Name: 'CUSTAA01.RMB',
  RmbBlock: {
    FldHeader: { Name: 'CUSTAA01.RMB', GroundData: { GroundTiles: [] } },
    SubRecords: [
      {
        XPos: 100,
        ZPos: 100,
        YRotation: 0,
        Exterior: {
          Block3dObjectRecords: [{ ModelId: '41108', ModelIdNum: 41108, XPos: 0, YPos: 0, ZPos: 0, YRotation: 0 }],
          BlockFlatObjectRecords: [{ TextureArchive: 504, TextureRecord: 12, XPos: 40, YPos: 0, ZPos: 40 }],
        },
      },
    ],
    Misc3dObjectRecords: [],
    MiscFlatObjectRecords: [],
  },
};

const SYNTHETIC_CUBE_OBJ = [
  'o GauntletCube',
  'v -1 -1 -1',
  'v 1 -1 -1',
  'v 1 1 -1',
  'v -1 1 -1',
  'v -1 -1 1',
  'v 1 -1 1',
  'v 1 1 1',
  'v -1 1 1',
  'f 1 2 3 4',
  'f 5 8 7 6',
  'f 1 5 6 2',
  'f 2 6 7 3',
  'f 3 7 8 4',
  'f 4 8 5 1',
].join('\n');

/** Builds a minimal stored (uncompressed) ZIP archive for testing legacy rejection. */
function buildStoredZip(files) {
  const enc = new TextEncoder();
  const locals = [];
  const centrals = [];
  let offset = 0;

  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[i] = c >>> 0;
  }
  const crc32 = (bytes) => {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  for (const [name, content] of Object.entries(files)) {
    const nameBytes = enc.encode(name);
    const data = typeof content === 'string' ? enc.encode(content) : content;
    const crc = crc32(data);

    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);
    locals.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centrals.push(central);
    offset += local.length;
  }

  const centralSize = centrals.reduce((s, b) => s + b.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, centrals.length, true);
  ev.setUint16(10, centrals.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const total = offset + centralSize + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const b of locals) { out.set(b, pos); pos += b.length; }
  for (const b of centrals) { out.set(b, pos); pos += b.length; }
  out.set(eocd, pos);
  return out;
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function ensureInspectorOpen(page, tab = 'props') {
  if (!(await page.locator('#inspector-drawer').isVisible())) {
    await page.click('#dock-inspector-btn');
    await page.waitForSelector('#inspector-drawer', { state: 'visible', timeout: 5000 });
  }
  const tabBtn = page.locator(`button[data-insp-tab="${tab}"]`);
  if (await tabBtn.isVisible()) {
    await tabBtn.click();
    await page.waitForTimeout(80);
  }
}

async function ensureAccordionOpen(page, accordionId) {
  const sec = page.locator(`[data-accordion-id="${accordionId}"]`).first();
  if ((await sec.count()) === 0) return false;
  const isCollapsed = await sec.evaluate((el) => el.classList.contains('is-collapsed'));
  if (isCollapsed) {
    await sec.locator('.insp-acc-head').click();
    await page.waitForTimeout(80);
  }
  return true;
}

async function ensureLibraryOpen(page, tab) {
  if (!(await page.locator('#library-drawer').isVisible())) {
    await page.click('#dock-library-btn');
    await page.waitForSelector('#library-drawer', { state: 'visible', timeout: 5000 });
  }
  if (tab) {
    await page.click(`button[data-lib-tab="${tab}"]`);
    await page.waitForTimeout(120);
  }
}

async function closeLibraryIfOpen(page) {
  if (await page.locator('#library-drawer').isVisible()) {
    await page.click('#dock-library-btn');
    await page.waitForTimeout(80);
  }
}

async function launchPackagedApp(userDataDir) {
  const app = await _electron.launch({
    executablePath: PACKAGED_EXE,
    args: ['--no-sandbox', '--enable-webgl', '--ignore-gpu-blocklist'],
    env: {
      ...process.env,
      ASTROLABE_ARENA2: ARENA2_DIR,
      ASTROLABE_USER_DATA: userDataDir,
      ASTROLABE_DEV_URL: '',
    },
  });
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
  await page.waitForFunction(() => Boolean(window.__astrolabeV2), null, { timeout: 25000 });
  await page.evaluate(() => window.__astrolabeV2.arena2AutoPromise);
  await page.waitForTimeout(450);
  return { app, page, errors };
}

async function checkSessionInvariants(app, errors, label) {
  const page = await app.firstWindow();
  const isWebGL2 = await page.evaluate(() => Boolean(window.__astrolabeV2?.isWebGL2));
  const blocked = await app.evaluate(() => globalThis.__astrolabeRequestLog?.blocked ?? []);
  return {
    label,
    isWebGL2,
    errors: [...errors],
    blockedRequests: [...blocked],
    ok: isWebGL2 && errors.length === 0 && blocked.length === 0,
  };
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

async function openArchive(page, bytes) {
  const opening = page.evaluate(async (rawArr) => {
    await window.__astrolabeV2.documents.openAstrolabeBytes(new Uint8Array(rawArr), 'ashveil-barrows.astrolabe');
  }, Array.from(bytes));
  // The question, if any, appears after the archive is unpacked.
  await page.locator('#ask-dialog-discard').click({ timeout: 3000 }).catch(() => {});
  await opening;
}

const report = [];
const sessionChecks = [];
let bridge = null;
let agent = null;
let userData = '';
let session = null;

async function runJourney(id, name, fn) {
  const started = Date.now();
  const checks = [];
  const check = (label, ok, detail) => {
    checks.push(detail !== undefined ? { label, ok, detail } : { label, ok });
    assert(ok, `Journey ${id} failed check '${label}'${detail !== undefined ? `: ${JSON.stringify(detail)}` : ''}`);
  };
  try {
    await fn(check);
    report.push({ id, name, ok: true, durationMs: Date.now() - started, checks });
    console.log(`PASS J${id}: ${name} (${Date.now() - started}ms)`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    report.push({ id, name, ok: false, durationMs: Date.now() - started, checks, error: message });
    console.error(`FAIL J${id}: ${name} (${Date.now() - started}ms) -> ${message}`);
  }
}

try {
  bridge = await AstrolabeLiveBridge.start(0);
  agent = new AstrolabeAgentEngine({ initialDoc: createTwoRoomCryptFixture(), liveBridge: bridge });
  userData = mkdtempSync(path.join(os.tmpdir(), 'astrolabe-gauntlet-'));

  session = await launchPackagedApp(userData);

  // Journey 1: Cold Start, Start/About Modals, Command Palette, ViewCube
  await runJourney(1, 'Cold start, modals, palette, and view cube', async (check) => {
    const { page } = session;
    const boot = await page.evaluate(() => {
      const v2 = window.__astrolabeV2;
      return {
        isWebGL2: v2.isWebGL2,
        arena2Connected: v2.assets.connected,
        dungeonCount: v2.assets.listClassicDungeons().length,
        rdbCount: v2.assets.listClassicRdbBlockNames().length,
        nodeCount: Object.keys(v2.store.activeDoc.nodes).length,
      };
    });
    check('webgl2', boot.isWebGL2 === true, boot);
    check('arena2-mounted', boot.arena2Connected === true && boot.dungeonCount > 0 && boot.rdbCount > 0, boot);
    check('default-blank-loaded', boot.nodeCount === 0, boot.nodeCount);

    const dismissOnboarding = page.locator('#onboarding-dismiss-btn');
    if (await dismissOnboarding.isVisible()) await dismissOnboarding.click();

    await loadSample(page);
    await page.waitForTimeout(250);
    await page.evaluate(() => window.__astrolabeV2.selectNodes(['room-a-lever']));
    await page.waitForTimeout(100);
    await page.click('#brand-start-btn');
    await page.waitForSelector('#start-screen-modal', { state: 'visible', timeout: 5000 });
    await page.click('#start-about-btn');
    await page.waitForSelector('#about-modal', { state: 'visible', timeout: 5000 });
    await page.keyboard.press('Delete');
    await page.waitForTimeout(100);
    const leverStillExists = await page.evaluate(() => Boolean(window.__astrolabeV2.store.activeDoc.nodes['room-a-lever']));
    check('modal-blocks-delete', leverStillExists === true);
    await page.click('#about-close-btn');
    await page.waitForSelector('#about-modal', { state: 'hidden', timeout: 5000 });
    if (await page.locator('#start-screen-modal').isVisible()) {
      await page.click('#start-close-btn');
      await page.waitForSelector('#start-screen-modal', { state: 'hidden', timeout: 5000 });
    }

    await page.keyboard.press('Control+k');
    await page.waitForSelector('#palette-search-input', { state: 'visible', timeout: 5000 });
    await page.fill('#palette-search-input', 'torch');
    await page.click('[data-palette-command="cmd-light-torch"]');
    const afterTorch = await page.evaluate(() => window.__astrolabeV2.session.readability.lightingMode);
    check('palette-torchlight', afterTorch === 'torchlight', afterTorch);

    await page.keyboard.press('Control+k');
    await page.waitForSelector('#palette-search-input', { state: 'visible', timeout: 5000 });
    await page.fill('#palette-search-input', 'lit');
    await page.click('[data-palette-command="cmd-light-lit"]');

    await page.keyboard.press('Control+k');
    await page.waitForSelector('#palette-search-input', { state: 'visible', timeout: 5000 });
    await page.fill('#palette-search-input', 'contrast');
    await page.click('[data-palette-command="cmd-a11y-high-contrast"]');
    const hcOn = await page.evaluate(() => Boolean(window.__astrolabeV2.session.readability.highContrast));
    check('palette-high-contrast-on', hcOn === true, hcOn);

    await page.keyboard.press('Control+k');
    await page.waitForSelector('#palette-search-input', { state: 'visible', timeout: 5000 });
    await page.fill('#palette-search-input', 'contrast');
    await page.click('[data-palette-command="cmd-a11y-high-contrast"]');
    const hcOff = await page.evaluate(() => Boolean(window.__astrolabeV2.session.readability.highContrast));
    check('palette-high-contrast-off', hcOff === false, hcOff);

    await page.keyboard.press('Control+k');
    await page.waitForSelector('#palette-search-input', { state: 'visible', timeout: 5000 });
    await page.fill('#palette-search-input', 'colorblind');
    await page.click('[data-palette-command="cmd-palette-colorblind"]');
    const cbPal = await page.evaluate(() => window.__astrolabeV2.session.readability.markerPalette);
    check('palette-colorblind', cbPal === 'colorblind', cbPal);

    await page.click('#dock-viewport-btn');
    await page.click('#overlay-filters-btn');
    await page.waitForSelector('#marker-palette-select', { state: 'visible', timeout: 5000 });
    await page.selectOption('#marker-palette-select', 'heraldic');
    const restoredPal = await page.evaluate(() => window.__astrolabeV2.session.readability.markerPalette);
    check('palette-restored-heraldic', restoredPal === 'heraldic', restoredPal);
    await page.click('#overlay-filters-btn');
    await page.click('#dock-viewport-btn');

    const camBefore = await page.evaluate(() => ({
      pitch: window.__astrolabeV2.renderer.camera.pitch,
      dist: window.__astrolabeV2.renderer.camera.distance,
    }));
    await page.click('#view-cube-top');
    await page.waitForTimeout(120);
    const camTop = await page.evaluate(() => ({
      pitch: window.__astrolabeV2.renderer.camera.pitch,
      dist: window.__astrolabeV2.renderer.camera.distance,
    }));
    await page.click('#view-cube-fit');
    await page.waitForTimeout(120);
    const camFit = await page.evaluate(() => ({
      pitch: window.__astrolabeV2.renderer.camera.pitch,
      dist: window.__astrolabeV2.renderer.camera.distance,
    }));
    check(
      'viewcube-moves-camera',
      Math.abs(camTop.pitch - camBefore.pitch) > 0.01 || Math.abs(camFit.dist - camTop.dist) > 0.01,
      { camBefore, camTop, camFit },
    );
  });

  // Journey 2: File lifecycle, corrupt legacy archive rejection, and real relaunch autosave recovery
  await runJourney(2, 'File lifecycle, corrupt archive rejection, and autosave relaunch', async (check) => {
    const { app, page, errors } = session;
    await ensureLibraryOpen(page);
    await page.click('#new-blank-dungeon-lib-btn');
    await answerDiscard(page);
    await page.waitForTimeout(200);
    await closeLibraryIfOpen(page);
    const blankCount = await page.evaluate(() => Object.keys(window.__astrolabeV2.store.activeDoc.nodes).length);
    check('blank-dungeon-zero-nodes', blankCount === 0, blankCount);

    await ensureInspectorOpen(page, 'props');
    await ensureAccordionOpen(page, 'stage-terrain-sculpt');
    await page.click('#enable-land-btn');
    await page.waitForTimeout(250);
    const landState = await page.evaluate(() => {
      const v2 = window.__astrolabeV2;
      const g = v2.stages.projectStore.currentStage.environment.ground;
      const hash = g.mode === 'land' ? g.terrainBlobHash : null;
      const bytes = hash ? v2.store.blobs.get(hash) : null;
      return {
        mode: g.mode,
        hash,
        byteLen: bytes ? bytes.byteLength : 0,
        title: v2.store.activeDoc.title,
      };
    });
    check('land-enabled-with-blob', landState.mode === 'land' && landState.byteLen > 0, landState);

    await page.waitForTimeout(1900);
    const autosaveInfo = await page.evaluate(async () => {
      const v2 = window.__astrolabeV2;
      await v2.autosave.settled();
      return {
        lastError: v2.autosave.lastError,
        hasSlot: Boolean(localStorage.getItem('astrolabe.v2.autosave')),
        slotRawLen: (localStorage.getItem('astrolabe.v2.autosave') ?? '').length,
      };
    });
    check('autosave-flushed-clean', autosaveInfo.lastError === null && autosaveInfo.hasSlot, autosaveInfo);

    const legacyV2Zip = buildStoredZip({
      'document.json': JSON.stringify({
        schema: 'astrolabe-doc/2',
        id: 'bad-v2',
        title: 'Legacy V2',
        target: 'dfu',
        nodes: {},
        rootOrder: [],
        children: {},
      }),
    });
    const rejection = await page.evaluate(async (rawArr) => {
      const v2 = window.__astrolabeV2;
      try {
        await v2.documents.openAstrolabeBytes(new Uint8Array(rawArr), 'legacy-v2.astrolabe');
        return { rejected: false, mode: v2.stages.projectStore.currentStage.environment.ground.mode };
      } catch (err) {
        return {
          rejected: true,
          message: err instanceof Error ? err.message : String(err),
          mode: v2.stages.projectStore.currentStage.environment.ground.mode,
          title: v2.store.activeDoc.title,
        };
      }
    }, Array.from(legacyV2Zip));
    check('legacy-v2-rejected-without-mutation', rejection.rejected === true && rejection.mode === 'land', rejection);

    sessionChecks.push(await checkSessionInvariants(app, errors, 'session-1-pre-relaunch'));
    await closeApp(app);
    session = null;

    session = await launchPackagedApp(userData);
    const page2 = session.page;
    await page2.waitForSelector('#autosave-recovery-banner', { state: 'visible', timeout: 8000 });
    check('recovery-banner-visible', true);
    await page2.click('#recover-autosave-btn');
    await page2.waitForFunction(
      () => window.__astrolabeV2.stages.projectStore.currentStage.environment.ground.mode === 'land',
      null,
      { timeout: 8000 },
    );
    const recovered = await page2.evaluate(() => {
      const v2 = window.__astrolabeV2;
      const g = v2.stages.projectStore.currentStage.environment.ground;
      const hash = g.mode === 'land' ? g.terrainBlobHash : null;
      const bytes = hash ? v2.store.blobs.get(hash) : null;
      return { mode: g.mode, hash, byteLen: bytes ? bytes.byteLength : 0 };
    });
    check(
      'autosave-recovered-land-blob',
      recovered.mode === 'land' && recovered.hash === landState.hash && recovered.byteLen === landState.byteLen,
      { saved: landState, recovered },
    );
  });

  // Journey 3: Classic dungeon, Grid Matrix, Texture Table, WorldData JSON, Building Interior
  await runJourney(3, 'Classic dungeon, grid matrix, tex table, WorldData JSON, and RMB interior', async (check) => {
    const { page } = session;
    await ensureLibraryOpen(page, 'dungeons');
    await page.fill('#classic-dungeon-filter', "Privateer's Hold");
    await page.waitForTimeout(200);
    await page.locator('button[data-dungeon-name]').first().click();
    await answerDiscard(page);
    await page.waitForFunction(() => Object.keys(window.__astrolabeV2.store.activeDoc.nodes).length > 50, null, { timeout: 10000 });
    await page.waitForTimeout(350);
    const ph = await page.evaluate(() => ({
      nodeCount: Object.keys(window.__astrolabeV2.store.activeDoc.nodes).length,
      drawCalls: window.__astrolabeV2.drawCalls,
    }));
    check('privateers-hold-loaded', ph.nodeCount > 50 && ph.drawCalls > 0, ph);
    await closeLibraryIfOpen(page);

    if (!(await page.locator('#minimap-widget').isVisible())) {
      await page.click('#dock-viewport-btn');
      await page.click('#toggle-minimap-btn');
      await page.click('#dock-viewport-btn');
      await page.waitForTimeout(150);
    }
    if (await page.locator('#grid-cell-water-toggle-btn').isVisible()) {
      await page.click('#grid-cell-water-toggle-btn');
      await page.waitForTimeout(120);
      await page.click('#grid-cell-castle-check');
      await page.waitForTimeout(120);
      const cellMeta = await page.evaluate(() => {
        const doc = window.__astrolabeV2.store.activeDoc;
        const cells = doc.rootOrder
          .map((id) => doc.nodes[id]?.components.find((c) => c.kind === 'gridCell'))
          .filter(Boolean);
        return {
          hasCastle: cells.some((c) => c.castleBlock === true),
          hasWater: cells.some((c) => c.waterLevel !== undefined),
        };
      });
      check('grid-matrix-toggles', cellMeta.hasCastle || cellMeta.hasWater, cellMeta);
    } else {
      check('grid-matrix-toggles', false, 'grid-cell-water-toggle-btn not visible');
    }
    if (await page.locator('#grid-meta-toggle-btn').isVisible()) {
      await page.click('#grid-meta-toggle-btn');
      await page.waitForSelector('#grid-meta-panel', { state: 'visible', timeout: 3000 });
      await page.click('#grid-meta-toggle-btn');
    }

    await page.click('#dock-viewport-btn');
    await page.click('#toggle-tex-table-btn');
    await page.waitForSelector('#tex-table-popover', { state: 'visible', timeout: 5000 });
    const tableBefore = await page.evaluate(() => JSON.stringify(window.__astrolabeV2.store.activeDoc.stage.textureTable ?? []));
    await page.selectOption('#view-tex-table-preset-select', 'desert');
    await page.waitForTimeout(150);
    const tableAfter = await page.evaluate(() => JSON.stringify(window.__astrolabeV2.store.activeDoc.stage.textureTable ?? []));
    check('tex-table-preset-applied', tableBefore !== tableAfter, { tableBefore, tableAfter });
    await page.click('#toggle-tex-table-btn');
    await page.click('#dock-viewport-btn');

    const importBlock = async (json, name) => {
      await page.evaluate(([raw, file]) => void window.__astrolabeV2.importWorldDataJson(raw, file, 'new'), [json, name]);
      await answerDiscard(page);
      return page.evaluate(() => ({
        toast: window.__astrolabeV2.toastText ?? '',
        nodes: Object.keys(window.__astrolabeV2.store.activeDoc.nodes).length,
      }));
    };
    const rdbImport = await importBlock(SYNTHETIC_RDB_JSON, 'CUST0001.RDB.json');
    const rmbImport = await importBlock(SYNTHETIC_RMB_JSON, 'CUSTAA01.RMB.json');
    check(
      'worlddata-json-import',
      rdbImport.toast.includes('(RDB JSON)') && rdbImport.nodes > 0 && rmbImport.toast.includes('(RMB JSON)') && rmbImport.nodes > 0,
      { rdbImport, rmbImport },
    );

    await ensureLibraryOpen(page, 'rmb');
    const rmbCount = await page.locator('button[data-rmb-block]').count();
    check('rmb-list-populated', rmbCount > 0, rmbCount);
    await page.fill('#classic-rmb-filter', 'TAVERN');
    await page.waitForTimeout(150);
    let rmbCard = page.locator('button[data-rmb-block]').first();
    if ((await rmbCard.count()) === 0) {
      await page.fill('#classic-rmb-filter', '');
      await page.waitForTimeout(150);
      rmbCard = page.locator('button[data-rmb-block]').first();
    }
    await rmbCard.click();
    await answerDiscard(page);
    await page.waitForTimeout(500);
    await closeLibraryIfOpen(page);

    const interiorCandidateId = await page.evaluate(() => {
      const doc = window.__astrolabeV2.store.activeDoc;
      return Object.values(doc.nodes).find((n) => typeof n.meta?.rmbBlockName === 'string' && typeof n.meta?.buildingIndex === 'number')?.id ?? null;
    });
    check('rmb-building-candidate-found', Boolean(interiorCandidateId), interiorCandidateId);
    await page.evaluate((id) => window.__astrolabeV2.selectNodes([id]), interiorCandidateId);
    await ensureInspectorOpen(page, 'props');
    await ensureAccordionOpen(page, 'classic-building');
    await page.waitForSelector('#open-building-interior-btn', { state: 'visible', timeout: 5000 });
    const stagesBefore = await page.evaluate(() => window.__astrolabeV2.getStagesSnapshot().stages.length);
    await page.click('#open-building-interior-btn');
    await page.waitForTimeout(400);
    const snap = await page.evaluate(() => {
      const s = window.__astrolabeV2.getStagesSnapshot();
      return { count: s.stages.length, kind: s.currentStage.kind };
    });
    check(
      'rmb-building-interior-stage',
      snap.count === stagesBefore + 1 && (snap.kind === 'classic_rmb_interior' || snap.kind === 'interior_shell'),
      { stagesBefore, ...snap },
    );
  });

  // Journey 4: Easy Build, Sub-Select/Face Paint, Batch Operations, Undo/Redo
  await runJourney(4, 'Easy Build, face paint, batch ops, and undo/redo', async (check) => {
    const { page } = session;
    await ensureLibraryOpen(page);
    await page.click('#new-blank-dungeon-lib-btn');
    await answerDiscard(page);
    await page.waitForTimeout(200);
    await closeLibraryIfOpen(page);

    await page.click('#dock-easy-build-btn');
    await page.waitForSelector('#easy-build-bar', { state: 'visible', timeout: 5000 });
    await page.locator('.eb-piece-card[data-model-id]').first().click();
    await page.waitForTimeout(200);
    const afterStarter = await page.evaluate(() => Object.keys(window.__astrolabeV2.store.activeDoc.nodes).length);
    check('easybuild-starter-placed', afterStarter >= 1, afterStarter);

    await page.click('#eb-build-btn');
    await page.waitForTimeout(200);
    const afterSecond = await page.evaluate(() => Object.keys(window.__astrolabeV2.store.activeDoc.nodes).length);
    check('easybuild-second-snapped', afterSecond > afterStarter, { afterStarter, afterSecond });

    await page.click('#eb-flip-btn');
    await page.click('#eb-autolight-btn');
    if (await page.locator('#eb-next-end-btn').isVisible()) await page.click('#eb-next-end-btn');
    await page.click('#eb-back-btn');
    await page.waitForTimeout(150);
    const afterBack = await page.evaluate(() => Object.keys(window.__astrolabeV2.store.activeDoc.nodes).length);
    check('easybuild-step-back', afterBack < afterSecond, { afterSecond, afterBack });

    await page.click('#eb-build-btn');
    await page.waitForTimeout(150);
    for (const kit of ['Halls', 'Cavern', 'Exterior', 'Crypt']) {
      await page.locator('.eb-kit-btn', { hasText: kit }).click();
      await page.waitForTimeout(80);
    }
    if (await page.locator('#eb-seal-btn').isEnabled()) {
      await page.click('#eb-seal-btn');
      await page.waitForTimeout(200);
    }
    const openAfterSeal = await page.evaluate(() => window.__astrolabeV2.easyBuild.openSockets.length);
    check('easybuild-sealed', openAfterSeal === 0, openAfterSeal);
    await page.click('#eb-close-btn');
    await page.waitForSelector('#easy-build-bar', { state: 'hidden', timeout: 5000 });

    await loadSample(page);
    await page.waitForTimeout(300);
    const primId = await page.evaluate(() =>
      Object.values(window.__astrolabeV2.store.activeDoc.nodes).find((n) => n.components.some((c) => c.kind === 'prim'))?.id ?? null,
    );
    check('prim-node-found', Boolean(primId), primId);
    await page.evaluate((id) => window.__astrolabeV2.selectNodes([id]), primId);
    await ensureInspectorOpen(page, 'props');
    await page.waitForSelector('#breadcrumb-bar', { state: 'visible', timeout: 5000 });
    await page.locator('#breadcrumb-bar button', { hasText: 'Select Face' }).click();
    await page.waitForSelector('#face-paint-section', { state: 'visible', timeout: 5000 });
    check('face-paint-section-visible', true);
    await page.locator('#breadcrumb-bar button', { hasText: 'Whole Object' }).click();

    await page.evaluate(() => window.__astrolabeV2.selectNodes(['room-a-lever']));
    await page.waitForTimeout(120);
    const countBeforeDup = await page.evaluate(() => Object.keys(window.__astrolabeV2.store.activeDoc.nodes).length);
    await page.click('#duplicate-node-btn');
    await page.waitForTimeout(150);
    const countAfterDup = await page.evaluate(() => Object.keys(window.__astrolabeV2.store.activeDoc.nodes).length);
    check('duplicate-node', countAfterDup === countBeforeDup + 1, { countBeforeDup, countAfterDup });

    await page.evaluate(() => window.__astrolabeV2.selectNodes(['room-a-lever', 'hall-archway']));
    await page.waitForSelector('#batch-inspector-section', { state: 'visible', timeout: 5000 });
    await ensureAccordionOpen(page, 'batch-edit');
    await page.click('#batch-link-btn');
    await page.waitForTimeout(120);
    const linked = await page.evaluate(() => {
      const n = window.__astrolabeV2.store.activeDoc.nodes;
      return { a: n['room-a-lever']?.linkGroupId ?? null, b: n['hall-archway']?.linkGroupId ?? null };
    });
    check('batch-link', Boolean(linked.a && linked.a === linked.b), linked);

    await page.click('#batch-unlink-btn');
    await page.waitForTimeout(120);
    const unlinked = await page.evaluate(() => {
      const n = window.__astrolabeV2.store.activeDoc.nodes;
      return { a: n['room-a-lever']?.linkGroupId ?? null, b: n['hall-archway']?.linkGroupId ?? null };
    });
    check('batch-unlink', unlinked.a === null && unlinked.b === null, unlinked);

    const leverXBefore = await page.evaluate(() => window.__astrolabeV2.store.activeDoc.nodes['room-a-lever'].t[0]);
    await page.fill('#batch-offset-x', '1.5');
    await page.click('#batch-apply-offset-btn');
    await page.waitForTimeout(120);
    const leverXAfter = await page.evaluate(() => window.__astrolabeV2.store.activeDoc.nodes['room-a-lever'].t[0]);
    check('batch-offset', Math.abs((leverXAfter - leverXBefore) - 1.5) < 0.05, { leverXBefore, leverXAfter });

    const beforeBatchDel = await page.evaluate(() => Object.keys(window.__astrolabeV2.store.activeDoc.nodes).length);
    await page.click('#batch-delete-btn');
    await page.waitForTimeout(150);
    const afterBatchDel = await page.evaluate(() => Object.keys(window.__astrolabeV2.store.activeDoc.nodes).length);
    check('batch-delete', afterBatchDel < beforeBatchDel, { beforeBatchDel, afterBatchDel });

    await page.keyboard.press('Control+z');
    await page.waitForTimeout(150);
    const afterUndo = await page.evaluate(() => Object.keys(window.__astrolabeV2.store.activeDoc.nodes).length);
    await page.keyboard.press('Control+y');
    await page.waitForTimeout(150);
    const afterRedo = await page.evaluate(() => Object.keys(window.__astrolabeV2.store.activeDoc.nodes).length);
    check('undo-redo-batch-delete', afterUndo === beforeBatchDel && afterRedo === afterBatchDel, { beforeBatchDel, afterUndo, afterRedo });
  });

  // Journey 5: Terrain, roads, liquids, ambient zones, and POIM .obj mesh
  await runJourney(5, 'Terrain, roads, liquids, ambient zones, and POIM mesh', async (check) => {
    const { page } = session;
    await page.click('#add-stage-btn');
    await page.waitForSelector('#stage-add-popover', { state: 'visible', timeout: 5000 });
    await page.click('button[data-create-stage-kind="outdoor_parcel"]');
    await page.waitForTimeout(300);
    const stageKind = await page.evaluate(() => window.__astrolabeV2.getStagesSnapshot().currentStage.kind);
    check('outdoor-parcel-created', stageKind === 'outdoor_parcel', stageKind);

    await page.evaluate(() => window.__astrolabeV2.selectNodes([]));
    await ensureInspectorOpen(page, 'props');
    await ensureAccordionOpen(page, 'stage-terrain-sculpt');
    await page.click('#enable-land-btn');
    await page.waitForTimeout(250);
    const gMode = await page.evaluate(() => window.__astrolabeV2.stages.projectStore.currentStage.environment.ground.mode);
    check('parcel-land-enabled', gMode === 'land', gMode);

    await ensureAccordionOpen(page, 'overworld-roads');
    const terrainHash = () => page.evaluate(() => window.__astrolabeV2.stages.projectStore.currentStage.environment.ground.terrainBlobHash);
    await page.click('#add-road-spline-btn');
    await page.waitForSelector('[data-bake-road]', { state: 'visible', timeout: 5000 });
    const hashBefore = await terrainHash();
    await page.locator('[data-bake-road]').first().click();
    await page.waitForTimeout(200);
    const hashAfter = await terrainHash();
    check('road-spline-added-and-baked', Boolean(hashAfter) && hashAfter !== hashBefore, { hashBefore, hashAfter });

    await ensureAccordionOpen(page, 'stage-liquids');
    await page.click('#add-liquid-btn');
    await page.waitForSelector('[data-liquid-key]', { state: 'visible', timeout: 5000 });
    const liquidCount = await page.locator('[data-liquid-key]').count();
    check('liquid-plane-added', liquidCount >= 1, liquidCount);

    await ensureAccordionOpen(page, 'stage-ambient-zones');
    await page.click('#add-ambient-zone-btn');
    await page.waitForSelector('[data-zone-key]', { state: 'visible', timeout: 5000 });
    const zoneCount = await page.locator('[data-zone-key]').count();
    check('ambient-zone-added', zoneCount >= 1, zoneCount);

    const poim = await page.evaluate(async (objText) => {
      const bytes = new TextEncoder().encode(objText);
      const res = await window.__astrolabeV2.stages.importCustomMeshFile('gauntlet-cube.obj', bytes);
      window.__astrolabeV2.selectNodes([res.nodeId]);
      return res;
    }, SYNTHETIC_CUBE_OBJ);
    check('poim-obj-imported', Boolean(poim.nodeId) && poim.triangleCount > 0, poim);

    await ensureInspectorOpen(page, 'props');
    await ensureAccordionOpen(page, 'poim-mesh');
    await page.waitForSelector('#poim-physics-select', { state: 'visible', timeout: 5000 });
    const dblBefore = await page.locator('#poim-double-sided-check').isChecked();
    await page.click('#poim-double-sided-check');
    await page.waitForTimeout(150);
    const dblAfter = await page.evaluate((id) => {
      const comp = window.__astrolabeV2.store.activeDoc.nodes[id]?.components.find((c) => c.kind === 'poimMesh');
      return Boolean(comp?.doubleSided);
    }, poim.nodeId);
    check('poim-double-sided-toggled', dblAfter !== dblBefore, { dblBefore, dblAfter });
  });

  // Journey 6: Scenario, NPC dialogue, Item rule, QRC, Kits, Flow Graph
  await runJourney(6, 'Scenario, NPC dialogue, QRC, kits, and flow graph', async (check) => {
    const { page } = session;
    await openArchive(page, ashveilBytes);
    await page.waitForTimeout(400);

    await page.click('button[data-stage-id="stage-main"]');
    await page.waitForTimeout(300);
    const activeStage = await page.evaluate(() => window.__astrolabeV2.getStagesSnapshot().activeStageId);
    check('switched-to-ashveil-depths', activeStage === 'stage-main', activeStage);

    await page.evaluate(() => window.__astrolabeV2.selectNodes(['agent-npc-17']));
    await ensureInspectorOpen(page, 'props');
    await page.waitForSelector('#npc-add-dialogue-node-btn', { state: 'visible', timeout: 5000 });
    const dlgBefore = await page.evaluate(() => {
      const f = window.__astrolabeV2.store.activeDoc.nodes['agent-npc-17']?.components.find((c) => c.kind === 'flat');
      return f?.npcProfile?.dialogueNodes?.length ?? 0;
    });
    await page.click('#npc-add-dialogue-node-btn');
    await page.waitForTimeout(150);
    const dlgAfter = await page.evaluate(() => {
      const f = window.__astrolabeV2.store.activeDoc.nodes['agent-npc-17']?.components.find((c) => c.kind === 'flat');
      return f?.npcProfile?.dialogueNodes?.length ?? 0;
    });
    check('npc-dialogue-node-added', dlgAfter === dlgBefore + 1, { dlgBefore, dlgAfter });

    await page.evaluate(() => window.__astrolabeV2.selectNodes(['agent-script-18']));
    await page.waitForSelector('.item-rule-controls', { state: 'visible', timeout: 5000 });
    check('item-rule-controls-rendered', true);

    await ensureInspectorOpen(page, 'files');
    await ensureAccordionOpen(page, 'dfu-qrc-editor');
    await page.click('#qrc-validate-btn');
    const qrcStatus = await page.locator('#qrc-status-pill').textContent();
    check('qrc-valid-on-ashveil', (qrcStatus ?? '').includes('Valid'), qrcStatus);
    const origQrc = await page.locator('#qrc-source-editor').inputValue();
    await page.fill('#qrc-source-editor', `${origQrc}\n-- gauntlet override check\n`);
    await page.click('#qrc-save-override-btn');
    await page.waitForTimeout(150);
    const hasOverride = await page.evaluate(() => Boolean(window.__astrolabeV2.store.activeDoc.qrcOverride));
    await page.click('#qrc-reset-override-btn');
    await page.waitForTimeout(150);
    const clearedOverride = await page.evaluate(() => window.__astrolabeV2.store.activeDoc.qrcOverride === undefined);
    check('qrc-override-save-and-reset', hasOverride && clearedOverride, { hasOverride, clearedOverride });

    await page.evaluate(() => window.__astrolabeV2.selectNodes(['agent-npc-17']));
    await ensureLibraryOpen(page, 'kits');
    await page.fill('#kit-name-input', 'Gauntlet Kit');
    await page.click('#kit-save-selection-btn');
    await page.waitForTimeout(200);
    const savedKitCard = page.locator('.kit-card', { hasText: 'Gauntlet Kit' }).first();
    check('kit-saved', (await savedKitCard.count()) === 1);
    const nodesBeforeStamp = await page.evaluate(() => Object.keys(window.__astrolabeV2.store.activeDoc.nodes).length);
    await savedKitCard.locator('button[data-stamp-kit]').click();
    await page.waitForTimeout(180);
    const nodesAfterStamp = await page.evaluate(() => Object.keys(window.__astrolabeV2.store.activeDoc.nodes).length);
    check('kit-stamped', nodesAfterStamp > nodesBeforeStamp, { nodesBeforeStamp, nodesAfterStamp });
    await savedKitCard.locator('button[data-delete-kit]').click();
    await page.waitForTimeout(120);
    await closeLibraryIfOpen(page);

    await page.click('#flow-graph-btn');
    await page.waitForSelector('#flow-graph-modal', { state: 'visible', timeout: 5000 });
    await page.waitForSelector('#flow-graph-svg', { state: 'visible', timeout: 5000 });
    for (const f of ['triggers', 'scripts', 'actors', 'portals', 'all']) {
      await page.click(`button[data-flow-filter="${f}"]`);
      await page.waitForTimeout(50);
    }
    await page.click('#flow-zoom-in');
    await page.click('#flow-zoom-out');
    await page.click('#flow-zoom-fit');
    // Wiring can retarget an existing trigger, so the target is compared rather than the number of links.
    const wiredTargets = () => page.evaluate(() =>
      (window.__astrolabeV2.store.activeDoc.nodes['agent-trigger-mxxdlkrp-28']?.components ?? [])
        .map((c) => (c.kind === 'trigger' ? c.action.targetNodeId : c.kind === 'actionLink' ? c.targetNodeId : null))
        .filter(Boolean),
    );
    const targetsBefore = await wiredTargets();
    await page.selectOption('#flow-wire-source', 'agent-trigger-mxxdlkrp-28');
    await page.selectOption('#flow-wire-target', 'agent-monster-41');
    await page.click('#flow-wire-connect-btn');
    await page.waitForTimeout(150);
    const targetsAfter = await wiredTargets();
    check('flow-graph-quick-wire', !targetsBefore.includes('agent-monster-41') && targetsAfter.includes('agent-monster-41'), { targetsBefore, targetsAfter });
    await page.click('#flow-graph-close-btn');
    await page.waitForSelector('#flow-graph-modal', { state: 'hidden', timeout: 5000 });
  });

  // Journey 7: Walk Mode end-to-end on Ashveil Barrows
  await runJourney(7, 'Walk mode controls, journal, portal jump, and sim buttons', async (check) => {
    const { page } = session;
    await openArchive(page, ashveilBytes);
    await page.waitForTimeout(350);

    await page.click('button[data-tool="walk"]');
    await page.waitForSelector('#walk-exit-btn', { state: 'visible', timeout: 5000 });
    check('walk-hud-visible', await page.locator('#walk-player-hp').isVisible());

    const mutedBefore = await page.locator('#walk-audio-mute-btn').getAttribute('aria-pressed');
    await page.click('#walk-audio-mute-btn');
    const mutedAfter = await page.locator('#walk-audio-mute-btn').getAttribute('aria-pressed');
    check('walk-mute-toggled', mutedBefore !== mutedAfter, { mutedBefore, mutedAfter });

    const flyBefore = await page.locator('#walk-fly-toggle').textContent();
    await page.click('#walk-fly-toggle');
    const flyAfter = await page.locator('#walk-fly-toggle').textContent();
    check('walk-fly-toggled', flyBefore !== flyAfter, { flyBefore, flyAfter });

    const lightBefore = await page.locator('#walk-lighting-btn').textContent();
    await page.click('#walk-lighting-btn');
    const lightAfter = await page.locator('#walk-lighting-btn').textContent();
    check('walk-lighting-cycled', lightBefore !== lightAfter, { lightBefore, lightAfter });

    await page.keyboard.press('KeyJ');
    await page.waitForSelector('#walk-journal-close-btn', { state: 'visible', timeout: 5000 });
    await page.click('#walk-journal-close-btn');
    await page.waitForSelector('#walk-journal-panel', { state: 'hidden', timeout: 5000 });
    check('walk-journal-opened-and-closed', true);

    await page.click('#walk-exit-btn');
    await page.waitForSelector('#walk-exit-btn', { state: 'hidden', timeout: 5000 });

    await page.evaluate(() => window.__astrolabeV2.selectNodes(['portal-35']));
    await ensureInspectorOpen(page, 'props');
    await ensureAccordionOpen(page, 'portal-link');
    await page.click('#portal-jump-stage-btn');
    await page.waitForTimeout(300);
    const jumpedStage = await page.evaluate(() => window.__astrolabeV2.getStagesSnapshot().activeStageId);
    check('portal-jump-to-depths', jumpedStage === 'stage-main', jumpedStage);

    await page.click('button[data-tool="walk"]');
    await page.waitForSelector('#walk-sim-reset-btn', { state: 'visible', timeout: 5000 });
    const simStatus = {
      triggerEnabled: await page.locator('#walk-sim-trigger-btn').isEnabled(),
      killEnabled: await page.locator('#walk-sim-kill-btn').isEnabled(),
    };
    if (simStatus.triggerEnabled) await page.click('#walk-sim-trigger-btn');
    if (simStatus.killEnabled) await page.click('#walk-sim-kill-btn');
    const simCounts = () => page.evaluate(() => {
      const { sim } = window.__astrolabeV2.renderer.walkRuntime;
      return { triggered: sim.triggeredIds.size, killed: sim.killedEncounterIds.size };
    });
    simStatus.before = await simCounts();
    await page.click('#walk-sim-reset-btn');
    await page.waitForTimeout(150);
    simStatus.after = await simCounts();
    await page.click('#walk-exit-btn');
    await page.waitForSelector('#walk-exit-btn', { state: 'hidden', timeout: 5000 });
    check('walk-sim-reset-and-exit', simStatus.before.triggered + simStatus.before.killed > 0 && simStatus.after.killed === 0 && simStatus.after.triggered < Math.max(1, simStatus.before.triggered), simStatus);
  });

  // Journey 8: Multi-target export, Artifact Preview, Texture Packs, and Live MCP Bridge
  await runJourney(8, 'Multi-target export, artifact preview, texture packs, and MCP bridge', async (check) => {
    const { page } = session;
    const targetCounts = {};
    for (const targetId of ['dfu', 'dfo', 'bunnyfall']) {
      const btn = page.locator(`button[data-target="${targetId}"]`);
      if ((await btn.count()) === 0) continue;
      await btn.click();
      await page.waitForTimeout(200);
      targetCounts[targetId] = await page.evaluate(() => window.__astrolabeV2.compileResult?.files?.length ?? 0);
    }
    check('multi-target-compiled', Object.values(targetCounts).every((n) => n > 0), targetCounts);

    await ensureInspectorOpen(page, 'files');
    await ensureAccordionOpen(page, 'target-output');
    await page.locator('button[data-artifact-path]').first().click();
    await page.waitForSelector('#artifact-preview-pre', { state: 'visible', timeout: 5000 });
    const previewLen = (await page.locator('#artifact-preview-pre').textContent() ?? '').length;
    check('artifact-preview-nonempty', previewLen > 0, previewLen);
    await page.click('#artifact-copy-btn');
    await page.click('#artifact-close-btn');
    await page.waitForSelector('#artifact-preview-modal', { state: 'hidden', timeout: 5000 });

    await page.click('#texture-pack-btn');
    await page.waitForSelector('#texture-pack-popover', { state: 'visible', timeout: 5000 });
    check('texture-pack-popover-open', true);
    await page.click('#texture-pack-btn');

    await loadSample(page);
    await page.waitForTimeout(250);
    await page.click('#agent-panel-btn');
    await page.waitForSelector('#agent-url-input', { state: 'visible', timeout: 5000 });
    await page.fill('#agent-url-input', bridge.url);
    await page.click('#agent-connect-btn');
    await page.waitForFunction(() => document.getElementById('agent-panel-btn')?.dataset.live === 'true', null, { timeout: 6000 });
    check('mcp-bridge-connected', true);

    const addRes = await agent.callTool('add_prim', {
      name: 'Gauntlet MCP Pillar',
      shape: 'cylinder',
      position: [4, 1.5, 4],
      size: [0.8, 3, 0.8],
    });
    const addedId = addRes?.nodeId ?? addRes?.id ?? null;
    await page.waitForFunction(
      () => Object.values(window.__astrolabeV2.store.activeDoc.nodes).some((n) => n.name === 'Gauntlet MCP Pillar'),
      null,
      { timeout: 6000 },
    );
    check('mcp-add-prim-live', true, addedId);

    const packed = await agent.callTool('pack_archive', {});
    const packedBytes = packed?.byteLength ?? packed?.bytes?.length ?? (typeof packed?.archiveBase64 === 'string' ? packed.archiveBase64.length : 0);
    check('mcp-pack-archive', packedBytes > 0 || packed?.schema === 'astrolabe-doc/4', packed ? Object.keys(packed) : null);

    await page.click('#agent-audit-btn');
    await page.waitForSelector('#agent-audit-result', { state: 'visible', timeout: 5000 });
    const auditText = await page.locator('#agent-audit-result').textContent();
    check('mcp-audit-ran', Boolean(auditText && auditText.trim().length > 0), auditText);

    await page.click('#agent-undo-btn');
    await page.waitForTimeout(250);
    const pillarStillPresent = await page.evaluate(() =>
      Object.values(window.__astrolabeV2.store.activeDoc.nodes).some((n) => n.name === 'Gauntlet MCP Pillar'),
    );
    check('mcp-undo-reverted', pillarStillPresent === false, pillarStillPresent);

    await page.click('#agent-connect-btn');
    await page.waitForFunction(() => document.getElementById('agent-panel-btn')?.dataset.live === 'false', null, { timeout: 5000 });
    await page.click('#agent-panel-btn');
    check('mcp-disconnected', true);
  });

  if (session) {
    sessionChecks.push(await checkSessionInvariants(session.app, session.errors, 'session-2-final'));
  }
} finally {
  if (session) await closeApp(session.app).catch(() => {});
  if (bridge) await bridge.close().catch(() => {});
  if (userData) rmSync(userData, { recursive: true, force: true });
}

const allJourneysOk = report.length === 8 && report.every((j) => j.ok);
const allSessionsOk = sessionChecks.length >= 2 && sessionChecks.every((s) => s.ok);
const summary = {
  ok: allJourneysOk && allSessionsOk,
  packagedExe: path.relative(REPO, PACKAGED_EXE).replaceAll('\\', '/'),
  journeysPassed: report.filter((j) => j.ok).length,
  journeysTotal: report.length,
  sessionChecks,
  report,
};
console.log(JSON.stringify(summary, null, 2));
if (!summary.ok) process.exit(1);
