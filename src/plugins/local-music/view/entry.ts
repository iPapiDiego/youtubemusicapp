// «Música local» en el menú lateral, abierto y compacto. Se usa el mismo
// componente que las demás entradas para heredar el tema.
import { ENTRY_ICON, ENTRY_ICON_ACTIVE } from './icons';
import { ensureSingleEntry, isLibraryData } from './logic';

const MARK = 'data-local-music-entry';
type Entry = HTMLElement & {
  data?: unknown;
  active?: boolean;
  isPrimary?: boolean;
  isCollapsed?: boolean;
};

export const createSidebarEntry = (label: () => string, open: () => void) => {
  let active = false;
  let frame = 0;
  let disposed = false;
  let stolen: Entry[] = [];
  // El icono relleno no sigue a «active» cuando se cambia desde fuera.
  const fillIcon = (entry: Entry, value: boolean) => {
    const icon = entry.querySelector<HTMLElement & { active?: boolean }>(
      'yt-icon',
    );
    if (icon) icon.active = value;
  };
  const observed = new Set<Node>();

  const paint = (entry: Element) => {
    const path = entry.querySelector('yt-icon path');
    const d = active ? ENTRY_ICON_ACTIVE : ENTRY_ICON;
    if (!path) return;
    if (path.getAttribute('d') !== d) path.setAttribute('d', d);
    path.setAttribute('fill-rule', 'evenodd');
    for (const extra of path.parentElement!.querySelectorAll('path'))
      if (extra !== path) extra.remove();
  };

  const create = (mini: boolean) => {
    const entry = document.createElement(
      'ytmusic-guide-entry-renderer',
    ) as Entry;
    entry.setAttribute(MARK, '');
    entry.isPrimary = true;
    if (mini) entry.isCollapsed = true;
    const activate = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      open();
    };
    entry.addEventListener('click', activate);
    entry.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') activate(event);
    });
    return entry;
  };

  const syncActive = () => {
    const entries = document.querySelectorAll<Entry>(
      'ytmusic-guide-entry-renderer',
    );
    for (const entry of entries) {
      const ours = entry.hasAttribute(MARK);
      if (ours) {
        entry.toggleAttribute('active', active);
        entry
          .querySelector('tp-yt-paper-item')
          ?.setAttribute('aria-current', String(active));
        paint(entry);
      } else if (active && entry.hasAttribute('active')) {
        // El resaltado sale de la propiedad, no solo del atributo.
        entry.active = false;
        entry.removeAttribute('active');
        fillIcon(entry, false);
        entry
          .querySelector('tp-yt-paper-item')
          ?.setAttribute('aria-current', 'false');
        stolen.push(entry);
      }
    }
  };

  const schedule = () => {
    // Sin requestAnimationFrame: con la ventana oculta no llega ningún cuadro.
    if (!disposed) frame ||= window.setTimeout(sync, 50);
  };
  const observer = new MutationObserver(schedule);
  const watch = (node: Node | null, subtree: boolean) => {
    if (!node || observed.has(node)) return;
    observed.add(node);
    observer.observe(node, { childList: true, subtree });
  };

  const sync = () => {
    frame = 0;
    const layout = document.querySelector('ytmusic-app-layout');
    // Solo la llegada del menú compacto y los dos menús, no todo el documento.
    watch(layout, false);
    watch(layout?.querySelector('#mini-guide') ?? null, true);
    for (const guide of document.querySelectorAll('ytmusic-guide-renderer')) {
      watch(guide, true);
      const items = guide.querySelector(
        'ytmusic-guide-section-renderer #items',
      );
      if (!items?.querySelector('ytmusic-guide-entry-renderer')) continue;
      let added = false;
      const entry = ensureSingleEntry<Entry>({
        find: () => [...guide.querySelectorAll<Entry>(`[${MARK}]`)],
        create: () => create(guide.id === 'mini-guide-renderer'),
        append: (created) => {
          items.appendChild(created);
          added = true;
        },
        remove: (extra) => extra.remove(),
      });
      if (added)
        entry.data = {
          // Sin esto el componente no dibuja el icono ni el estilo principal.
          isPrimary: true,
          formattedTitle: { runs: [{ text: label() }] },
          icon: { iconType: 'TAB_BOOKMARK' },
        };
      // Justo después de «Biblioteca», nunca entre las listas del usuario.
      const library = [
        ...guide.querySelectorAll<Entry>(
          `ytmusic-guide-entry-renderer:not([${MARK}])`,
        ),
      ].find((other) => isLibraryData(other.data));
      if (library && library.nextElementSibling !== entry) library.after(entry);
      paint(entry);
      if (added) schedule();
    }
    syncActive();
  };

  sync();

  return {
    sync: schedule,
    setActive(value: boolean) {
      if (active === value) return;
      active = value;
      if (!value) {
        // Si YouTube ya marcó otra entrada al navegar, manda la suya.
        const taken = document.querySelector(
          `ytmusic-guide-entry-renderer[active]:not([${MARK}])`,
        );
        for (const entry of stolen) {
          if (!taken) {
            entry.active = true;
            entry.setAttribute('active', '');
            entry
              .querySelector('tp-yt-paper-item')
              ?.setAttribute('aria-current', 'true');
          }
          fillIcon(entry, entry.hasAttribute('active'));
        }
        stolen = [];
      }
      syncActive();
      schedule();
    },
    dispose() {
      disposed = true;
      observer.disconnect();
      observed.clear();
      window.clearTimeout(frame);
      this.setActive(false);
      for (const entry of document.querySelectorAll(`[${MARK}]`))
        entry.remove();
    },
  };
};
