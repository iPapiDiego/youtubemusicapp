/** Hasta 4 canciones de discos distintos; si no llegan, una sola. */
export const mosaicIds = (
  tracks: readonly { id: string; album: string; relativePath: string }[],
  wanted = 4,
) => {
  const first = [...tracks]
    // Estable entre escaneos, para que la portada no cambie sola.
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath))
    .slice(0, 500);
  const picked: string[] = [];
  const seen = new Set<string>();
  for (const track of first) {
    const key = track.album || track.id;
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(track.id);
    if (picked.length === wanted) return picked;
  }
  return picked.slice(0, 1);
};
