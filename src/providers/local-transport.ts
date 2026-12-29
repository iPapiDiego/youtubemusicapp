/**
 * Destino de las órdenes de reproducción mientras suena la música local: las que
 * llegan de song-controls, del teclado o del sistema van a quien suena.
 */
export interface LocalTransport {
  isActive(): boolean;
  resume(): void;
  pause(): void;
  toggle(): void;
  next(): void;
  previous(): void;
  seekTo(seconds: number): void;
  seekBy(seconds: number): void;
  setShuffle(value?: boolean): void;
  cycleRepeat(times?: number): void;
}

let transport: LocalTransport | null = null;

export const setLocalTransport = (value: LocalTransport | null) => {
  transport = value;
};

/** El transporte local, solo si ahora mismo manda. */
export const activeLocalTransport = (): LocalTransport | null =>
  transport?.isActive() ? transport : null;

export const LOCAL_AUDIO_ATTR = 'data-local-music-active';
export const LOCAL_AUDIO_EVENT = 'peard:local-music';
