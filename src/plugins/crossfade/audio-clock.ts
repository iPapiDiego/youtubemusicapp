/**
 * Callbacks driven by the AudioContext clock instead of JS timers.
 *
 * Why: with Chromium's background throttling on (the app is hidden or
 * minimized), setTimeout/setInterval chains are cut to roughly 1 Hz. The
 * audio rendering thread is not throttled, and neither is the `ended` event
 * of a scheduled source node (measured in Electron with the window
 * minimized: a 20 ms setTimeout chain ran ~1.3 ticks/s while a chain of
 * ended events from short ConstantSourceNodes ran ~37 ticks/s).
 *
 * So a callback armed here fires when the audio clock reaches the requested
 * time. A plain setTimeout armed for the same moment is the safety net —
 * whichever fires first runs the callback, once; the other is cancelled.
 * If the audio clock stalls (a suspended context) the behaviour is exactly
 * the old timer-only behaviour.
 */

/** The slice of AudioContext this needs; a plain object can fake it in tests. */
export type ClockContext = {
  readonly currentTime: number;
  createConstantSource(): ClockSource;
};

export type ClockSource = {
  onended: ((event: Event) => unknown) | null;
  connect(destination: unknown): unknown;
  disconnect(): void;
  start(when?: number): void;
  stop(when?: number): void;
};

/** How long after the target time the source is stopped (seconds). */
const END_SLACK_S = 0.002;

/**
 * Runs `callback` when `context.currentTime` reaches `atTime` (or after
 * `delayMs` of wall-clock time, whichever happens first).
 *
 * @param sink - a node the silent source is connected to (a zero-gain node
 * wired to the destination), so the audio thread actually renders it
 * @returns a cancel function; calling it after the callback ran is a no-op
 */
export const scheduleOnAudioClock = (
  context: ClockContext,
  sink: unknown,
  atTime: number,
  delayMs: number,
  callback: () => void,
): (() => void) => {
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let source: ClockSource | null = null;

  const release = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (source) {
      source.onended = null;
      try {
        source.disconnect();
      } catch {
        // Already disconnected
      }
    }
  };

  const fire = () => {
    if (settled) return;
    settled = true;
    release();
    callback();
  };

  try {
    source = context.createConstantSource();
    source.onended = fire;
    source.connect(sink);
    const at = Math.max(atTime, context.currentTime);
    source.start(at);
    source.stop(at + END_SLACK_S);
  } catch {
    // The clock path is unavailable; the timer below carries the callback.
    if (source) source.onended = null;
    source = null;
  }
  timer = setTimeout(fire, Math.max(0, delayMs));

  return () => {
    if (settled) return;
    settled = true;
    const pending = source;
    release();
    if (pending) {
      try {
        pending.stop();
      } catch {
        // Not started or already stopped
      }
    }
  };
};
