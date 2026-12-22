import semver from 'semver';

/** true solo si `candidate` es una versión válida y mayor que `current`. */
export const isNewerVersion = (candidate: string, current: string): boolean => {
  const next = semver.valid(candidate);
  const installed = semver.valid(current);
  return !!next && !!installed && semver.gt(next, installed);
};
