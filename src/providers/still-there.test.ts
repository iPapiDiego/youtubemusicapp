import { expect, test } from '@playwright/test';
import { Window } from 'happy-dom';

import {
  setupStillThere,
  STILL_THERE_BACKDROP_CLEANUP_MS,
  STILL_THERE_COOLDOWN_MS,
  STILL_THERE_PLUGIN_DISMISS_EVENT,
  STILL_THERE_REFRESH_MS,
  STILL_THERE_SCAN_MS,
  type StillThereEnvironment,
} from './still-there';

type StubDialog = HTMLElement & {
  opened: boolean;
  open: () => void;
  close: () => void;
  readonly backdropElement: Element | null;
};

interface DialogOptions {
  renderer?: boolean;
  leaveOrphan?: boolean;
  exposeBackdrop?: boolean;
}

const createDialog = (doc: Document, options: DialogOptions = {}) => {
  const dialog = doc.createElement('tp-yt-paper-dialog') as StubDialog;
  dialog.setAttribute('with-backdrop', '');
  let opened = false;
  let backdrop: HTMLElement | null = null;
  let closeCalls = 0;
  let renderer: HTMLElement | null = null;

  if (options.renderer !== false) {
    renderer = doc.createElement('ytmusic-you-there-renderer');
    renderer.textContent = 'Are you still there?';
    dialog.appendChild(renderer);
  }

  const ensureBackdrop = () => {
    if (backdrop) return;
    backdrop = doc.createElement('tp-yt-iron-overlay-backdrop');
    backdrop.setAttribute('opened', '');
    backdrop.style.pointerEvents = 'auto';
    doc.body.appendChild(backdrop);
  };

  const open = () => {
    opened = true;
    dialog.setAttribute('opened', '');
    ensureBackdrop();
  };

  const close = () => {
    closeCalls++;
    opened = false;
    dialog.removeAttribute('opened');
    if (backdrop && !options.leaveOrphan) {
      backdrop.remove();
      backdrop = null;
    }
  };

  Object.defineProperty(dialog, 'opened', {
    configurable: true,
    get: () => opened,
    set: (value: boolean) => {
      opened = value;
      if (value) dialog.setAttribute('opened', '');
      else dialog.removeAttribute('opened');
    },
  });
  Object.defineProperty(dialog, 'backdropElement', {
    configurable: true,
    get: () => (options.exposeBackdrop === false ? null : backdrop),
  });
  dialog.open = open;
  dialog.close = close;

  return {
    dialog,
    renderer,
    open,
    close,
    get closeCalls() {
      return closeCalls;
    },
    get backdrop() {
      return backdrop;
    },
  };
};

