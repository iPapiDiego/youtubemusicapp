import { expect, test } from '@playwright/test';

import {
  decideBackgroundThrottling,
  deriveSurfaceFlags,
  isDocumentOccluded,
  type ThrottlingPolicyInput,
} from './host-visibility';

test.describe('isDocumentOccluded', () => {
  test('only "hidden" means occluded', () => {
    expect(isDocumentOccluded('hidden')).toBe(true);
    expect(isDocumentOccluded('visible')).toBe(false);
    expect(isDocumentOccluded(undefined)).toBe(false);
    expect(isDocumentOccluded(null)).toBe(false);
    expect(isDocumentOccluded('')).toBe(false);
  });
});

test.describe('deriveSurfaceFlags', () => {
  test('visible window: nothing set', () => {
    expect(
      deriveSurfaceFlags({
        hostHidden: false,
        occluded: false,
        detachedByStall: false,
      }),
    ).toEqual({ notVisible: false, hostHiddenAttr: false, detached: false });
  });

  test('minimized or hidden by the host', () => {
    expect(
      deriveSurfaceFlags({
        hostHidden: true,
        occluded: false,
        detachedByStall: false,
      }),
    ).toEqual({ notVisible: true, hostHiddenAttr: true, detached: true });
  });

  test('covered by another window or app: same flags as hidden', () => {
    expect(
      deriveSurfaceFlags({
        hostHidden: false,
        occluded: true,
        detachedByStall: false,
      }),
    ).toEqual({ notVisible: true, hostHiddenAttr: true, detached: true });
  });

  test('stall detach does not pause CSS animations (window is on screen)', () => {
    expect(
      deriveSurfaceFlags({
        hostHidden: false,
        occluded: false,
        detachedByStall: true,
      }),
    ).toEqual({ notVisible: false, hostHiddenAttr: false, detached: true });
  });

  test('recovers when every cause is gone', () => {
    const covered = deriveSurfaceFlags({
      hostHidden: false,
      occluded: true,
      detachedByStall: false,
    });
    const back = deriveSurfaceFlags({
      hostHidden: false,
      occluded: false,
      detachedByStall: false,
    });
    expect(covered.detached).toBe(true);
    expect(back.detached).toBe(false);
    expect(back.hostHiddenAttr).toBe(false);
  });
});

test.describe('decideBackgroundThrottling', () => {
  const base: ThrottlingPolicyInput = {
    forcedByUser: false,
    hiddenSavingEnabled: true,
    hasAuxiliaryWindow: false,
    shownOnce: true,
  };

  test('on once the window has been shown', () => {
    expect(decideBackgroundThrottling(base)).toBe(true);
  });

  test('off before the first show (startup load stays at full speed)', () => {
    expect(decideBackgroundThrottling({ ...base, shownOnce: false })).toBe(
      false,
    );
  });

  test('off while PiP / full-screen lyrics mirror the video', () => {
    expect(decideBackgroundThrottling({ ...base, hasAuxiliaryWindow: true })).toBe(
      false,
    );
  });

  test('back on when the auxiliary window closes', () => {
    expect(decideBackgroundThrottling({ ...base, hasAuxiliaryWindow: false })).toBe(
      true,
    );
  });

  test('kill switch restores the old behaviour', () => {
    expect(decideBackgroundThrottling({ ...base, hiddenSavingEnabled: false })).toBe(
      false,
    );
  });

  test('the user-forced throttling option always wins', () => {
    expect(
      decideBackgroundThrottling({
        forcedByUser: true,
        hiddenSavingEnabled: false,
        hasAuxiliaryWindow: true,
        shownOnce: false,
      }),
    ).toBe(true);
  });
});
