export interface ArtworkThumbnail { url: string; width: number; height: number }

/** Prefer larger player thumbnails after trying the available YouTube video sizes. */
export function artworkCandidates(thumbnails: readonly ArtworkThumbnail[]): string[] {
  const sorted = [...thumbnails].filter(t => t.url).sort((a, b) => b.width * b.height - a.width * a.height);
  const first = sorted[0]?.url;
  const match = first?.match(/^(https?:\/\/[^/]*ytimg\.com\/vi\/[^/]+\/)(?:maxresdefault|sddefault|hqdefault|mqdefault|default|hq720)\.jpg/);
  return [...new Set([...(match ? ['maxresdefault', 'sddefault', 'hqdefault'].map(size => `${match[1]}${size}.jpg`) : []), ...sorted.map(t => t.url)])];
}

export function loadArtwork(candidates: readonly string[], createImage: () => HTMLImageElement = () => new Image()): Promise<string | null> {
  return new Promise(resolve => {
    const next = (index: number) => {
      if (index >= candidates.length) { resolve(null); return; }
      const image = createImage();
      image.onload = () => image.naturalWidth > 120 ? resolve(candidates[index]) : next(index + 1);
      image.onerror = () => next(index + 1);
      image.src = candidates[index];
    };
    next(0);
  });
}