const createHarness = (initialState: number | undefined = 1) => {
  const window = new Window({ url: 'https://music.youtube.com/' });
  const doc = window.document as unknown as Document;
  let now = 1_000_000;
  let state: number | undefined = initialState;
  let playCalls = 0;
  let nextTimerId = 1;

  const intervals = new Map<
    number,
    { callback: () => void; nextAt: number; intervalMs: number }
  >();
  const timeouts = new Map<number, { callback: () => void; at: number }>();

  const setInterval = (callback: () => void, intervalMs: number) => {
    const id = nextTimerId++;
    intervals.set(id, { callback, nextAt: now + intervalMs, intervalMs });
    return id;
  };
  const clearInterval = (handle: unknown) => {
    intervals.delete(handle as number);
  };
  const setTimeout = (callback: () => void, delayMs: number) => {
    const id = nextTimerId++;
    timeouts.set(id, { callback, at: now + delayMs });
    return id;
  };
  const clearTimeout = (handle: unknown) => {
    timeouts.delete(handle as number);
  };

  const dispatch = (type: string) => {
    doc.dispatchEvent(new window.Event(type) as unknown as Event);
  };

  const player = {
    getPlayerState: () => state,
    playVideo: () => {
      playCalls++;
      state = 1;
      dispatch('play');
    },
  };

  const controller = setupStillThere(player, {
    document: doc,
    window: window as unknown as StillThereEnvironment['window'],
    now: () => now,
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
  });

  const advance = (ms: number) => {
    const target = now + ms;
    for (;;) {
      let nextAt = Infinity;
      let kind: 'interval' | 'timeout' | null = null;
      let id: number | null = null;
      for (const [timerId, timer] of timeouts) {
        if (timer.at <= target && timer.at < nextAt) {
          nextAt = timer.at;
          kind = 'timeout';
          id = timerId;
        }
      }
      for (const [timerId, timer] of intervals) {
        if (timer.nextAt <= target && timer.nextAt < nextAt) {
          nextAt = timer.nextAt;
          kind = 'interval';
          id = timerId;
        }
      }
      if (kind === null || id === null) break;
      now = nextAt;
      if (kind === 'timeout') {
        const timer = timeouts.get(id);
        timeouts.delete(id);
        timer?.callback();
      } else {
        const timer = intervals.get(id);
        timer?.callback();
        if (timer && intervals.has(id)) timer.nextAt = now + timer.intervalMs;
      }
    }
    now = target;
  };

  const settle = async () => {
    await Promise.resolve();
    await Promise.resolve();
    await window.happyDOM.waitUntilComplete();
  };

  return {
    window,
    document: doc,
    controller,
    advance,
    settle,
    dispatch,
    player,
    get now() {
      return now;
    },
    get state() {
      return state;
    },
    setState(next: number | undefined) {
      state = next;
    },
    get playCalls() {
      return playCalls;
    },
    get lact() {
      return (window as unknown as { _lact: number })._lact;
    },
    setLact(value: number) {
      (window as unknown as { _lact: number })._lact = value;
    },
    createDialog(options?: DialogOptions) {
      return createDialog(doc, options);
    },
  };
};

const simulatePluginDismiss = (h: ReturnType<typeof createHarness>) => {
  h.document.dispatchEvent(
    new h.window.CustomEvent(
      STILL_THERE_PLUGIN_DISMISS_EVENT,
    ) as unknown as Event,
  );
  for (const el of h.document.querySelectorAll('ytmusic-you-there-renderer')) {
    const dialog = el.closest('tp-yt-paper-dialog');
    if (!dialog) continue;
    const closeable = dialog as HTMLElement & { close?: () => void };
    if (typeof closeable.close === 'function') closeable.close();
  }
};

test.describe('still there guard: prevention', () => {
  test('refreshes _lact at startup and every 60s while music is playing', () => {
    const h = createHarness(1);
    const startedAt = h.now;
    expect(h.lact).toBe(startedAt);
    h.advance(STILL_THERE_REFRESH_MS - 1);
    expect(h.lact).toBe(startedAt);
    h.advance(1);
    expect(h.lact).toBe(startedAt + STILL_THERE_REFRESH_MS);

    h.setState(2);
    h.dispatch('pause');
    const pausedAt = h.lact;
    h.advance(STILL_THERE_REFRESH_MS);
    expect(h.lact).toBe(pausedAt);

    h.setState(1);
    h.dispatch('play');
    expect(h.lact).toBe(h.now);
    h.controller.dispose();
  });

  test('refreshes once at startup even before playback starts', () => {
    const h = createHarness(-1);
    const startedAt = h.now;
    expect(h.lact).toBe(startedAt);
    h.advance(STILL_THERE_REFRESH_MS);
    expect(h.lact).toBe(startedAt);
    h.controller.dispose();
  });
});

