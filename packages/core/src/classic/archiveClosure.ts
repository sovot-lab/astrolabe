import type { AssetManifestEntry, AstrolabeProjectV4, StageScene } from '../schemaV4.ts';

type AssetKind = AssetManifestEntry['kind'];

/** Every SHA-256 blob hash a stage references (POIM meshes, texture overrides, land terrain, splats, sky, imported RMB blocks), with its kind. */
export function stageAssetKinds(stage: Pick<StageScene, 'nodes'> & { environment?: StageScene['environment'] }): Map<string, AssetKind> {
  const out = new Map<string, AssetKind>();
  const add = (h: unknown, kind: AssetKind) => {
    if (typeof h === 'string' && h.trim() && !out.has(h.trim())) out.set(h.trim(), kind);
  };
  for (const node of Object.values(stage.nodes)) {
    for (const c of node.components) {
      if (c.kind === 'rmbBlockRef' || (c.kind === 'classicPin' && c.rmbPath)) add(c.snapshotKey, 'rmb');
      if (c.kind !== 'poimMesh') continue;
      add(c.assetHash, 'poim');
      for (const ov of Object.values(c.materialOverrides ?? {})) add(ov?.textureSha, 'image');
    }
  }
  const ground = stage.environment?.ground;
  if (ground?.mode === 'land') {
    add(ground.terrainBlobHash, 'land');
    for (const s of ground.config.splatPalette ?? []) add(s.textureSha, 'image');
  }
  add(stage.environment?.atmosphere.customSkyTexSha, 'image');
  return out;
}

/** Declared assets, minus unlabeled terrain, mesh, image, and RMB blobs whose hash appears nowhere else in the project. */
function keptAssets({ assets, ...rest }: AstrolabeProjectV4): AstrolabeProjectV4['assets'] {
  const text = JSON.stringify(rest).toLowerCase();
  return Object.fromEntries(Object.entries(assets).filter(([hash, a]) => a.label || a.mime || a.kind === 'binary' || text.includes(hash)));
}

/** Returns the project with every stage-referenced blob listed in assets, sized from the blob source. */
export function withReferencedAssets(
  project: AstrolabeProjectV4,
  lookup: (hash: string) => Uint8Array | undefined,
): AstrolabeProjectV4 {
  const assets = keptAssets(project);
  for (const stage of Object.values(project.stages)) {
    for (const [hash, kind] of stageAssetKinds(stage)) {
      if (assets[hash]) continue;
      const data = lookup(hash);
      if (!data) throw new Error(`Missing required asset blob '${hash}' in archive closure`);
      assets[hash] = { hash, kind, byteLength: data.byteLength };
    }
  }
  return { ...project, assets };
}

/** Hashes of every blob a project needs: the stage references plus its declared assets. */
export function projectAssetHashes(project: AstrolabeProjectV4): string[] {
  const out = new Set(Object.keys(keptAssets(project)));
  for (const stage of Object.values(project.stages)) for (const h of stageAssetKinds(stage).keys()) out.add(h);
  return [...out].sort();
}
