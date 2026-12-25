import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = join(__dirname, '..', '..', '..', 'dfu-runtime', 'Scripts');
const read = (name: string) => readFileSync(join(dir, name), 'utf8');
const modFiles = ['AstrolabeRuntimeMod.cs', 'AstrolabeEncounters.cs', 'AstrolabeInteraction.cs', 'AstrolabeZones.cs'];
const files = [...modFiles, 'AstrolabeScriptRunner.cs', 'AstrolabePatrolController.cs', 'AstrolabeManifestModels.cs', 'AstrolabeSaveData.cs'];
/** The mod class is split over several partial files. */
const readMod = () => modFiles.map(read).join('\n');

/** Removes comments and string or char literals so bracket counting sees code only. */
function stripLiterals(src: string): string {
  let out = '';
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    const n = src[i + 1];
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') i++; out += '\n'; continue; }
    if (c === '/' && n === '*') { i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++; i++; continue; }
    if (c === '@' && n === '"') { i += 2; while (i < src.length && !(src[i] === '"' && src[i + 1] !== '"')) i += src[i] === '"' ? 2 : 1; continue; }
    if (c === '"' || c === "'") {
      i++;
      while (i < src.length && src[i] !== c) i += src[i] === '\\' ? 2 : 1;
      continue;
    }
    out += c;
  }
  return out;
}

describe('C-P1-23..27 and C-P2-22 dfu-runtime sources', () => {
  for (const f of files) {
    it(`${f} has balanced braces, parens, and brackets`, () => {
      const code = stripLiterals(read(f));
      const stack: string[] = [];
      const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
      for (const c of code) {
        if ('([{'.includes(c)) stack.push(c);
        else if (c in pairs) expect(stack.pop()).toBe(pairs[c]);
      }
      expect(stack).toEqual([]);
    });
  }

  it('C-P1-23 matches the entered dungeon against the manifest before activating sidecars', () => {
    const src = readMod();
    const enter = src.slice(src.indexOf('private void HandleDungeonEnter'), src.indexOf('private void HandleDungeonExit'));
    expect(enter).toContain('MatchesManifestDungeon');
    expect(enter.indexOf('MatchesManifestDungeon')).toBeLessThan(enter.indexOf('ApplyScaleOverrides'));
    expect(src).toContain('Summary.LocationName');
    expect(src).toContain('manifest.stageName');
  });

  it('C-P1-24 raises onInteract and onKill and reports onKeyUsed as unsupported', () => {
    const src = readMod();
    expect(src).toContain('RaiseEvent("onInteract"');
    expect(src).toContain('RaiseEvent("onKill"');
    expect(src).not.toContain('RegisterCustomActivation');
    expect(src).toContain('InputManager.Actions.ActivateCenterObject');
    expect(src).toContain('Physics.Raycast(ray, out hit, PlayerActivate.DefaultActivationDistance');
    expect(src).toContain('.OnDeath +=');
    expect(src).toMatch(/LogUnsupportedOnce\("onKeyUsed"/);
    expect(src).toMatch(/ShowNpcLines\(nodeId, questSpeaks\);/);
  });

  it('C-P1-25 spawns a real Daggerfall enemy', () => {
    const src = readMod();
    expect(src).toContain('GameObjectHelper.CreateEnemy');
    expect(src).not.toContain('Spawn requested at');
  });

  it('C-P1-26 timer key includes the rule index', () => {
    const src = read('AstrolabeScriptRunner.cs');
    const fn = src.slice(src.indexOf('private static string TimerKey'));
    expect(fn.slice(0, fn.indexOf('}'))).toMatch(/\+ "#" \+ index/);
  });

  it('C-P1-27 non-looping patrols reverse direction at the ends', () => {
    const src = read('AstrolabePatrolController.cs');
    expect(src).toContain('direction = -direction');
    expect(src).not.toMatch(/reachedEnd = true;\s*\}\s*return;/);
    const advance = src.slice(src.indexOf('private void AdvanceIndex'));
    expect(advance).toContain('waitRemaining = waitSec');
  });

  it('C-P2-22 pads texture tokens, settles timer hints once, and converts patrol points to world space', () => {
    const mod = readMod();
    expect(mod).toContain('textureArchive.ToString("000")');
    expect(mod).toContain('PatrolWorldPoints(pathData.parsedPoints)');
    expect(mod).toMatch(/world\[i\] = LocalToWorld\(local\[i\]\)/);
    const runner = read('AstrolabeScriptRunner.cs');
    expect(runner).toContain('unmetTimerHints.Add(hintOnceKey)');
  });

  it('P1 looks sounds up by record id, which differs from the DFU sound index', () => {
    const src = readMod();
    expect(src).toContain('SoundReader.GetAudioClip((uint)soundId)');
    expect(src).not.toContain('(SoundClips)');
  });

  it('P1 binds encounters to live foes and never to the hidden marker sprite', () => {
    const src = readMod();
    expect(src).toContain('GetComponentsInChildren<DaggerfallEnemy>(true)');
    const resolver = src.slice(src.indexOf('public GameObject FindBoundTarget(string nodeId, Vector3 position, bool hasPosition'));
    expect(resolver.indexOf('encounterIds.Contains(nodeId)')).toBeLessThan(resolver.indexOf('FindNearest('));
  });

  it('P1 leaves the dungeon on every kind of exit and keeps progress in the save', () => {
    const src = readMod();
    for (const hook of ['PlayerEnterExit.OnTransitionInterior', 'SaveLoadManager.OnStartLoad', 'SaveLoadManager.OnLoad', 'StartGameBehaviour.OnNewGame']) {
      expect(src).toContain(`${hook} +=`);
      expect(src).toContain(`${hook} -=`);
    }
    expect(src).toContain('mod.SaveDataInterface = new AstrolabeSaveInterface');
    const off = src.slice(src.indexOf('private void Deactivate()'), src.indexOf('private void ApplyScaleOverrides()'));
    expect(off).not.toContain('ResetState');
  });

  it('P2 leaves outdoor fog alone when the player has left the dungeon', () => {
    const src = readMod();
    const restore = src.slice(src.indexOf('private void RestoreFog()'));
    expect(restore.indexOf('IsPlayerInsideDungeon')).toBeGreaterThan(0);
    expect(restore.indexOf('IsPlayerInsideDungeon')).toBeLessThan(restore.indexOf('RenderSettings.fogColor = savedFogColor'));
  });

  it('P2 takes a spare item first and unequips a worn one before removing it', () => {
    const src = read('AstrolabeScriptRunner.cs');
    const take = src.slice(src.indexOf('private static int TakeMatches('));
    expect(take.indexOf('Unequip(matched)')).toBeLessThan(take.indexOf('items.RemoveItem(matched)'));
    expect(src).toContain('item.IsEquipped ? matches.Count : spares++');
  });

  it('P1 scales only the authored model', () => {
    const src = readMod();
    const scale = src.slice(src.indexOf('private void ApplyScaleOverrides()'), src.indexOf('private void SpawnAmbientSounds()'));
    expect(scale).toMatch(/BindingToleranceMeters, 0f\)/);
    expect(scale).not.toContain('FindBoundTarget(');
  });
});