test.describe('still there guard: warning dialog backup', () => {
  test('closes the dialog when it is added and removes its orphan backdrop', async () => {
    const h = createHarness(1);
    const warning = h.createDialog({ leaveOrphan: true });
    warning.open();
    h.document.body.appendChild(warning.dialog);
    await h.settle();
    expect(warning.closeCalls).toBe(1);
    expect(warning.dialog.opened).toBe(false);
    expect(warning.backdrop?.isConnected).toBe(false);
    h.advance(STILL_THERE_BACKDROP_CLEANUP_MS);
    expect(
      h.document.querySelectorAll('tp-yt-iron-overlay-backdrop').length,
    ).toBe(0);
    h.controller.dispose();
  });

  test('closes when the warning renderer node is added to an open dialog', async () => {
    const h = createHarness(1);
    const warning = h.createDialog({ renderer: false, leaveOrphan: true });
    warning.open();
    h.document.body.appendChild(warning.dialog);
    await h.settle();
    expect(warning.closeCalls).toBe(0);

    const renderer = h.document.createElement('ytmusic-you-there-renderer');
    renderer.textContent = 'Are you still there?';
    warning.dialog.appendChild(renderer);
    h.advance(STILL_THERE_SCAN_MS);
    expect(warning.closeCalls).toBe(1);
    expect(warning.backdrop?.isConnected).toBe(false);
    h.controller.dispose();
  });

  test('closes again when an existing warning dialog is reopened', async () => {
    const h = createHarness(1);
    const warning = h.createDialog({ leaveOrphan: true });
    warning.open();
    h.document.body.appendChild(warning.dialog);
    await h.settle();
    expect(warning.closeCalls).toBe(1);

    warning.open();
    h.advance(STILL_THERE_SCAN_MS);
    expect(warning.closeCalls).toBe(2);
    expect(warning.backdrop?.isConnected).toBe(false);
    h.controller.dispose();
  });

  test('leaves another open dialog and its backdrop untouched', async () => {
    const h = createHarness(1);
    const other = h.createDialog({ renderer: false });
    other.open();
    h.document.body.appendChild(other.dialog);
    await h.settle();

    const warning = h.createDialog({
      leaveOrphan: true,
      exposeBackdrop: false,
    });
    warning.open();
    h.document.body.appendChild(warning.dialog);
    await h.settle();

    expect(warning.closeCalls).toBe(1);
    expect(other.closeCalls).toBe(0);
    expect(other.dialog.opened).toBe(true);
    expect(other.backdrop?.isConnected).toBe(true);
    expect(warning.backdrop?.isConnected).toBe(false);
    expect([
      ...h.document.querySelectorAll('tp-yt-iron-overlay-backdrop'),
    ]).toEqual([other.backdrop]);
    h.controller.dispose();
  });

  test('resumes playback when music was playing just before the pause and warning', async () => {
    const h = createHarness(1);
    h.setState(2);
    h.dispatch('pause');

    const warning = h.createDialog({ leaveOrphan: true });
    warning.open();
    h.document.body.appendChild(warning.dialog);
    await h.settle();

    expect(warning.closeCalls).toBe(1);
    expect(h.playCalls).toBe(1);
    expect(h.state).toBe(1);
    h.controller.dispose();
  });

  test('resumes if YTM pauses right after the warning was closed', async () => {
    const h = createHarness(1);
    const warning = h.createDialog({ leaveOrphan: true });
    warning.open();
    h.document.body.appendChild(warning.dialog);
    await h.settle();
    expect(h.playCalls).toBe(0);

    h.setState(2);
    h.dispatch('pause');
    expect(h.playCalls).toBe(1);
    h.controller.dispose();
  });

  test('does not resume when the user paused', async () => {
    const h = createHarness(1);
    h.controller.notifyUserIntent();
    h.setState(2);
    h.dispatch('pause');

    const warning = h.createDialog({ leaveOrphan: true });
    warning.open();
    h.document.body.appendChild(warning.dialog);
    await h.settle();

    expect(warning.closeCalls).toBe(1);
    expect(h.playCalls).toBe(0);
    expect(h.state).toBe(2);
    h.controller.dispose();
  });

  test('does not resume after a pause requested through the main process', async () => {
    const h = createHarness(1);
    h.controller.notifyUserPaused();
    h.setState(2);
    h.dispatch('pause');

    const warning = h.createDialog({ leaveOrphan: true });
    warning.open();
    h.document.body.appendChild(warning.dialog);
    await h.settle();

    expect(warning.closeCalls).toBe(1);
    expect(h.playCalls).toBe(0);
    h.controller.dispose();
  });

  test('does not insist if playback pauses again within 60s after resuming', async () => {
    const h = createHarness(1);
    h.setState(2);
    h.dispatch('pause');
    const warning = h.createDialog({ leaveOrphan: true });
    warning.open();
    h.document.body.appendChild(warning.dialog);
    await h.settle();
    expect(h.playCalls).toBe(1);

    h.advance(10_000);
    h.setState(2);
    h.dispatch('pause');
    expect(h.playCalls).toBe(1);

    warning.open();
    h.advance(STILL_THERE_SCAN_MS);
    expect(warning.closeCalls).toBe(2);
    expect(h.playCalls).toBe(1);
    h.controller.dispose();
  });

  test('does not resume if the warning reappears within 60s of a resume', async () => {
    const h = createHarness(1);
    h.setState(2);
    h.dispatch('pause');
    const warning = h.createDialog({ leaveOrphan: true });
    warning.open();
    h.document.body.appendChild(warning.dialog);
    await h.settle();
    expect(h.playCalls).toBe(1);

    h.advance(STILL_THERE_COOLDOWN_MS - 30_000);
    warning.open();
    h.advance(STILL_THERE_SCAN_MS);
    expect(warning.closeCalls).toBe(2);

    h.setState(2);
    h.dispatch('pause');
    expect(h.playCalls).toBe(1);
    h.controller.dispose();
  });
});

