// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { bindViewportFileDrop } from '../src/studio/app/documentController.ts';
import { studio } from './support/documentStudio.ts';

function drop(name: string) {
  const target = document.createElement('div');
  const host = { store: {} as never, showToast: vi.fn(), importCustomMeshFile: vi.fn(async () => ({})) };
  bindViewportFileDrop(target, {} as never, host as never);
  const event = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { files: [new File(['x'], name)], types: ['Files'] } });
  target.dispatchEvent(event);
  return { host, event };
}

describe('files dropped on the viewport', () => {
  it('send meshes to the Library mesh import', async () => {
    for (const name of ['rock.obj', 'Rock.GLB', 'rock.gltf']) {
      const { host, event } = drop(name);
      expect(event.defaultPrevented, name).toBe(true);
      await vi.waitFor(() => expect(host.importCustomMeshFile, name).toHaveBeenCalledWith(name, expect.any(Uint8Array)));
    }
  });

  it('name the accepted types for anything else', () => {
    const { host, event } = drop('notes.txt');
    expect(event.defaultPrevented).toBe(true);
    expect(host.showToast).toHaveBeenCalledWith(expect.stringMatching(/\.astrolabe.*\.json.*\.obj.*\.glb/));
  });

  it('report a mesh that fails to import', async () => {
    const { host } = drop('rock.obj');
    host.importCustomMeshFile.mockRejectedValueOnce(new Error('bad mesh'));
    await vi.waitFor(() => expect(host.showToast).toHaveBeenCalledWith('Mesh import failed: bad mesh'));
  });
});

describe('the Library mesh import', () => {
  it('refuses a text .gltf file with the format to use', async () => {
    const { host } = studio();
    await expect(host.stages.importCustomMeshFile('rock.gltf', new TextEncoder().encode('{}'))).rejects.toThrow(/\.glb/);
  });
});
