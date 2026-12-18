import { createFadeScale, type VolumeScale } from './fader';

/**
 * Pure planning for the crossfade's Web Audio gain ramps.
 *
 * Everything here is arithmetic on numbers: no AudioContext, no timers, no
 * DOM. The audio graph hands the results to AudioParam.setValueCurveAtTime
 * (scheduled on the audio rendering thread's clock, so a ramp neither starts
 * late nor stalls when Chromium's background throttling slows the page's
 * JS timers) and the unit tests pin the curve shape here.
 */

/** Sample points per gain ramp curve. */
export const RAMP_CURVE_LENGTH = 128;

/** Clamps a gain-like number into 0…1 (NaN reads as 0). */
export const clampUnit = (value: number): number =>
  Number.isNaN(value) ? 0 : Math.min(Math.max(value, 0), 1);

/**
 * The fade curve for a user's fadeScaling value. A corrupted config value
 * must not disable the whole graph mode, so unsupported values fall back to
 * the fader's default (logarithmic) curve.
 */
export const resolveFadeScale = (
  fadeScaling?: string | number,
): VolumeScale => {
  try {
    return createFadeScale(fadeScaling);
  } catch {
    return createFadeScale('logarithmic');
  }
};

/**
 * Samples a ramp curve: linear in the fader's internal scale, mapped back
 * through internalToVolume — the exact interpolation the VolumeFader applies
 * to element volumes — with every point clamped to the ramp's own range.
 */
export const buildRampCurve = (
  startValue: number,
  target: number,
  scale: VolumeScale,
  length: number = RAMP_CURVE_LENGTH,
): Float32Array => {
  const from = clampUnit(startValue);
  const to = clampUnit(target);
  const startLevel = scale.volumeToInternal(from);
  const endLevel = scale.volumeToInternal(to);
  const lowest = Math.min(from, to);
  const highest = Math.max(from, to);
  const curve = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const progress = i / (length - 1);
    const level = startLevel + ((endLevel - startLevel) * progress);
    const value = scale.internalToVolume(level);
    curve[i] = Math.min(Math.max(value, lowest), highest);
  }
  return curve;
};

export type RampPlan = {
  /** Gain the ramp departs from (0…1). */
  startValue: number;
  /** Gain the ramp arrives at (0…1). */
  target: number;
  /** Context time (s) at which the curve begins; never earlier than now. */
  beginAt: number;
  /** Curve length in seconds; always > 0. */
  durationS: number;
  /** Context time (s) at which the curve ends. */
  endAt: number;
  /**
   * True when the curve begins in the future: the gain must be anchored at
   * startValue from now until then, or it would hold whatever stale event
   * is left on the timeline.
   */
  holdUntilBegin: boolean;
};

/**
 * Plans one ramp: the start moment (a future context time or now), the
 * duration and the clamped endpoints.
 *
 * @param now - the context's currentTime (s)
 * @param startAt - requested start in context time (s); default/invalid = now
 * @param durationMs - ramp length; non-finite or <= 0 becomes 1 ms
 * @param currentValue - the gain's value when the ramp is requested
 * @param target - the gain to reach
 */
export const planRamp = (input: {
  now: number;
  startAt?: number;
  durationMs: number;
  currentValue: number;
  target: number;
}): RampPlan => {
  const { now, startAt, durationMs, currentValue, target } = input;
  const beginAt = Math.max(
    typeof startAt === 'number' && Number.isFinite(startAt) ? startAt : now,
    now,
  );
  const safeDurationMs =
    Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 1;
  const durationS = safeDurationMs / 1000;
  return {
    startValue: clampUnit(currentValue),
    target: clampUnit(target),
    beginAt,
    durationS,
    endAt: beginAt + durationS,
    holdUntilBegin: beginAt > now,
  };
};

/**
 * The gain a scheduled curve has reached at context time `at`, by the
 * Web Audio spec's interpolation for setValueCurveAtTime: before the curve
 * begins the gain is still `before`; after it ends the last sample sticks;
 * in between it is the linear blend of the two neighbouring samples.
 *
 * Used to anchor (hold) a ramp that is cancelled mid-way — jumps, pauses,
 * track changes — without reading back from the audio thread.
 */
export const curveValueAt = (
  curve: ArrayLike<number>,
  beginAt: number,
  durationS: number,
  at: number,
  before: number,
): number => {
  const last = curve.length - 1;
  if (last < 0) return before;
  if (at <= beginAt) return before;
  if (at >= beginAt + durationS) return curve[last];
  const position = ((at - beginAt) / durationS) * last;
  const index = Math.min(Math.floor(position), last - 1);
  if (index < 0) return curve[0];
  const fraction = position - index;
  return curve[index] + ((curve[index + 1] - curve[index]) * fraction);
};
