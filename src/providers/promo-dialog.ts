/** YouTube's promo notice; the theme can clip it into an invisible dialog. */
export const PROMO_RENDERER_TAG = 'ytmusic-mealbar-promo-renderer';
export const PROMO_DIALOG_TAG = 'tp-yt-paper-dialog';
/** Low-cost scan: dialogs live deep inside ytmusic-popup-container. */
export const PROMO_DIALOG_SCAN_MS = 500;

type TimerHandle = unknown;

interface DialogLike extends Element {
  opened?: boolean;
  close?: () => void;
}

export interface PromoDialogEnvironment {
  document: Document;
  setInterval: (callback: () => void, delayMs: number) => TimerHandle;
  clearInterval: (handle: TimerHandle) => void;
}

export interface PromoDialogController {
  scan: () => void;
  dispose: () => void;
}

/**
 * Closes YouTube Music's promo dialog. While it is open YTM marks the app
 * layout as `inert`, so no click reaches the page; closing it lifts that.
 */
export const setupPromoDialog = (
  overrides: Partial<PromoDialogEnvironment> = {},
): PromoDialogController => {
  const doc = overrides.document ?? document;
  const startInterval =
    overrides.setInterval ??
    ((callback, ms) => window.setInterval(callback, ms));
  const stopInterval =
    overrides.clearInterval ??
    ((handle) => window.clearInterval(handle as number));

  let disposed = false;

  const scan = (): void => {
    if (disposed) return;
    // Live collection: empty (and almost free) when there is no promo.
    for (const renderer of Array.from(
      doc.getElementsByTagName(PROMO_RENDERER_TAG),
    )) {
      const dialog = renderer.closest<DialogLike>(PROMO_DIALOG_TAG);
      // `opened` is not reflected as an attribute on this dialog.
      if (dialog?.opened !== true) continue;
      try {
        dialog.close?.();
      } catch {
        // The theme keeps the promo fully visible, so it can be closed by hand.
      }
    }
  };

  const scanTimer = startInterval(scan, PROMO_DIALOG_SCAN_MS);
  scan();

  return {
    scan,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      stopInterval(scanTimer);
    },
  };
};
