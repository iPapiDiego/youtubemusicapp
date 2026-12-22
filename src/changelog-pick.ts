interface Versioned {
  entries: { version: string }[];
}

const parse = (version: string) => {
  const [core, prerelease] = version.replace(/^v/i, '').split('-', 2);
  return { parts: core.split('.').map(Number), stable: !prerelease };
};

const isNewer = (candidate: string, current: string): boolean => {
  const a = parse(candidate);
  const b = parse(current);
  for (let i = 0; i < Math.max(a.parts.length, b.parts.length); i++) {
    const diff = (a.parts[i] || 0) - (b.parts[i] || 0);
    if (diff !== 0) {
      return diff > 0;
    }
  }
  return a.stable && !b.stable;
};

/** La caché o la descarga nunca ocultan un snapshot empaquetado más nuevo. */
export const pickNewest = <T extends Versioned>(
  snapshot: T,
  candidate: T | null,
): T => {
  if (!candidate) {
    return snapshot;
  }

  const bundled = snapshot.entries[0]?.version;
  const other = candidate.entries[0]?.version;
  return bundled && other && isNewer(bundled, other) ? snapshot : candidate;
};