test.describe('still there guard: dismiss plugin handoff', () => {
  test('resumes and cleans the backdrop when the dismiss plugin announces it', async () => {
    const h = createHarness(1);
    h.setState(2);
    h.dispatch('pause');
    const warning = h.createDialog({ leaveOrphan: true });
    warning.open();
    h.document.body.appendChild(warning.dialog);

    simulatePluginDismiss(h);

    expect(warning.closeCalls).toBe(2);
    expect(h.playCalls).toBe(1);
    expect(h.state).toBe(1);
    expect(warning.backdrop?.isConnected).toBe(false);
    expect(
      h.document.querySelectorAll('tp-yt-iron-overlay-backdrop').length,
    ).toBe(0);
    await h.settle();
    expect(h.playCalls).toBe(1);
    h.controller.dispose();
  });

  test('does not resume from the plugin announcement when the user paused', async () => {
    const h = createHarness(1);
    h.controller.notifyUserIntent();
    h.setState(2);
    h.dispatch('pause');
    const warning = h.createDialog({ leaveOrphan: true });
    warning.open();
    h.document.body.appendChild(warning.dialog);

    simulatePluginDismiss(h);

    expect(warning.closeCalls).toBe(2);
    expect(h.playCalls).toBe(0);
    expect(h.state).toBe(2);
    expect(warning.backdrop?.isConnected).toBe(false);
    expect(
      h.document.querySelectorAll('tp-yt-iron-overlay-backdrop').length,
    ).toBe(0);
    await h.settle();
    expect(h.playCalls).toBe(0);
    h.controller.dispose();
  });

  test('closing the warning twice is harmless', async () => {
    const h = createHarness(1);
    h.setState(2);
    h.dispatch('pause');
    const warning = h.createDialog({ leaveOrphan: true });
    warning.open();
    h.document.body.appendChild(warning.dialog);

    simulatePluginDismiss(h);
    expect(warning.closeCalls).toBe(2);
    expect(h.playCalls).toBe(1);
    expect(warning.backdrop?.isConnected).toBe(false);

    expect(() => simulatePluginDismiss(h)).not.toThrow();
    expect(warning.closeCalls).toBe(3);
    expect(h.playCalls).toBe(1);
    expect(h.state).toBe(1);
    expect(warning.backdrop?.isConnected).toBe(false);
    await h.settle();
    expect(
      h.document.querySelectorAll('tp-yt-iron-overlay-backdrop').length,
    ).toBe(0);
    h.controller.dispose();
  });
});
