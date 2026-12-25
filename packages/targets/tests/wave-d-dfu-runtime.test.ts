import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture } from '@astrolabe/core';
import { dfuTarget } from '@astrolabe/targets';

const REPO_ROOT = path.resolve(__dirname, '../../..');
const DFU_RUNTIME_DIR = path.join(REPO_ROOT, 'dfu-runtime');

const EXPECTED_FILES = [
  'AstrolabeRuntime.dfmod.json',
  'Scripts/AstrolabeManifestModels.cs',
  'Scripts/AstrolabePatrolController.cs',
  'Scripts/AstrolabeScriptRunner.cs',
  'Scripts/AstrolabeRuntimeMod.cs',
  'Scripts/AstrolabeEncounters.cs',
  'Scripts/AstrolabeInteraction.cs',
  'Scripts/AstrolabeZones.cs',
  'Scripts/AstrolabeQuest.cs',
  'Scripts/AstrolabeSaveData.cs',
  'README.md',
] as const;

const CS_FILES = EXPECTED_FILES.filter((rel) => rel.endsWith('.cs'));
/** The mod class is split over these partial files. */
const MOD_FILES = ['AstrolabeRuntimeMod.cs', 'AstrolabeEncounters.cs', 'AstrolabeInteraction.cs', 'AstrolabeZones.cs'];

/** Where the README tells the builder to put the folder; DFU manifests list files from the project root. */
const PROJECT_DIR = 'Assets/Game/Mods/AstrolabeRuntime/';

