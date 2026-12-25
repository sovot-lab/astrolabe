<div align="center">

<img src="packages/desktop/build/icon.png" width="88" height="88" alt="Astrolabe" />

<h1>Astrolabe</h1>

<p>3D dungeon, overworld, and scenario editor for Daggerfall engines.</p>

<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-4d6b53?style=flat-square" alt="License: AGPL-3.0-only" /></a>
  <a href="#getting-started"><img src="https://img.shields.io/badge/platform-Windows%20x64-4b5563?style=flat-square" alt="Platform: Windows x64" /></a>
  <a href="#getting-started"><img src="https://img.shields.io/badge/version-0.1.0-8a6f47?style=flat-square" alt="Version: 0.1.0" /></a>
</p>

<p>
  <a href="#getting-started">Getting started</a> &middot;
  <a href="#using-astrolabe">Guide</a> &middot;
  <a href="#exporting">Exporting</a> &middot;
  <a href="#building-from-source">Building from source</a> &middot;
  <a href="#code-signing-and-privacy-policy">Code signing</a>
</p>

<img src="docs/images/hero-studio.png" width="100%" alt="Astrolabe open on the three-layer Ashveil Depths dungeon with the Encounter Inspector showing Lord Vaelen" />

</div>

Astrolabe is a desktop editor for Daggerfall Unity, Daggerfall Online, Bunnyfall, and Tamriel Unbound. It also ships a 94-tool stdio MCP server so agents can edit open scenes over a local WebSocket connection.

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/gallery-dungeon-slice.png" alt="Layer 2 cutaway slice showing patrol chevrons, a vault lever, and a treasury chest" /><br />
      <strong>Dungeon cutaway</strong><br />
      Slice stacked floors to inspect patrol paths and lever links without roof clutter.
    </td>
    <td width="50%" align="center">
      <img src="docs/images/gallery-overworld.png" alt="Classic Daggerfall MAGEAA07.RMB village exterior surrounded by hills under a clear sky" /><br />
      <strong>Overworld and terrain</strong><br />
      Open classic RMB blocks with surrounding hills, or sculpt new land parcels and roads.
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/gallery-walk-mode.png" alt="First-person walk mode looking down a torchlit stone corridor toward a ramp" /><br />
      <strong>First-person walk mode</strong><br />
      Test torchlight, combat, keys, dialogue, spatial audio, and quest beats inside the viewport.
    </td>
    <td width="50%" align="center">
      <img src="docs/images/gallery-flow-graph.png" alt="Scenario and Action Flow Graph showing 20 nodes, 13 edges, and zero warnings" /><br />
      <strong>Scenario flow graph</strong><br />
      Inspect and wire triggers, scripts, encounters, portals, and dead-end warnings.
    </td>
  </tr>
</table>

## Getting started

Run `Astrolabe-Setup-0.1.0.exe` from the Releases page on Windows x64, or build from source below. The installer is not yet code-signed, so Windows SmartScreen may warn on first run until SignPath Foundation signing is active.

Astrolabe opens on an empty dungeon grid titled `Untitled Dungeon`. If your previous session had unsaved changes, a recovery bar lets you restore them. Click the **Astrolabe** button in the top bar to open the Start Screen and switch to another starting point:

- New Blank Dungeon starts an empty stage with zero nodes.
- Open Two-Room Crypt Showcase loads the built-in two-room sample dungeon and scenario.
- Open .astrolabe Project opens a saved `astrolabe-doc/4` archive from disk.
- Browse Classic RDB / RMB opens classic Daggerfall dungeons and blocks once `ARENA2` is linked.

The app works without game files using procedural fallback meshes. Linking a classic Daggerfall `ARENA2` folder loads the original blocks, models, textures, and audio.

## ARENA2 and game forks

Astrolabe never writes to your game files. On desktop startup, it runs bounded, read-only scans for local installs.

For `ARENA2`, it checks the remembered folder, `ASTROLABE_ARENA2`, Daggerfall Unity `settings.ini` (`MyDaggerfallPath`), Steam `libraryfolders.vdf`, standard drive install paths, and linked fork hints.

For Bunnyfall, it checks the remembered folder, `ASTROLABE_BUNNYFALL_DIR`, user and `Games` folders, one wrapper directory level, and the direct sibling folder of `ARENA2`. Sibling matches require a Bunnyfall folder name or an `astrolabe-fork.json` manifest. Removing Bunnyfall from the top bar stays dismissed across restarts until you click Auto-Detect again.

Click Auto-Detect in the onboarding banner, the `+` fork menu, or the Stage Inspector to re-scan at any time. You can also pick folders manually through the top-bar `ARENA2` button and `+` fork menu. Set `ASTROLABE_DISABLE_AUTODETECT=1` to skip all automatic scans and file reads.

Auto-detection grants read-only access only. Fork terrain workers and compiler hooks never run until you approve them in the Trust and Run dialog.

