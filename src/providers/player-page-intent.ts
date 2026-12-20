/** Whether an interaction with the player bar asks to expand it. */
export const isPlayerPageIntent = (target: Element): boolean => {
  if (target.closest('.toggle-player-page-button')) return true;
  if (!target.closest('ytmusic-player-bar')) return false;
  return !target.closest(
    'button, input, [role="button"], [role="slider"], ytmusic-player-queue, tp-yt-paper-slider, ytmusic-like-button-renderer',
  );
};

/** Keep automatic video playback from expanding a closed player. */
export const setupPlayerPageIntent = (): void => {
  let layout: Element | null = null;
  let open = false;
  let allowOpening = location.pathname === '/watch';
  let closing = false;
  let restoreFrame = 0;
  let intentTimer: number | undefined;
  const permitOpening = () => {
    allowOpening = !open;
    window.clearTimeout(intentTimer);
    intentTimer = window.setTimeout(() => {
      allowOpening = false;
    }, 2000);
  };
  const style = document.createElement('style');
  style.textContent = `html[data-player-page-auto-closing] ytmusic-app-layout,
html[data-player-page-auto-closing] ytmusic-player-page,
html[data-player-page-auto-closing] ytmusic-player-bar { transition: none !important; animation: none !important; }`;
  document.head.append(style);

  document.addEventListener(
    'click',
    (event) => {
      if (closing || !(event.target instanceof Element)) return;
      if (isPlayerPageIntent(event.target)) permitOpening();
      else if (event.isTrusted) allowOpening = false;
    },
    true,
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      )
        return;
      if (!(event.target instanceof Element)) return;
      const editable = event.target.closest(
        'input, textarea, [contenteditable="true"]',
      );
      if (
        (event.key.toLowerCase() === 'q' && !editable) ||
        ((event.key === 'Enter' || event.key === ' ') &&
          isPlayerPageIntent(event.target))
      ) {
        permitOpening();
      }
    },
    true,
  );
  window.addEventListener('popstate', () => {
    allowOpening = location.pathname === '/watch';
  });

  const update = () => {
    if (!layout) return;
    const nowOpen =
      layout.getAttribute('player-ui-state') === 'PLAYER_PAGE_OPEN' ||
      layout.hasAttribute('player-page-open');
    if (nowOpen && !open) {
      if (allowOpening) {
        allowOpening = false;
        open = true;
        return;
      }
      const toggle = document.querySelector<HTMLElement>(
        '.toggle-player-page-button',
      );
      if (!toggle) return;
      closing = true;
      document.documentElement.setAttribute(
        'data-player-page-auto-closing',
        '',
      );
      toggle.click();
      closing = false;
      if (restoreFrame) cancelAnimationFrame(restoreFrame);
      restoreFrame = requestAnimationFrame(() => {
        restoreFrame = requestAnimationFrame(() => {
          document.documentElement.removeAttribute(
            'data-player-page-auto-closing',
          );
          restoreFrame = 0;
        });
      });
      return;
    }
    if (!nowOpen) open = false;
  };
  const layoutObserver = new MutationObserver(update);
  const findLayout = () => {
    const next = document.querySelector('ytmusic-app-layout');
    if (!next || next === layout) return;
    layoutObserver.disconnect();
    layout = next;
    open =
      layout.getAttribute('player-ui-state') === 'PLAYER_PAGE_OPEN' ||
      layout.hasAttribute('player-page-open');
    if (open) allowOpening = false;
    layoutObserver.observe(layout, {
      attributes: true,
      attributeFilter: ['player-ui-state', 'player-page-open'],
    });
    update();
  };
  findLayout();
  if (!layout) {
    const documentObserver = new MutationObserver(() => {
      findLayout();
      if (layout) documentObserver.disconnect();
    });
    documentObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  }
};
