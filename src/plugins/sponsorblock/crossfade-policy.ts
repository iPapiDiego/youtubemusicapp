import type { Segment } from './types';

export function segmentAction(
  segment: Segment,
  currentTime: number,
  duration: number,
  type2Enabled: boolean,
  type2Transition: boolean,
): 'ignore' | 'defer' | 'skip' {
  if (currentTime < segment[0] || currentTime >= segment[1]) return 'ignore';
  if (type2Enabled && Number.isFinite(duration) && duration > 0 && segment[1] >= duration - 1) {
    return 'ignore';
  }
  if (type2Enabled && type2Transition) return 'defer';
  return 'skip';
}

export function applySegmentSkips(
  player: Pick<HTMLVideoElement, 'currentTime' | 'duration'>,
  segments: Segment[],
  type2Enabled: boolean,
  type2Transition: boolean,
  onSkip?: (segment: Segment) => void,
) {
  for (const segment of segments) {
    if (segmentAction(segment, player.currentTime, player.duration, type2Enabled, type2Transition) === 'skip') {
      player.currentTime = segment[1];
      onSkip?.(segment);
    }
  }
}
