export type LocalKeyAction =
  | 'toggle'
  | 'next'
  | 'previous'
  | 'back'
  | 'forward'
  | 'shuffle'
  | 'repeat'
  /** Se pulsa el botón enfocado, sin que la tecla llegue a YouTube. */
  | 'click'
  /** La tecla no hace nada ni llega a YouTube. */
  | 'swallow';

/**
 * Qué hay enfocado: botón o enlace, fila de la lista local, otro elemento
 * interactivo o nada.
 */
export type LocalKeyTarget = 'button' | 'row' | 'other' | 'none';

const actions: Record<string, LocalKeyAction> = {
  ';': 'toggle',
  'j': 'next',
  'k': 'previous',
  'h': 'back',
  'l': 'forward',
  's': 'shuffle',
  'r': 'repeat',
  // «Me gusta» y «No me gusta» irían a la canción de YouTube en pausa.
  '+': 'swallow',
  '_': 'swallow',
};

/** `null`: la tecla sigue su camino. */
export const localKeyAction = (
  key: string,
  shift: boolean,
  target: () => LocalKeyTarget,
): LocalKeyAction | null => {
  if (key === ' ' || key === 'Enter') {
    const focused = target();
    if (focused === 'button') return 'click';
    if (key === 'Enter' || focused === 'other') return null;
    return focused === 'row' ? 'swallow' : 'toggle';
  }
  const name = key.length === 1 ? key.toLowerCase() : key;
  if (shift && name === 'n') return 'next';
  if (shift && name === 'p') return 'previous';
  return actions[name] ?? null;
};
