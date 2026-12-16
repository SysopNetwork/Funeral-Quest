// 26.11.25.3 10:25PM
/**
 * Game art and sound assets converted from the original Flash movies (TOOLS/assets/convert.ts).
 *
 * The original server referred to pictures by Flash path, written inconsistently
 * ("flash\\places\\bank.swf", "flash/ring/ring.swf" for a folder named "Ring"). Every reference
 * goes through normalizeAssetPath() so lookups are case- and slash-insensitive, which Linux needs.
 */

export type AssetLicense = 'proton' | 'fq-only';

export interface AssetSound {
  file: string;
  /** Sounds and music from the original movies are licensed only for use in Funeral Quest. */
  license: AssetLicense;
}

export interface AssetEntry {
  kind: 'image' | 'animation' | 'blank';
  /** File relative to the assets base URL (empty for 'blank'). */
  file: string;
  width: number;
  height: number;
  /** Animations only. */
  fps?: number;
  frames?: number;
  /** Animations: true to loop forever; false to play once and hold the last frame. */
  loop?: boolean;
  sounds: AssetSound[];
  /** The original path inside the upstream dist/public folder. */
  source: string;
  license: AssetLicense;
}

export interface AssetManifest {
  generatedBy: string;
  /** Stage size of the original client; every movie was authored at this size. */
  stage: { width: number; height: number; background: string };
  assets: Record<string, AssetEntry>;
}

/** Canonical key for an original asset path: forward slashes, lower case, no leading "./". */
export function normalizeAssetPath(p: string): string {
  return p.trim().replace(/\\+/g, '/').replace(/\/+/g, '/').replace(/^\.?\//, '').toLowerCase();
}

/** Look up an original Flash path ("flash\\Ring\\ring.swf") in the manifest. */
export function findAsset(manifest: AssetManifest, originalPath: string): AssetEntry | undefined {
  return manifest.assets[normalizeAssetPath(originalPath)];
}
