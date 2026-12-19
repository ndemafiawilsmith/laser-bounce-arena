/**
 * Country flags from the flag-icons SVG set, bundled as same-origin assets so they can be
 * drawn onto canvas without tainting it (victory-card export must stay readable).
 */
const urls = import.meta.glob('/node_modules/flag-icons/flags/4x3/??.svg', {
  query: '?url',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const byCode = new Map<string, string>();
for (const [path, url] of Object.entries(urls)) {
  const code = /\/([a-z]{2})\.svg$/.exec(path)?.[1];
  if (code) byCode.set(code.toUpperCase(), url);
}

export function flagUrl(code: string): string | undefined {
  return byCode.get(code.toUpperCase());
}

const cache = new Map<string, HTMLImageElement>();
const pending = new Map<string, Promise<HTMLImageElement | null>>();

/** Returns the decoded flag image if ready; kicks off loading otherwise. */
export function flagImage(code: string): HTMLImageElement | null {
  const img = cache.get(code);
  if (img) return img;
  void loadFlag(code);
  return null;
}

export function loadFlag(code: string): Promise<HTMLImageElement | null> {
  const hit = cache.get(code);
  if (hit) return Promise.resolve(hit);
  const inflight = pending.get(code);
  if (inflight) return inflight;
  const url = flagUrl(code);
  if (!url) return Promise.resolve(null);
  const p = (async () => {
    try {
      // Some browsers refuse to rasterise SVGs without intrinsic size: inject one.
      let svg = await (await fetch(url)).text();
      if (!/<svg[^>]*\swidth=/.test(svg)) svg = svg.replace('<svg', '<svg width="640" height="480"');
      const blobUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
      const img = new Image();
      img.decoding = 'async';
      img.src = blobUrl;
      await img.decode();
      cache.set(code, img);
      return img;
    } catch {
      return null;
    } finally {
      pending.delete(code);
    }
  })();
  pending.set(code, p);
  return p;
}

export function preloadFlags(codes: string[]): Promise<unknown> {
  return Promise.all(codes.map(loadFlag));
}