const FORBIDDEN_PATTERNS = [
  { label: 'System.Reflection.Emit', regex: /\bSystem\.Reflection\.Emit\b/ },
  { label: 'CodeDom', regex: /\bCodeDom\b/ },
  { label: 'CSharpCodeProvider', regex: /\bCSharpCodeProvider\b/ },
  { label: 'Process.Start', regex: /\bProcess\.Start\b/ },
  { label: 'Assembly.Load', regex: /\bAssembly\.Load\b/ },
  { label: 'eval(', regex: /\beval\s*\(/ },
  { label: 'DllImport', regex: /\bDllImport\b/ },
] as const;

describe('Wave D: static DFU companion runtime mod and inert export invariant', () => {
  it('contains every dfu-runtime file encoded with LF line endings', () => {
    for (const rel of EXPECTED_FILES) {
      const fullPath = path.join(DFU_RUNTIME_DIR, rel);
      expect(fs.existsSync(fullPath), `missing ${rel}`).toBe(true);
      const raw = fs.readFileSync(fullPath, 'utf8');
      expect(raw.length, `empty file ${rel}`).toBeGreaterThan(0);
      expect(raw.includes('\r\n'), `CRLF detected in ${rel}`).toBe(false);
    }
  });

  it('defines valid AstrolabeRuntime.dfmod.json metadata with existing script paths', () => {
    const manifestPath = path.join(DFU_RUNTIME_DIR, 'AstrolabeRuntime.dfmod.json');
    const raw = fs.readFileSync(manifestPath, 'utf8');
    const manifest = JSON.parse(raw) as {
      ModTitle?: string;
      ModVersion?: string;
      DFUnity_Version?: string;
      GUID?: string;
      ModAuthor?: string;
      ModDescription?: string;
      Files?: string[];
    };

    expect(manifest.ModTitle).toBe('AstrolabeRuntime');
    expect(manifest.ModVersion).toBe('1.0.0');
    expect(manifest.DFUnity_Version).toBe('1.1.1');
    expect(typeof manifest.GUID).toBe('string');
    expect(manifest.GUID!.length).toBeGreaterThan(8);
    expect(typeof manifest.ModAuthor).toBe('string');
    expect(manifest.ModAuthor!.length).toBeGreaterThan(0);
    expect(typeof manifest.ModDescription).toBe('string');
    expect(manifest.ModDescription!.length).toBeGreaterThan(0);
    expect(Array.isArray(manifest.Files)).toBe(true);
    expect(manifest.Files!.length).toBe(CS_FILES.length);

    for (const entry of manifest.Files!) {
      expect(entry.startsWith(PROJECT_DIR), entry).toBe(true);
      const fullPath = path.join(DFU_RUNTIME_DIR, entry.slice(PROJECT_DIR.length));
      expect(fs.existsSync(fullPath), `dfmod Files entry missing: ${entry}`).toBe(true);
    }
    for (const cs of CS_FILES) {
      expect(manifest.Files!).toContain(PROJECT_DIR + cs);
    }
  });

  it('passes static security audit and preserves fixed data-driven runtime contracts', () => {
    for (const rel of CS_FILES) {
      const source = fs.readFileSync(path.join(DFU_RUNTIME_DIR, rel), 'utf8');
      for (const pattern of FORBIDDEN_PATTERNS) {
        expect(pattern.regex.test(source), `forbidden ${pattern.label} in ${rel}`).toBe(false);
      }
    }

    const models = fs.readFileSync(path.join(DFU_RUNTIME_DIR, 'Scripts/AstrolabeManifestModels.cs'), 'utf8');
    expect(models).toContain('astrolabe-runtime/1');
    for (const dto of [
      'AstrolabeRuntimeManifest',
      'AstrolabeCustomEncountersFile',
      'AstrolabePatrolPathsFile',
      'AstrolabeScriptRulesFile',
      'AstrolabeActionLinksFile',
      'AstrolabeScaleOverridesFile',
      'AstrolabeAmbientSoundsFile',
      'AstrolabeStageLinksFile',
      'AstrolabeNpcsFile',
      'AstrolabeLiquidsFile',
      'AstrolabeAmbientZonesFile',
      'AstrolabeAmbientZone',
      'AstrolabeZoneFog',
      'AstrolabeBindingHint',
    ]) {
      expect(models, `missing DTO ${dto}`).toContain(`class ${dto}`);
    }

    const modSrc = MOD_FILES.map((f) => fs.readFileSync(path.join(DFU_RUNTIME_DIR, 'Scripts', f), 'utf8')).join('\n');
    expect(modSrc).toContain('[Invoke(StateManager.StateTypes.Start, 0)]');
    expect(modSrc).toContain('AstrolabeRuntimeConstants.ExpectedManifestFormat');
    expect(modSrc).toContain('JsonUtility.FromJson');
    expect(modSrc).toContain('PlayerEnterExit.OnTransitionDungeonInterior');
    expect(modSrc).toContain('PlayerEnterExit.OnTransitionDungeonExterior');

    const runnerSrc = fs.readFileSync(path.join(DFU_RUNTIME_DIR, 'Scripts/AstrolabeScriptRunner.cs'), 'utf8');
    for (const trigger of ['onEnter', 'onInteract', 'onKill', 'onKeyUsed', 'onTimer']) {
      expect(runnerSrc, `missing trigger ${trigger}`).toContain(`"${trigger}"`);
    }
    for (const action of ['unlock', 'activate', 'spawn', 'message', 'grantKey', 'completeBeat', 'grantItem', 'takeItem']) {
      expect(runnerSrc, `missing action ${action}`).toContain(`"${action}"`);
    }

    expect(modSrc).toContain('public GameObject FindBoundTarget(string nodeId, Vector3 position, string blockName, int modelId)');
    for (const file of ['ambient-zones.json', 'npcs.json', 'action-links.json', 'stage-links.json', 'liquids.json', 'bindings.json', 'triggers.json']) {
      expect(modSrc, `missing loader for ${file}`).toContain(`"${file}"`);
    }
    for (const handler of ['ApplyAmbientZones', 'ApplyNpcs', 'ApplyActionLinks', 'ApplyStageLinks', 'ApplyLiquids']) {
      expect(modSrc, `missing handler ${handler}`).toContain(`private void ${handler}()`);
      expect(modSrc, `handler ${handler} never called`).toContain(`${handler}();`);
    }
    // Name lookup survives only as the final fallback inside FindBoundTarget.
    expect(modSrc.match(/GameObject\.Find\(/g)?.length ?? 0).toBe(1);
    const resolver = modSrc.slice(modSrc.indexOf('public GameObject FindBoundTarget(string nodeId, Vector3 position, bool hasPosition'));
    const explicitAt = resolver.indexOf('boundTargets.TryGetValue');
    const proximityAt = resolver.indexOf('BindingToleranceMeters');
    const nameAt = resolver.indexOf('GameObject.Find(');
    expect(explicitAt).toBeGreaterThan(0);
    expect(proximityAt).toBeGreaterThan(explicitAt);
    expect(nameAt).toBeGreaterThan(proximityAt);
    for (const field of ['delaySec', 'blockName', 'modelId', 'targetBlockName', 'targetModelId']) {
      expect(models, `missing binding field ${field}`).toContain(field);
    }

    expect(runnerSrc).toContain('elapsedSeconds < rule.delaySec');
    expect(runnerSrc).toContain('SanitizeDelay');

    const patrolSrc = fs.readFileSync(path.join(DFU_RUNTIME_DIR, 'Scripts/AstrolabePatrolController.cs'), 'utf8');
    expect(patrolSrc).toContain('MonoBehaviour');
    expect(patrolSrc).toContain('speed');
    expect(patrolSrc).toContain('waitSec');
    expect(patrolSrc).toContain('loop');
  });

  it('defines the P1.4 item requirement DTO and runtime matcher without forbidden APIs', () => {
    const models = fs.readFileSync(path.join(DFU_RUNTIME_DIR, 'Scripts/AstrolabeManifestModels.cs'), 'utf8');
    const runnerSrc = fs.readFileSync(path.join(DFU_RUNTIME_DIR, 'Scripts/AstrolabeScriptRunner.cs'), 'utf8');
    for (const [rel, src] of [['AstrolabeManifestModels.cs', models], ['AstrolabeScriptRunner.cs', runnerSrc]] as const) {
      expect(src.includes('\r'), `CR detected in ${rel}`).toBe(false);
      for (const pattern of FORBIDDEN_PATTERNS) {
        expect(pattern.regex.test(src), `forbidden ${pattern.label} in ${rel}`).toBe(false);
      }
    }

    const dto = models.slice(models.indexOf('public class AstrolabeItemRequirement'));
    expect(dto.length).toBeLessThan(models.length);
    for (const field of ['matchMode', 'itemId', 'itemGroup', 'templateId', 'familyId', 'material', 'allowEnchanted', 'allowQuestItems', 'consume', 'count', 'label']) {
      expect(dto, `missing item field ${field}`).toMatch(new RegExp(`public (string|int|bool) ${field}\\b`));
    }
    expect(dto).toContain('public bool allowDamaged = true;');
    expect(dto).toContain('public bool consume = true;');
    expect(models).toMatch(/AstrolabeItemRequirement itemRequirement;/);
    expect(models).toMatch(/AstrolabeItemRequirement itemSpec;/);
    for (const mode of ['exact', 'template', 'family']) {
      expect(dto, `IsActive misses ${mode}`).toContain(`"${mode}"`);
      expect(runnerSrc, `matcher misses ${mode}`).toContain(`case "${mode}":`);
    }

    for (const action of ['grantItem', 'takeItem']) {
      expect(runnerSrc, `missing action ${action}`).toContain(`"${action}"`);
      expect(runnerSrc, `missing dispatch for ${action}`).toContain(`case "${action}":`);
    }
    expect(runnerSrc).toContain('{ "western-sword", new int[] { 116, 118, 119, 120, 122 } }');
    expect(runnerSrc).toContain('{ "all-swords", new int[] { 116, 117, 118, 119, 120, 121, 122, 123 } }');
    expect(runnerSrc).toContain('if (!req.allowEnchanted && item.IsEnchanted)');
    expect(runnerSrc).toContain('if (!req.allowQuestItems && item.IsQuestItem)');
    expect(runnerSrc).toContain('if (!req.allowDamaged && item.currentCondition < item.maxCondition)');
    expect(runnerSrc).toContain('item.nativeMaterialValue == req.material');
    expect(runnerSrc).toContain('ItemBuilder.CreateWeapon((Weapons)templateId, (WeaponMaterialTypes)material)');
    expect(runnerSrc).toContain('items.RemoveItem(matched)');
    expect(runnerSrc).toMatch(/Mathf\.Clamp\(spec\.count, 1, MaxItemCount\)/);
    expect(runnerSrc).toContain('Mathf.Min(spec.count, MaxGrantPerAction)');
  });

  it('emits zero .cs files from dfuTarget.compile on a scenario-rich fixture', async () => {
    const doc = createTwoRoomCryptFixture();
    const hostId = 'room-b-shrine';

    doc.nodes['wave-d-npc'] = {
      id: 'wave-d-npc',
      parentId: hostId,
      name: 'Reliquary Keeper',
      kind: 'flat',
      t: [28, 0, 12],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        {
          kind: 'flat',
          textureArchive: 184,
          textureRecord: 1,
          npcProfile: {
            name: 'Keeper Sereth',
            lines: ['Mind the brass seal.', 'The crypt stirs below.'],
            routeNodeId: 'wave-d-patrol',
          },
        },
      ],
    };
    doc.children[hostId]!.push('wave-d-npc');

    doc.nodes['wave-d-patrol'] = {
      id: 'wave-d-patrol',
      parentId: hostId,
      name: 'Keeper Patrol',
      kind: 'waypoint',
      t: [28, 0, 12],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        {
          kind: 'waypointPath',
          points: [[28, 0, 12], [32, 0, 12], [32, 0, 16]],
          loop: true,
          waitSec: 1.5,
          speed: 2.2,
        },
      ],
    };
    doc.children[hostId]!.push('wave-d-patrol');

    doc.nodes['wave-d-ambient'] = {
      id: 'wave-d-ambient',
      parentId: hostId,
      name: 'Crypt Brazier Hum',
      kind: 'sound',
      t: [30, 1, 14],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        {
          kind: 'ambientSound',
          soundIndex: 31,
          soundName: 'AmbientBrazier',
          radius: 14,
          volume: 0.6,
          loop: true,
        },
      ],
    };
    doc.children[hostId]!.push('wave-d-ambient');

    const ruleNode = Object.values(doc.nodes).find((n) => n.components.some((c) => c.kind === 'scriptRule'));
    if (ruleNode) {
      const rule = ruleNode.components.find((c) => c.kind === 'scriptRule');
      if (rule && rule.kind === 'scriptRule') {
        rule.targetScripts = {
          dfu: 'public class ShouldRemainInert { public void NeverRun() {} }',
        };
      }
    }

    const result = await dfuTarget.compile(doc);
    expect(result.summary.zeroSilentDrops).toBe(true);
    expect(result.files.length).toBeGreaterThan(0);

    const csFiles = result.files.filter((f) => f.path.toLowerCase().endsWith('.cs'));
    expect(csFiles, `unexpected .cs output: ${csFiles.map((f) => f.path).join(', ')}`).toEqual([]);

    const sidecar = (name: string) => {
      const file = result.files.find((f) => f.path === `AstrolabeScripts/${name}`);
      expect(file, `missing ${name}`).toBeDefined();
      const text = new TextDecoder().decode(file!.bytes);
      return JSON.parse(text) as Record<string, Array<Record<string, unknown>>>;
    };
    const npc = sidecar('npcs.json').npcs!.find((n) => n.nodeId === 'wave-d-npc')!;
    expect(npc.position).toEqual([28, 0, 12]);
    expect(npc.textureArchive).toBe(184);
    expect(npc.textureRecord).toBe(1);
    expect(typeof npc.blockName).toBe('string');
    const sound = sidecar('ambient-sounds.json').ambientSounds!.find((s) => s.nodeId === 'wave-d-ambient')!;
    expect(sound.position).toEqual([30, 1, 14]);
    const patrol = sidecar('patrol-paths.json').patrols!.find((p) => p.nodeId === 'wave-d-patrol')!;
    expect(patrol.position).toEqual([28, 0, 12]);
  });
});
