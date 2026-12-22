import { expect, test } from '@playwright/test';
import { Window } from 'happy-dom';

import { PROMO_DIALOG_SCAN_MS, setupPromoDialog } from './promo-dialog';

type StubDialog = HTMLElement & {
  opened: boolean;
  close?: () => void;
};

const createHarness = () => {
  const window = new Window({ url: 'https://music.youtube.com/' });
  const doc = window.document as unknown as Document;
  const container = doc.createElement('ytmusic-popup-container');
  doc.body.appendChild(container);
  const layout = doc.createElement('ytmusic-app-layout');
  doc.body.appendChild(layout);

  const intervals = new Map<number, { callback: () => void; ms: number }>();
  let nextId = 1;

  // Mimics YTM: `opened` is a property only (never reflected to an attribute),
  // and closing the promo dialog lifts `inert` from the app layout.
  const createDialog = (rendererTag: string | null) => {
    const dialog = doc.createElement('tp-yt-paper-dialog') as StubDialog;
    let closeCalls = 0;
    dialog.opened = false;
    dialog.close = () => {
      closeCalls++;
      dialog.opened = false;
      layout.removeAttribute('inert');
    };
    if (rendererTag) dialog.appendChild(doc.createElement(rendererTag));
    container.appendChild(dialog);
    return {
      dialog,
      open: () => {
        dialog.opened = true;
        layout.setAttribute('inert', '');
      },
      get closeCalls() {
        return closeCalls;
      },
    };
  };

  const setup = () =>
    setupPromoDialog({
      document: doc,
      setInterval: (callback, ms) => {
        const id = nextId++;
        intervals.set(id, { callback, ms });
        return id;
      },
      clearInterval: (handle) => {
        intervals.delete(handle as number);
      },
    });

  const tick = () => {
    for (const { callback } of intervals.values()) callback();
  };

  return { doc, layout, intervals, createDialog, setup, tick };
};

const PROMO = 'ytmusic-mealbar-promo-renderer';

test('C1: closes a promo dialog once it opens and clicks work again', () => {
  const h = createHarness();
  const promo = h.createDialog(PROMO);
  h.setup();

  promo.open();
  h.tick();

  expect(promo.closeCalls).toBe(1);
  expect(promo.dialog.opened).toBe(false);
  expect(h.layout.hasAttribute('inert')).toBe(false);
  expect([...h.intervals.values()].map((timer) => timer.ms)).toEqual([
    PROMO_DIALOG_SCAN_MS,
  ]);
});

test('C2: closes a dialog that was already open at startup', () => {
  const h = createHarness();
  const promo = h.createDialog(PROMO);
  promo.open();

  h.setup();

  expect(promo.closeCalls).toBe(1);
});

test('C2: closes the same dialog again when it reopens', () => {
  const h = createHarness();
  const promo = h.createDialog(PROMO);
  h.setup();

  promo.open();
  h.tick();
  h.tick();
  promo.open();
  h.tick();

  expect(promo.closeCalls).toBe(2);
});

test('C2: closes when the renderer is added after the dialog opened', () => {
  const h = createHarness();
  const promo = h.createDialog(null);
  h.setup();
  promo.open();
  h.tick();
  expect(promo.closeCalls).toBe(0);

  promo.dialog.appendChild(h.doc.createElement(PROMO));
  h.tick();

  expect(promo.closeCalls).toBe(1);
});

test('C3: leaves every other dialog alone', () => {
  const h = createHarness();
  const others = [
    'ytmusic-add-to-playlist-renderer',
    'ytmusic-unified-share-panel-renderer',
    'yt-confirm-dialog-renderer',
    'ytmusic-you-there-renderer',
    'ytmusic-dismissable-dialog-renderer',
  ].map((tag) => h.createDialog(tag));
  for (const other of others) other.open();
  // A closed promo must not close its open neighbours either.
  const closedPromo = h.createDialog(PROMO);

  h.setup();
  h.tick();

  for (const other of others) {
    expect(other.closeCalls).toBe(0);
    expect(other.dialog.opened).toBe(true);
  }
  expect(closedPromo.closeCalls).toBe(0);
  expect(h.layout.hasAttribute('inert')).toBe(true);
});

test('survives a missing or throwing close()', () => {
  const h = createHarness();
  const withoutClose = h.createDialog(PROMO);
  withoutClose.dialog.close = undefined;
  const throwing = h.createDialog(PROMO);
  throwing.dialog.close = () => {
    throw new Error('boom');
  };
  const healthy = h.createDialog(PROMO);
  for (const promo of [withoutClose, throwing, healthy]) promo.open();

  expect(() => h.setup()).not.toThrow();

  expect(healthy.closeCalls).toBe(1);
  expect(withoutClose.dialog.isConnected).toBe(true);
  expect(throwing.dialog.isConnected).toBe(true);
});

test('dispose stops scanning', () => {
  const h = createHarness();
  const promo = h.createDialog(PROMO);
  const controller = h.setup();

  controller.dispose();
  promo.open();
  h.tick();
  controller.scan();

  expect(h.intervals.size).toBe(0);
  expect(promo.closeCalls).toBe(0);
});
