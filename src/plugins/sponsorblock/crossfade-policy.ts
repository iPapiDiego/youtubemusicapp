import type { Segment } from './types';

/** Segments already entered while the incoming copy was audible. */
export class TransitionSegments {
  private trackId: string | null = null;
  private maxDuringMix = -1;
  private mixed = false;
  private ignored = new Set<string>();
  private lastPosition: number | null = null;
  private userSeekUntil = 0;

  reset() {
    this.trackId = null;
    this.maxDuringMix = -1;
    this.mixed = false;
    this.ignored.clear();
    this.lastPosition = null;
    this.userSeekUntil = 0;
  }

  noteUserSeek() {
    this.userSeekUntil = Date.now() + 3000;
  }

  observe(trackId: string | null, position: number, transitioning: boolean) {
    if (trackId !== this.trackId) {
      this.reset();
      this.trackId = trackId;
    }
    if (
      this.userSeekUntil >= Date.now() &&
      this.lastPosition !== null &&
      position < this.lastPosition - 0.25
    ) {
      this.ignored.clear();
      this.mixed = false;
      this.userSeekUntil = 0;
    }
    this.lastPosition = position;
    if (transitioning) {
      this.mixed = true;
      this.maxDuringMix = Math.max(this.maxDuringMix, position);
    }
  }

  suppress(segment: Segment, position: number, transitioning: boolean) {
    const key = `${segment[0]}:${segment[1]}`;
    const inside = position >= segment[0] && position < segment[1];
    if (!inside) {
      if (!transitioning) this.ignored.delete(key);
      return false;
    }
    if (transitioning || (this.mixed && segment[0] <= this.maxDuringMix)) {
      this.ignored.add(key);
    }
    return this.ignored.has(key);
  }

  finishObservation() {
    this.mixed = false;
  }
}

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
  suppression?: TransitionSegments,
  trackId: string | null = null,
  segmentsKnown = true,
) {
  if (suppression) {
    if (type2Enabled) suppression.observe(trackId, player.currentTime, type2Transition);
    else suppression.reset();
  }
  for (const segment of segments) {
    if (type2Enabled && suppression?.suppress(segment, player.currentTime, type2Transition)) {
      continue;
    }
    if (segmentAction(segment, player.currentTime, player.duration, type2Enabled, type2Transition) === 'skip') {
      player.currentTime = segment[1];
      onSkip?.(segment);
    }
  }
  if (suppression && !type2Transition && segmentsKnown) suppression.finishObservation();
}
