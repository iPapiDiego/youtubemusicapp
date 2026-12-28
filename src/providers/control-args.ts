/**
 * Controles que reciben un valor. Los enlaces youtubemusic:// lo entregan como
 * cadena y el resto (API local, menús, MPRIS) como número o booleano.
 */
type ArgsType<T> = T | string | string[] | undefined;

const parseNumber = (args: ArgsType<number>) => {
  const raw = Array.isArray(args) ? args[0] : args;
  if (typeof raw === 'string' && raw.trim() === '') return null;
  if (typeof raw !== 'number' && typeof raw !== 'string') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
};

const parseBoolean = (args: ArgsType<boolean>) => {
  if (typeof args === 'boolean') return args;
  if (Array.isArray(args)) return args[0] === 'true';
  if (args === 'true' || args === 'false') return args === 'true';
  return null;
};

export const createValueControls = (
  send: (channel: string, value: unknown) => void,
  setFullScreen: (value: boolean) => void,
) => {
  const sendNumber = (
    channel: string,
    args: ArgsType<number>,
    adjust: (value: number) => number = (value) => value,
  ) => {
    const value = parseNumber(args);
    if (value !== null) send(channel, adjust(value));
  };

  return {
    seekTo: (seconds: ArgsType<number>) => sendNumber('peard:seek-to', seconds),
    goBack: (seconds: ArgsType<number>) =>
      sendNumber('peard:seek-by', seconds, (value) => -value),
    goForward: (seconds: ArgsType<number>) =>
      sendNumber('peard:seek-by', seconds),
    switchRepeat: (n: ArgsType<number> = 1) =>
      sendNumber('peard:switch-repeat', n),
    setVolume: (volume: ArgsType<number>) =>
      sendNumber('peard:update-volume', volume, (value) =>
        Math.min(100, Math.max(0, value)),
      ),
    setFullscreen: (isFullscreen: ArgsType<boolean>) => {
      const value = parseBoolean(isFullscreen);
      if (value !== null) {
        setFullScreen(value);
        send('peard:click-fullscreen-button', value);
      }
    },
  };
};
