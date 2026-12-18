import { expect, test } from '@playwright/test';

import {
  scheduleOnAudioClock,
  type ClockContext,
  type ClockSource,
} from './audio-clock';

type FakeSource = ClockSource & {
  startedAt: number | null;
  stoppedAt: number | null;
  disconnected: boolean;
  /** Test hook: what the audio thread does when the clock reaches stop(). */
  end(): void;
};

const createFakeContext = () => {
  const sources: FakeSource[] = [];
  const context: ClockContext = {
    currentTime: 1,
    createConstantSource() {
      const source: FakeSource = {
        onended: null,
        startedAt: null,
        stoppedAt: null,
        disconnected: false,
        connect() {
          return undefined;
        },
        disconnect() {
          source.disconnected = true;
        },
        start(when) {
          source.startedAt = when ?? 0;
        },
        stop(when) {
          source.stoppedAt = when ?? 0;
        },
        end() {
          source.onended?.({} as Event);
        },
      };
      sources.push(source);
      return source;
    },
  };
  return { context, sources };
};

test('the audio clock firing runs the callback once and cancels the timer', async () => {
  const { context, sources } = createFakeContext();
  let calls = 0;
  scheduleOnAudioClock(context, {}, 1.5, 40, () => {
    calls++;
  });
  expect(sources[0].startedAt).toBe(1.5);
  expect(sources[0].stoppedAt).toBeGreaterThan(1.5);
  sources[0].end();
  expect(calls).toBe(1);
  expect(sources[0].disconnected).toBe(true);
  // The safety timer would have fired at 40 ms; it must not run again.
  await new Promise((resolve) => setTimeout(resolve, 80));
  expect(calls).toBe(1);
});

test('the timer safety net runs the callback when the audio clock never ends', async () => {
  const { context, sources } = createFakeContext();
  let calls = 0;
  scheduleOnAudioClock(context, {}, 2, 20, () => {
    calls++;
  });
  await new Promise((resolve) => setTimeout(resolve, 70));
  expect(calls).toBe(1);
  // A late audio-clock event after the timer already fired is ignored.
  sources[0].end();
  expect(calls).toBe(1);
});

test('cancel prevents both paths from running the callback', async () => {
  const { context, sources } = createFakeContext();
  let calls = 0;
  const cancel = scheduleOnAudioClock(context, {}, 1.2, 20, () => {
    calls++;
  });
  cancel();
  sources[0].end();
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(calls).toBe(0);
});

test('cancel after the callback ran is a no-op', () => {
  const { context, sources } = createFakeContext();
  let calls = 0;
  const cancel = scheduleOnAudioClock(context, {}, 1.2, 1000, () => {
    calls++;
  });
  sources[0].end();
  cancel();
  expect(calls).toBe(1);
});

test('a start time in the past is clamped to the context time', () => {
  const { context, sources } = createFakeContext();
  const cancel = scheduleOnAudioClock(context, {}, 0.2, 1000, () => undefined);
  expect(sources[0].startedAt).toBe(1);
  cancel();
});

test('if the source cannot be built the timer still carries the callback', async () => {
  let calls = 0;
  const broken: ClockContext = {
    currentTime: 0,
    createConstantSource() {
      throw new Error('context closed');
    },
  };
  scheduleOnAudioClock(broken, {}, 0.01, 20, () => {
    calls++;
  });
  await new Promise((resolve) => setTimeout(resolve, 70));
  expect(calls).toBe(1);
});
