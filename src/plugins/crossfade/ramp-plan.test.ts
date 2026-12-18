import { expect, test } from '@playwright/test';

import { createFadeScale } from './fader';
import {
  buildRampCurve,
  curveValueAt,
  planRamp,
  RAMP_CURVE_LENGTH,
  resolveFadeScale,
} from './ramp-plan';

// Reference: the curve loop exactly as audio-graph.ts had it before the
// planning was extracted. The new code must reproduce it bit for bit.
const legacyCurve = (
  startValue: number,
  target: number,
  fadeScaling?: string | number,
) => {
  const scale = createFadeScale(fadeScaling);
  const clampedTarget = Math.min(Math.max(target, 0), 1);
  const startLevel = scale.volumeToInternal(startValue);
  const endLevel = scale.volumeToInternal(clampedTarget);
  const lowest = Math.min(startValue, clampedTarget);
  const highest = Math.max(startValue, clampedTarget);
  const curve = new Float32Array(RAMP_CURVE_LENGTH);
  for (let i = 0; i < RAMP_CURVE_LENGTH; i++) {
    const progress = i / (RAMP_CURVE_LENGTH - 1);
    const levelDelta = (endLevel - startLevel) * progress;
    const level = startLevel + levelDelta;
    const value = scale.internalToVolume(level);
    curve[i] = Math.min(Math.max(value, lowest), highest);
  }
  return curve;
};

const scalings: (string | number | undefined)[] = [
  undefined,
  'linear',
  'logarithmic',
  'equalPower',
  40,
  100,
];
const ranges: [number, number][] = [
  [0, 1],
  [1, 0],
  [0.4, 1],
  [1, 0.25],
  [0.8, 0.8],
  [0, 0],
];

for (const scaling of scalings) {
  test(`curve matches the previous sampling for fadeScaling=${String(scaling)}`, () => {
    for (const [from, to] of ranges) {
      const next = buildRampCurve(from, to, resolveFadeScale(scaling));
      const old = legacyCurve(from, to, scaling);
      expect(next.length).toBe(RAMP_CURVE_LENGTH);
      expect(Array.from(next)).toEqual(Array.from(old));
    }
  });
}

test('linear curve is a straight line with exact endpoints', () => {
  const curve = buildRampCurve(0, 1, createFadeScale('linear'));
  expect(curve[0]).toBe(0);
  expect(curve[RAMP_CURVE_LENGTH - 1]).toBe(1);
  expect(curve[63]).toBeCloseTo(63 / 127, 6);
});

test('logarithmic fade-in starts silent, ends at the target and rises monotonically', () => {
  const curve = buildRampCurve(0, 1, createFadeScale('logarithmic'));
  expect(curve[0]).toBe(0);
  expect(curve[RAMP_CURVE_LENGTH - 1]).toBeCloseTo(1, 6);
  for (let i = 1; i < curve.length; i++) {
    expect(curve[i]).toBeGreaterThanOrEqual(curve[i - 1]);
  }
});

test('a fade-out curve falls monotonically and every point stays inside its range', () => {
  const curve = buildRampCurve(0.9, 0.2, createFadeScale('equalPower'));
  for (let i = 0; i < curve.length; i++) {
    expect(curve[i]).toBeLessThanOrEqual(0.9 + 1e-6);
    expect(curve[i]).toBeGreaterThanOrEqual(0.2 - 1e-6);
    if (i > 0) expect(curve[i]).toBeLessThanOrEqual(curve[i - 1] + 1e-9);
  }
});

test('an unsupported fadeScaling falls back to the logarithmic curve', () => {
  const broken = buildRampCurve(0, 1, resolveFadeScale('bogus'));
  const reference = buildRampCurve(0, 1, createFadeScale('logarithmic'));
  expect(Array.from(broken)).toEqual(Array.from(reference));
});

test('targets outside 0…1 are clamped', () => {
  const curve = buildRampCurve(0.5, 3, createFadeScale('linear'));
  expect(curve[RAMP_CURVE_LENGTH - 1]).toBe(1);
  const down = buildRampCurve(0.5, -2, createFadeScale('linear'));
  expect(down[RAMP_CURVE_LENGTH - 1]).toBe(0);
});

test('a ramp without startAt begins now and has no hold phase', () => {
  const plan = planRamp({
    now: 10,
    durationMs: 5000,
    currentValue: 1,
    target: 0,
  });
  expect(plan.beginAt).toBe(10);
  expect(plan.endAt).toBe(15);
  expect(plan.durationS).toBe(5);
  expect(plan.holdUntilBegin).toBe(false);
  expect(plan.startValue).toBe(1);
  expect(plan.target).toBe(0);
});

test('a future startAt keeps the start value held until then', () => {
  const plan = planRamp({
    now: 10,
    startAt: 12.5,
    durationMs: 300,
    currentValue: 0.6,
    target: 1,
  });
  expect(plan.beginAt).toBe(12.5);
  expect(plan.endAt).toBeCloseTo(12.8, 9);
  expect(plan.holdUntilBegin).toBe(true);
  expect(plan.startValue).toBe(0.6);
});

test('a startAt in the past starts now; a non-finite one too', () => {
  const past = planRamp({
    now: 10,
    startAt: 3,
    durationMs: 100,
    currentValue: 0,
    target: 1,
  });
  expect(past.beginAt).toBe(10);
  expect(past.holdUntilBegin).toBe(false);
  const nan = planRamp({
    now: 10,
    startAt: Number.NaN,
    durationMs: 100,
    currentValue: 0,
    target: 1,
  });
  expect(nan.beginAt).toBe(10);
});

test('invalid durations become 1 ms and values are clamped', () => {
  for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    const plan = planRamp({
      now: 0,
      durationMs: bad,
      currentValue: 1.4,
      target: -1,
    });
    expect(plan.durationS).toBe(0.001);
    expect(plan.startValue).toBe(1);
    expect(plan.target).toBe(0);
  }
});

test('curveValueAt holds the start value before the curve and the last sample after it', () => {
  const curve = buildRampCurve(0.2, 1, createFadeScale('linear'));
  expect(curveValueAt(curve, 5, 2, 4, 0.2)).toBe(0.2);
  expect(curveValueAt(curve, 5, 2, 5, 0.2)).toBe(0.2);
  expect(curveValueAt(curve, 5, 2, 7, 0.2)).toBe(curve[curve.length - 1]);
  expect(curveValueAt(curve, 5, 2, 99, 0.2)).toBe(curve[curve.length - 1]);
});

test('curveValueAt interpolates linearly like setValueCurveAtTime', () => {
  const curve = new Float32Array([0, 1, 0.5]);
  // Two segments over 4 s: [0,2) goes 0→1, [2,4) goes 1→0.5.
  expect(curveValueAt(curve, 0, 4, 1, 0)).toBeCloseTo(0.5, 6);
  expect(curveValueAt(curve, 0, 4, 2, 0)).toBeCloseTo(1, 6);
  expect(curveValueAt(curve, 0, 4, 3, 0)).toBeCloseTo(0.75, 6);
});

test('a hold taken mid-ramp equals the planned curve at that instant', () => {
  const plan = planRamp({
    now: 100,
    durationMs: 5000,
    currentValue: 0,
    target: 1,
  });
  const curve = buildRampCurve(
    plan.startValue,
    plan.target,
    createFadeScale('linear'),
  );
  // Halfway through a linear fade-in the gain is one half.
  expect(
    curveValueAt(curve, plan.beginAt, plan.durationS, 102.5, plan.startValue),
  ).toBeCloseTo(0.5, 6);
});
