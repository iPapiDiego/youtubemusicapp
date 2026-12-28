export function transitionMode(type: 1 | 2, started: boolean) {
  if (type === 1) return 'legacy';
  return started ? 'precise' : 'wait';
}

export function shouldAttemptType2(
  rejected: { trackId: string | null; position: number } | null,
  trackId: string | null,
  position: number,
) {
  return (
    !rejected ||
    rejected.trackId !== trackId ||
    position < rejected.position - 0.25
  );
}