Use the top-bar Textures menu to switch between `fork-default`, `classic`, and `custom` texture packs.

## Using Astrolabe

### Viewport and visibility

Orbit, pan, and zoom in the WebGL2 viewport. Left-click geometry or markers to focus them, or use the View Cube and Fit button to reframe.

Use the cutaway slice plane and block soloing to isolate one level inside a multi-floor dungeon. Cycle overlapping markers with `[` and `]`. The View controls switch marker silhouettes or frameless glyphs across four palettes, including an Okabe-Ito colorblind-safe option, plus High Contrast and Reduced Motion toggles.

![Viewport cutaway slice with the overlay layers, marker style, palette, and accessibility popover open](docs/images/using-viewport.png)

### Building spaces

Turn on Easy Build from the bottom dock for snapped piece placement and preview ghosts. Use Select, Move, Rotate, and Scale tools, and switch sub-selection between Whole Object, Edit Linked, and Select Face to paint individual faces.

Select multiple nodes to align, snap to ground, mirror, or offset parents without drifting their children. Click `+ Stage` in the top bar to add dungeons, outdoor parcels, interior shells, and pocket skyboxes. Link stages with `portalLink` doorways (`Portal` arches or `Warp` pads) and link rooms on one map with `0x0E` teleporters.

On outdoor stages, sculpt terrain height, bake road splines with foundation skirts, place liquid planes, and define ambient sound zones. Flooded classic blocks where `waterLevel` is not `10000` load with water planes in place.

![Easy Build piece shelf open over the two-room sample dungeon with the Classic Doorway Stitcher visible in the Inspector](docs/images/using-building.png)

### Classic Daggerfall files

Once `ARENA2` is linked, browse classic dungeons, RDB blocks, and RMB blocks in the Library drawer. Import loose `.RDB.json` and `.RMB.json` WorldData files as new projects or insert them into the active stage from the Library, by dropping them onto the viewport, or over MCP. Imported `.RMB.json` blocks keep their interiors, people, and ground data when exported back out.

Untouched classic blocks stay lossless through `classicPin`. You can override, hide, or revert individual entries from the Inspector. The Inspector also decodes classic `199.*` markers and promotes `199.12`, `199.15`, `199.16`, `199.19`, `199.11`, and `199.18` flats into editable `encounter`, `loot`, or `scenarioBeat` nodes.

Edit dungeon texture tables live with presets, Location-ID seeds, or the 6-slot archive picker under Tex Table in the View drawer and Grid metadata panel. Save and stamp reusable sub-graph templates from the Kits tab.

