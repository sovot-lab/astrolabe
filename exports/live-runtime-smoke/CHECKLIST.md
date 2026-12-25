# Live Runtime Smoke Checklist

Archive: `exports/live-runtime-smoke/runtime-smoke.astrolabe` (two-block dungeon: Entry Block `NBF00001.RDB` and Vault Block `NBF00002.RDB`, location ID `60290`, Daggerfall region).

Regenerate and validate from the repo root with:

```text
npx vite-node -c vitest.config.ts scripts/build-live-runtime-smoke.mjs
```

## 1. Daggerfall Unity (`AstrolabeRuntime`)

- [ ] Copy `dfu-runtime/` (`AstrolabeRuntime.dfmod.json` and `Scripts/`) into a Daggerfall Unity 1.1.1 mod project at `Assets/Game/Mods/AstrolabeRuntime/`.
- [ ] Build `AstrolabeRuntime.dfmod` in Unity (`Daggerfall Tools -> Mod Builder`) and copy it to `DaggerfallUnity_Data/StreamingAssets/Mods/`.
- [ ] Export `runtime-smoke.astrolabe` with the DFU target (`Dungeon & Scenario`), then copy `AstrolabeScripts/` and `StreamingAssets/Quests/` into `DaggerfallUnity_Data/StreamingAssets/` and enable `AstrolabeRuntime`.
- [ ] Start the exported quest from the Daggerfall Unity console (`startquest <quest ID>`, using the file name under `StreamingAssets/Quests/`).
- [ ] Enter the dungeon at `NBF00001.RDB` and confirm the player spawns at the Entry Block start marker, the entry message appears once, and the Crypt Rumble ambient sound plays.
- [ ] Pull the **Vault Lever** (`cross-lever`) in Block 0 and confirm the **Vault Gate** (`vault-gate`) in Block 1 moves even though the gate has no standalone action (verifies F02 cross-block action links in Unity).
- [ ] Enter Block 1 and confirm the **Vault Warden** follows the four-point patrol loop with custom HP and display name.
- [ ] Wait 12 seconds after first entry and confirm the delayed `onTimer` message appears once.
- [ ] Defeat the Vault Warden and confirm the `onKill` rule grants `vault-key`, completes the objective beat, and shows the victory message.
- [ ] Click the **Vault Archivist**, confirm the dialogue tree opens (with the conditional reply unlocked by `vault-key`), and complete the final beat.
- [ ] Leave the dungeon and re-enter: confirm the entry message and items do not repeat, and the defeated Vault Warden stays dead.
- [ ] Save and reload inside the dungeon: confirm completed beats, keys, timers, and dead encounter state persist.

## 2. Bunnyfall Live Load

- [ ] Export `runtime-smoke.astrolabe` with the Bunnyfall target (`Dungeon & Scenario`).
- [ ] Confirm `Iron Key Coffer` exports as `216.0` (fixed treasure pile), `Warden Spoils` exports as `199.19` (random treasure marker), and zero loot objects use archive `210`.
- [ ] Load the exported dungeon in Bunnyfall and confirm the player spawns at the Entry Block start marker.
- [ ] Walk into Block 1 and confirm both loot containers render as loot piles rather than torches or lamps.
- [ ] Confirm the Vault Warden encounter spawns and the doorway between Block 0 and Block 1 is walkable.
- [ ] Re-export in `Dungeon Only` mode and verify the encounter marker count and dropped-key warnings match expectations.

## 3. Hands-On Windows Desktop Verification

- [ ] Run `dist-installers/Astrolabe-Setup-0.1.0.exe` to install, launch Astrolabe from the installed shortcut, open `runtime-smoke.astrolabe`, and uninstall cleanly.
- [ ] Test native Open, Save, Export Folder, and Link Fork Folder dialogs, confirming **Cancel** exits quietly with zero extra dialogs and zero `"Could not link"` error toasts.
- [ ] Drag real files from File Explorer onto the viewport: `.astrolabe`, `.RDB.json`, `.RMB.json`, `.obj`, and `.glb`.
- [ ] Confirm speaker audio output works for sound picker **Preview** buttons and Walk Mode ambient sounds (`Crypt Rumble`).
- [ ] Check live feel on GPU: orbit/glide/pan camera, multi-selection and parent-child gizmo drags, Batch **Apply Offset** with child descendants, zoomed-out marker LOD, and Easy Build **Seal Ends**.
