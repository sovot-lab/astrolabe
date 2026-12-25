import { CLASSIC_SOUND_ID_MAX, listNamedSounds, lookupSoundName, type Vec3 } from '@astrolabe/core';
import { HEX_COLOR_RE } from './toolValidation.ts';
import type { AuthoringToolHost } from './authoringToolHost.ts';

const LIGHT_RADIUS_MIN_M = 1;
const LIGHT_RADIUS_MAX_M = 36;
const SOUND_RADIUS_MIN_M = 1;
const SOUND_RADIUS_MAX_M = 120;
const SOUND_RADIUS_DEFAULT_M = 14;
const SOUND_VOLUME_DEFAULT = 0.75;

export const LIGHT_SOUND_TOOL_NAMES = new Set<string>([
  'add_light',
  'list_sounds',
  'add_ambient_sound',
]);

/** Executes light and ambient sound authoring MCP tools. */
export async function runLightSoundTool(
  host: AuthoringToolHost,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (name) {
      case 'add_light': {
        const t = host.requireVec3(args.t, 't');
        const parentId = typeof args.parentId === 'string' && args.parentId ? host.getNode(args.parentId).id : null;
        const radius = args.radius === undefined
          ? 9
          : typeof args.radius === 'number' && Number.isFinite(args.radius) && args.radius > 0
            ? Math.max(LIGHT_RADIUS_MIN_M, Math.min(LIGHT_RADIUS_MAX_M, args.radius))
            : 9;
        let color = '#ffa84c';
        if (args.color !== undefined) {
          if (typeof args.color !== 'string') {
            throw new Error('light color must be a hex string such as #ffa84c');
          }
          const trimmed = args.color.trim();
          if (trimmed) {
            if (!HEX_COLOR_RE.test(trimmed)) {
              throw new Error(`Invalid light color '${trimmed}'; expected hex string like #ffa84c or #fa4`);
            }
            color = trimmed;
          }
        }
        const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : 'Torch Brazier';
        const id = host.nextId('agent-light');
        host.projectStore.addNode({
          id,
          parentId,
          name,
          kind: 'light',
          t,
          r: [0, 0, 0],
          s: [1, 1, 1],
          components: [{ kind: 'light', radius, color, unknown1: 0, unknown2: 0 }],
        }, { origin: 'agent' });
        return { ok: true, nodeId: id, t, radius, color, revision: host.projectStore.version };
      }
      case 'list_sounds': {
        if (args.query !== undefined && typeof args.query !== 'string') {
          throw new Error('list_sounds query must be a string');
        }
        return listNamedSounds(typeof args.query === 'string' ? args.query : undefined);
      }
      case 'add_ambient_sound': {
        if (
          typeof args.soundIndex !== 'number' ||
          !Number.isInteger(args.soundIndex) ||
          args.soundIndex < 0 ||
          args.soundIndex > CLASSIC_SOUND_ID_MAX
        ) {
          throw new Error(`add_ambient_sound requires an integer soundIndex between 0 and ${CLASSIC_SOUND_ID_MAX}`);
        }
        const soundIndex = args.soundIndex;
        let soundName: string;
        if (args.soundName === undefined) {
          soundName = lookupSoundName(soundIndex);
        } else if (typeof args.soundName === 'string') {
          const trimmed = args.soundName.trim();
          soundName = trimmed ? trimmed : lookupSoundName(soundIndex);
        } else {
          throw new Error('soundName must be a string');
        }
        let radius = SOUND_RADIUS_DEFAULT_M;
        if (args.radius !== undefined) {
          if (typeof args.radius !== 'number' || !Number.isFinite(args.radius)) {
            throw new Error('sound radius must be a finite number');
          }
          radius = Math.max(SOUND_RADIUS_MIN_M, Math.min(SOUND_RADIUS_MAX_M, args.radius));
        }
        let volume = SOUND_VOLUME_DEFAULT;
        if (args.volume !== undefined) {
          if (typeof args.volume !== 'number' || !Number.isFinite(args.volume)) {
            throw new Error('sound volume must be a finite number');
          }
          volume = Math.max(0, Math.min(1, args.volume));
        }
        let loop = true;
        if (args.loop !== undefined) {
          if (typeof args.loop !== 'boolean') {
            throw new Error('sound loop must be a boolean');
          }
          loop = args.loop;
        }
        const t = args.position !== undefined ? host.requireVec3(args.position, 'position') : ([0, 0, 0] as Vec3);
        let parentId: string | null = null;
        if (args.parentId !== undefined && args.parentId !== null) {
          if (typeof args.parentId !== 'string') {
            throw new Error('parentId must be a string');
          }
          const trimmed = args.parentId.trim();
          if (trimmed) parentId = host.getNode(trimmed).id;
        }
        let name: string;
        if (args.name === undefined) {
          name = soundName;
        } else if (typeof args.name === 'string') {
          const trimmed = args.name.trim();
          name = trimmed ? trimmed : soundName;
        } else {
          throw new Error('name must be a string');
        }
        const id = host.nextId('agent-sound');
        host.projectStore.addNode({
          id,
          parentId,
          name,
          kind: 'sound',
          t,
          r: [0, 0, 0],
          s: [1, 1, 1],
          components: [{
            kind: 'ambientSound',
            soundIndex,
            soundName,
            radius,
            volume,
            loop,
          }],
        }, { origin: 'agent' });
        return {
          ok: true,
          nodeId: id,
          soundIndex,
          soundName,
          radius,
          volume,
          loop,
          t,
          revision: host.projectStore.version,
        };
      }
    default:
      throw new Error(`Unknown light and sound tool '${name}'`);
  }
}