![Privateer's Hold classic hall sliced open with a 199.16 marker selected, showing Promote to Encounter and Classic Override controls](docs/images/using-classic.png)

### Scenarios and walk mode

Toggle between Dungeon and Scenario modes in the top bar to show or hide beats, script rules, and stage portals. Author `actionLink` chains with live translation and rotation previews, triggers, repeating traps, patrol routes, and conditional or delayed script rules.

Build branching NPC dialogue trees with key and item checks. Item rules can require one exact item or any matching item type. Open the Flow graph to inspect and wire triggers, levers, doors, encounters, and beats.

Click Walk to test movement, swimming, torchlight flicker, combat, keys, dialogue, spatial audio, and the Quest Journal (`J`). Press `N` to toggle fly mode, and click Reset Sim to clear runtime state.

![Layer 2 dungeon slice showing a lever-to-door action chain arrow, patrol chevrons, beat marker, and Inspector chain settings](docs/images/using-scenarios.png)

<a id="exporting"></a>

## Exporting and MCP

Press `Ctrl+S` or click Save to write a multi-stage `.astrolabe` archive (`astrolabe-doc/4`) with embedded binary assets and deterministic JSON hashing.

Pick a target in the top bar: DFU, DFO, Bunnyfall, or any custom fork configured with `astrolabe-fork.json`. The compatibility lens flags native, adapted, unsupported, and runtime-required items. Review generated output in Artifact Preview and click Export to write the pack.

For Daggerfall Unity, install the static companion mod in `dfu-runtime/` (`AstrolabeRuntime`) once. Astrolabe writes JSON sidecars under `AstrolabeScripts/` and quests under `StreamingAssets/Quests/`. It never generates per-dungeon `.cs` scripts.

Start the stdio MCP server with:

```sh
npm run mcp:v2
```

Open the top-bar Agent panel and connect to the loopback WebSocket bridge to sync MCP edits into the open viewport with undo history preserved. The server exposes 94 tools for querying, authoring, classic import, multi-stage edits, kits, road splines, batch layout, and target builds. `packages/mcp/tests/p2-1-mcp-parity.test.ts` checks that count.

---

<a id="building-from-source"></a>
<details>
<summary><strong>Building from source</strong></summary>

### Requirements

- Node.js 22 LTS or newer with npm.
- Windows x64 to build or run the NSIS installer.
- Optional local Daggerfall `ARENA2` folder with `BLOCKS.BSA`, `ARCH3D.BSA`, `MAPS.BSA`, and `TEXTURE.xxx` files.
- Optional local checkouts of Daggerfall Unity, Daggerfall Online, Bunnyfall, or Tamriel Unbound for fork terrain and texture packs.

### Run from source

```sh
npm install
npm start
```

`npm start` builds the client with Vite and opens Electron. Use `npm run dev:browser` to run Vite in a browser without Electron.

### Build the Windows installer

```sh
npm run dist:win
```

This builds all workspace packages and writes `dist-installers/Astrolabe-Setup-0.1.0.exe`. It packs `LICENSE`, `NOTICE`, the app icon, and `packages/desktop/src/forkTerrainWorker.mjs` unpacked so Node worker threads can load it.

</details>

<details>
<summary><strong>Scripts and verification</strong></summary>

Install Playwright Chromium once if you want to run `npm run icon:check` (`npx playwright install chromium`).

```sh
npm run icon:check
npm run build
npm test
```

Tests live under `packages/**/tests/**/*.test.ts`. Tests that need `ARENA2` or fork checkouts skip when those paths are not set.

To enable local corpus tests and desktop smoke checks, copy `.env.example` to `.env.local` and set `ASTROLABE_ARENA2`. You can also set `ASTROLABE_BUNNYFALL_DIR`, `ASTROLABE_DFO_DIR`, `ASTROLABE_DFU_QUESTS`, and `ASTROLABE_SHOTS_DIR`. `.env.local` is ignored by git.

| Script | Action |
| --- | --- |
| `npm run typecheck` | Run `tsc -b` across all seven packages. |
| `npm run build` | Typecheck and build the client and MCP CLI. |
| `npm run test` | Run the Vitest suite. |
| `npm run smoke:studio` | Build the client and run the live Electron smoke check with `ASTROLABE_ARENA2`. |
| `npm run smoke:gauntlet` | Run the 8-journey gauntlet against `dist-installers/win-unpacked/Astrolabe.exe`. |
| `npm run mcp:v2` | Build and launch `packages/mcp/dist/cli.js`. |
| `npm run icon:check` | Compare rendered app icons against source assets. |
| `npm run dist:win` | Build all packages and pack the Windows NSIS installer. |

To recount packages, test files, and MCP tools, inspect `packages/`, run `find packages -name '*.test.ts'`, and run `npm test -- packages/mcp/tests/p2-1-mcp-parity.test.ts`.

</details>

<details>
<summary><strong>Workspace layout</strong></summary>

The monorepo has seven workspace packages plus the Daggerfall Unity companion mod.

| Path | Role |
| --- | --- |
| `packages/core` | Document schema (`astrolabe-doc/4`), math, transforms, archives, `ProjectStore`, and BSA/RDB/RMB/SND readers. |
| `packages/spatial` | BVH raycasting, multi-floor queries, portal extraction, modular snapping, terrain tools, classic `199.*` decoding, texture tables, and WorldData JSON import. |
| `packages/simulation` | Headless walk-mode engine for locomotion, combat, locks, item matching, scripts, ambient zones, liquids, `0x0E` teleporters, and stage portals. |
| `packages/targets` | Compilers and conservation-ledger checks for Bunnyfall, Daggerfall Unity, Daggerfall Online, and Tamriel Unbound. |
| `packages/mcp` | Stdio MCP server with 94 tools, agent engine, and authenticated WebSocket live bridge. |
| `packages/client` | Vite and WebGL2 studio UI, gizmos, overlays, audio mixer, and panels. |
| `packages/desktop` | Electron main and preload scripts, trust store, fork detection, terrain worker, and `electron-builder` config. |
| `dfu-runtime` | Static C# Daggerfall Unity mod that reads inert `AstrolabeScripts/` JSON sidecars. |

</details>

## Code signing and privacy policy

Free code signing provided by [SignPath.io](https://signpath.io), certificate by [SignPath Foundation](https://signpath.org).

Official Windows executables (`Astrolabe.exe` and `Astrolabe-Setup-*.exe`) are built only from this public repository by `.github/workflows/release.yml` on GitHub Actions. Committers, reviewers, and signing approvers are the repository maintainers (`sovot-lab` on GitHub), protected by multi-factor authentication.

Astrolabe runs offline-first and collects no telemetry, analytics, crash reports, or personal data. The desktop shell blocks all non-loopback network requests in `packages/desktop/src/policy.cjs`. It opens `ARENA2` and fork folders read-only and only runs fork terrain or compiler hooks after you approve them in the Trust and Run dialog.

## License

Astrolabe and `dfu-runtime` use the GNU Affero General Public License v3.0 (`AGPL-3.0-only`). See `LICENSE` for the full terms and `NOTICE` for copyright and dependency attributions. The UI uses operating-system fonts rather than bundled font files.
