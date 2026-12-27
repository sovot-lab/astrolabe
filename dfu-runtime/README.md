# AstrolabeRuntime (Daggerfall Unity Companion Mod)

`AstrolabeRuntime` is a single static, auditable C# companion mod for Daggerfall Unity 1.1.1. It reads the inert JSON sidecars written under `AstrolabeScripts/` by Astrolabe's DFU export target.

## Security Model

Exported dungeons from Astrolabe remain strictly inert JSON and data files. Astrolabe never generates arbitrary per-dungeon `.cs` source files, never compiles code at runtime, and never runs external processes.

This mod enforces that contract by design:

- `AstrolabeRuntimeMod.cs` validates `format == "astrolabe-runtime/1"` in `AstrolabeScripts/manifest.json` before loading any sidecar file.
- `AstrolabeScriptRunner.cs` interprets only a fixed allowlist of five trigger events and eight actions (including `grantItem` and `takeItem`). Any unknown trigger or action is logged and ignored. Rules may carry an inert `itemRequirement` (`exact`, `template`, or `family`) that is matched against the player inventory, honoring `allowEnchanted`, `allowDamaged`, `allowQuestItems`, `count`, and `consume`.
- Any `inertTargetScript` text carried inside `script-rules.json` is preserved purely as data and is never compiled, evaluated, or executed.
- The C# source avoids `System.Reflection.Emit`, `CodeDom`, `CSharpCodeProvider`, `Process.Start`, `Assembly.Load`, `eval(`, and `DllImport`.

## Supported Triggers and Actions

| Kind | Allowed values |
| --- | --- |
| Triggers | `onEnter`, `onInteract`, `onKill`, `onKeyUsed`, `onTimer` |
| Actions | `unlock`, `activate`, `spawn`, `message`, `grantKey`, `completeBeat`, `grantItem`, `takeItem` |

## Sidecar Files Read

- `AstrolabeScripts/manifest.json` (`format: "astrolabe-runtime/1"`)
- `AstrolabeScripts/custom-encounters.json`
- `AstrolabeScripts/patrol-paths.json`
- `AstrolabeScripts/script-rules.json`
- `AstrolabeScripts/action-links.json`
- `AstrolabeScripts/scale-overrides.json`
- `AstrolabeScripts/ambient-sounds.json`
- `AstrolabeScripts/stage-links.json`
- `AstrolabeScripts/npcs.json`
- `AstrolabeScripts/liquids.json`
- `AstrolabeScripts/ambient-zones.json`
- `AstrolabeScripts/bindings.json`
- `AstrolabeScripts/triggers.json`

Multi-stage exports write the entry stage at the root and each other stage under `Stages/<slug>/AstrolabeScripts/`, listed in `AstrolabeScripts/stages.json`. Install the folder for the stage being played.

## Target Binding

Every sidecar entry carries binding fields (`position`, `blockName`, `modelId`, `textureArchive`, `textureRecord`), and `bindings.json` carries them for every node that a rule, trigger, or NPC line names. `FindBoundTarget(nodeId, position, blockName, modelId)` resolves a node in this order: the explicit nodeId map, then the nearest object inside the named RDB block whose model or billboard identity matches within 1.5 m, then any single object within 0.35 m, and only then a GameObject name match.

- Encounters bind to the live foes near their markers, by enemy id. In a loaded game they bind by save id, because foes move.
- Daggerfall Unity merges plain models into one mesh. A click near the authored position of such a node still counts as a click on it.
- A scaled model is exported as a separate object, so only that model is scaled.

## What the Mod Applies

- **Triggers:** each volume tests the player's feet with Walk Mode's tolerances, runs its message, trap, door, or portal action, and raises `onEnter` for rules that name it.
- **Encounters:** HP, damage, name, patrol route, and key drop. `onKill` fires when the last foe of the encounter dies. An encounter that a rule spawns stays hidden until then. A killed encounter stays dead on later visits unless it has respawn on. Damage applies to monsters only; human foes hit with their weapon or bare hands.
- **Quest:** the exported quest takes place in this dungeon. The mod adds the dungeon to Daggerfall Unity's places table, counts kills of the authored foes for the quest, passes on clicks on authored people, and removes the extra copies that Daggerfall Unity places. Start the quest with the console command `startquest <quest ID>`; the ID is the file name under `StreamingAssets/Quests/`.
- **Dialogue:** an NPC with a dialogue tree shows its text and then its replies, with their conditions, trades, keys, and beats. If Daggerfall Unity opens its own talk window for that NPC, the tree starts when the window closes.
- **Ambient zones:** fog, a looping sound, and music. A music track must be a Daggerfall Unity song name, such as `song_02`; other tracks are logged and not played.
- **Scenario progress:** keys, beats, kills, timers, and fired rules are stored in each save and kept when the player leaves and returns. Each `onEnter` rule runs once per place. Each `onTimer` rule waits for its own `delaySec` after the first entry.

## What the Mod Ignores

These exported values have no effect in the game:

- **Encounters:** level tier, behavior, aggro radius, gold drops, and custom tags.
- **NPCs:** height.
- **Liquids:** damage element, texture flow, underwater fog color, and the swimmable setting.
- **Ambient zones:** the blend band at the edge and the setting that keeps fog off the sky.
- **Portals:** kind, building index, and the two-way setting. A portal only shows its destination, because the game loads one stage as one dungeon.
- **Triggers:** action axis and flags.

`onKeyUsed` rules cannot fire, because Daggerfall Unity has no event for using a scenario key.

## Build and Install

1. Copy the contents of `dfu-runtime/` (`AstrolabeRuntime.dfmod.json` and `Scripts/`) into a Daggerfall Unity 1.1.1 mod project folder at `Assets/Game/Mods/AstrolabeRuntime/`.
2. Open the Daggerfall Unity Mod Builder window in Unity (`Daggerfall Tools -> Mod Builder`), select `AstrolabeRuntime`, and build `AstrolabeRuntime.dfmod`.
3. Place the built `AstrolabeRuntime.dfmod` in `DaggerfallUnity_Data/StreamingAssets/Mods/`.
4. Copy the exported dungeon's `AstrolabeScripts/` folder into `DaggerfallUnity_Data/StreamingAssets/AstrolabeScripts/` (or alongside the mod directory).
5. Enable `AstrolabeRuntime` in the Daggerfall Unity Mods menu.

## License

`AstrolabeRuntime` is licensed under the **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)**. See `LICENSE` and `NOTICE` in the repository root for the full terms.
