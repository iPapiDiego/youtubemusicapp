import { expect, test } from '@playwright/test';

import { VolumeFader } from './fader';

type Pending = { cb: () => void; delayMs: number; cancelled: boolean };

// The fader reaches for window/document; give it just what it touches.
const withHiddenWindow = async (body: () => Promise<void> | void) => {
  const g = globalThis as Record<string, unknown>;
  const saved = { window: g.window, document: g.document };
  g.document = { hidden: true };
  g.window = {
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => undefined,
  };
  try {
    await body();
  } finally {
    g.window = saved.window;
    g.document = saved.document;
  }
};

test('a hidden window steps the fade from the audio-clock tick scheduler', async () => {
  await withHiddenWindow(() => {
    const pending: Pending[] = [];
    const media = { volume: 0 };
    const fader = new VolumeFader(media, {
      fadeScaling: 'linear',
      fadeDuration: 100,
      tickScheduler: (cb, delayMs) => {
        const entry: Pending = { cb, delayMs, cancelled: false };
        pending.push(entry);
        return () => {
          entry.cancelled = true;
        };
      },
    });
    let done = false;
    fader.fadeTo(1, () => {
      done = true;
    });
    // start() already ran one update and armed a tick instead of a timer.
    expect(pending.length).toBe(1);
    expect(pending[0].delayMs).toBeLessThanOrEqual(20);
    // Let the fade's wall-clock end pass, then deliver the pending tick.
    const realNow = Date.now;
    Date.now = () => realNow() + 500;
    try {
      pending[0].cb();
    } finally {
      Date.now = realNow;
    }
    expect(media.volume).toBe(1);
    expect(done).toBe(true);
  });
});

test('cancelFade cancels a pending audio-clock tick', async () => {
  await withHiddenWindow(() => {
    const pending: Pending[] = [];
    const fader = new VolumeFader(
      { volume: 0 },
      {
        fadeDuration: 1000,
        tickScheduler: (cb, delayMs) => {
          const entry: Pending = { cb, delayMs, cancelled: false };
          pending.push(entry);
          return () => {
            entry.cancelled = true;
          };
        },
      },
    );
    fader.fadeTo(1);
    expect(pending[0].cancelled).toBe(false);
    fader.cancelFade();
    expect(pending[0].cancelled).toBe(true);
  });
});

test('a scheduler that returns null falls back to setTimeout', async () => {
  await withHiddenWindow(async () => {
    const media = { volume: 0 };
    const fader = new VolumeFader(media, {
      fadeScaling: 'linear',
      fadeDuration: 60,
      tickScheduler: () => null,
    });
    const finished = new Promise<void>((resolve) => fader.fadeTo(1, resolve));
    await finished;
    expect(media.volume).toBe(1);
  });
});
