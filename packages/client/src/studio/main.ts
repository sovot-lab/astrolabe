import './studio.css';
import { AstrolabeV2Shell } from './app/shell.ts';
import { createOverlayDebugApi, type OverlayDebugApi } from './render/overlayAnimLoop.ts';
import { createTexturePackDebugApi, type TexturePackDebugApi } from './texturePackManager.ts';

const mount = document.getElementById('proto-app');
if (!mount) {
  throw new Error('Missing #proto-app mount element');
}

const shell = new AstrolabeV2Shell(mount);
const packs = shell.assets.texturePacks;
packs.onChange(() => {
  shell.assets.clearDecodedTextureCache();
  shell.renderer.invalidateScene();
  shell.syncUi();
  shell.renderer.render(shell.store.activeDoc, shell.compileResult);
});
void packs.load();
type DebugShell = AstrolabeV2Shell & { texturePacks: TexturePackDebugApi; overlays: OverlayDebugApi };
(window as unknown as { __astrolabeV2?: DebugShell }).__astrolabeV2 = Object.assign(shell, {
  texturePacks: createTexturePackDebugApi(packs),
  overlays: createOverlayDebugApi(shell.renderer),
});
