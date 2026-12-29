// Contrato de la música local. Solo tipos.
// Las pruebas fijan estos nombres; cada módulo debe exportar lo que dice su
// interfaz `*Module`.

export type LocalFormat =
  | 'mp3'
  | 'm4a'
  | 'flac'
  | 'wav'
  | 'ogg'
  | 'opus'
  // Estos necesitan FFmpeg.
  | 'wma'
  | 'alac'
  | 'aiff'
  | 'ape';

/** Lo único que sale del proceso principal hacia la vista: sin rutas. */
export interface LocalTrack {
  /** Aleatorio, opaco (`[A-Za-z0-9_-]{16,}`) y estable entre escaneos. */
  id: string;
  /** Etiqueta o, si no hay, nombre del archivo sin extensión. */
  title: string;
  /** Vacío si no hay etiqueta. */
  artist: string;
  album: string;
  /** Segundos; 0 si no se conoce. */
  duration: number;
  format: LocalFormat;
  available: boolean;
}

/** Entrada del índice: privada del proceso principal. */
export interface IndexEntry extends LocalTrack {
  root: string;
  relativePath: string;
  size: number;
  mtimeMs: number;
}

export interface LibraryIndex {
  version: 1;
  entries: IndexEntry[];
  /** Solo en el resultado del escaneo: raíces sin permiso de lectura. */
  unreadable?: string[];
  /** Solo en el resultado del escaneo: raíces sin ningún elemento dentro. */
  empty?: string[];
}

export interface ScanOptions {
  /** Entrega parcial y pública (sin rutas), en lotes de 1000 como mucho. */
  onBatch?: (tracks: LocalTrack[]) => void;
  /** Cancelado: la promesa se resuelve conservando todo `previous`. */
  signal?: AbortSignal;
  previous?: LibraryIndex;
}

export interface LibraryModule {
  scanFolders: (
    roots: string[],
    options?: ScanOptions,
  ) => Promise<LibraryIndex>;
}

export interface IndexStoreModule {
  saveIndex: (file: string, index: LibraryIndex) => Promise<void>;
  /** `undefined` si falta, está corrupto o no tiene la forma esperada. */
  loadIndex: (file: string) => Promise<LibraryIndex | undefined>;
}

export type LocalMediaUrl = `glassy-local://track/${string}`;

export interface MediaSource {
  path: string;
  /** Carpeta autorizada que debe contener a `path` tras `realpath`. */
  root: string;
}

export interface MediaProtocolModule {
  createMediaHandler: (deps: {
    resolve: (id: string) => Promise<MediaSource | undefined>;
    decoder?: import('./decoder').Decoder;
  }) => (request: Request) => Promise<Response>;
}

export type RepeatMode = 'off' | 'all' | 'one';

export interface LocalQueue {
  readonly ids: readonly string[];
  /** `null`: cola terminada o vacía. */
  readonly currentId: string | null;
  readonly shuffle: boolean;
  readonly repeat: RepeatMode;
}

export interface QueueModule {
  createQueue: (
    ids: string[],
    options?: {
      startId?: string;
      shuffle?: boolean;
      repeat?: RepeatMode;
      /** Como `Math.random`; inyectable. */
      random?: () => number;
    },
  ) => LocalQueue;
  /** `auto`: la canción acabó sola (solo entonces manda «repetir una»). */
  next: (
    queue: LocalQueue,
    isAvailable: (id: string) => boolean,
    options?: { auto?: boolean },
  ) => LocalQueue;
  previous: (
    queue: LocalQueue,
    isAvailable: (id: string) => boolean,
  ) => LocalQueue;
  setShuffle: (
    queue: LocalQueue,
    shuffle: boolean,
    random?: () => number,
  ) => LocalQueue;
  setRepeat: (queue: LocalQueue, repeat: RepeatMode) => LocalQueue;
}

export type PlaybackSource = 'youtube' | 'local';

export interface TransportControls {
  pause: () => void;
  next: () => void;
  previous: () => void;
  seekTo: (seconds: number) => void;
}

export interface OwnerDeps {
  youtube: TransportControls & {
    play: () => void;
    isPaused: () => boolean;
  };
  local: TransportControls & {
    /** Con id carga y reproduce esa pista; sin id, reanuda. */
    play: (id?: string) => void;
  };
}

export interface PlaybackOwner {
  current: () => PlaybackSource;
  playLocal: (id: string) => void;
  /** Lo que informa YouTube cada vez que cambia su estado de pausa. */
  youtubeStateChanged: (isPaused: boolean) => void;
  play: () => void;
  pause: () => void;
  next: () => void;
  previous: () => void;
  seekTo: (seconds: number) => void;
}

export interface OwnerModule {
  createPlaybackOwner: (deps: OwnerDeps) => PlaybackOwner;
}

export type SongConsumer =
  | 'discord'
  | 'scrobbler'
  | 'lyrics'
  | 'api-server'
  | 'amuse'
  | 'tuna-obs'
  | 'lumiastream';

export interface LocalPlaybackState {
  track: LocalTrack;
  isPaused: boolean;
  elapsedSeconds: number;
}

/** Lo máximo que un consumidor externo puede saber de una pista local. */
export interface GenericSong {
  title: 'Música local';
  artist: '';
  videoId: '';
  isPaused: boolean;
  elapsedSeconds: number;
  songDuration: number;
}

export interface PrivacyModule {
  /** `null`: ese consumidor no recibe nada. Solo Discord recibe algo. */
  projectLocalSong: (
    consumer: SongConsumer,
    state: LocalPlaybackState,
  ) => GenericSong | null;
}

/** Folder labels and IDs only; filesystem locations stay in the main process. */
export interface LocalFolder {
  id: string;
  name: string;
  available: boolean;
}
export interface LocalLibraryState {
  folders: LocalFolder[];
  scanning: boolean;
  warning: 'folder-unavailable' | 'folder-unreadable' | 'scan-failed' | null;
  /** Solo en la respuesta de añadir: la carpeta ya estaba dentro de esta. */
  inside?: string;
}
/** Una carpeta como lista de reproducción: etiquetas e ids, sin rutas. */
export interface LocalList {
  id: string;
  name: string;
  /** Carpeta contenedora; solo si otra lista se llama igual. */
  detail: string;
  /** La carpeta añadida a la que pertenece (la única que se puede quitar). */
  folderId: string;
  folderName: string;
  subfolder: boolean;
  count: number;
  duration: number;
  available: boolean;
  /** Ids de canciones para la carátula o el mosaico. */
  covers: string[];
}
export interface LocalLibraryQuery {
  /** Id de lista; sin él, todas las canciones. */
  list?: string;
  offset?: number;
  limit?: number;
  search?: string;
  order?: 'title' | 'artist' | 'album';
}
export interface LocalLibraryPage {
  tracks: LocalTrack[];
  total: number;
}
export interface LocalMusicApi {
  chooseFolder(): Promise<LocalLibraryState>;
  removeFolder(id: string): Promise<LocalLibraryState>;
  rescan(): Promise<LocalLibraryState>;
  page(query?: LocalLibraryQuery): Promise<LocalLibraryPage>;
  state(): Promise<LocalLibraryState>;
  lists(): Promise<LocalList[]>;
  subscribe(listener: (state: LocalLibraryState) => void): () => void;
}

export type LocalPlayerWarning =
  | 'skipped'
  | 'none-playable'
  | 'unavailable'
  | 'youtube-not-paused';

export interface LocalPlayerState {
  owner: PlaybackSource;
  /** Esperando a que YouTube quede en pausa. */
  waiting: boolean;
  track: LocalTrack | null;
  paused: boolean;
  currentTime: number;
  duration: number;
  shuffle: boolean;
  repeat: RepeatMode;
  queue: LocalTrack[];
  /** La misma lista en el orden en que va a sonar (aleatorio incluido). */
  order: LocalTrack[];
  warning: LocalPlayerWarning | null;
}

/** API de reproducción para la vista (mundo principal de la página). */
export interface LocalMusicPlayerApi {
  play(
    tracks: LocalTrack[],
    startId?: string,
    options?: { shuffle?: boolean; repeat?: RepeatMode },
  ): void;
  /** Salta a una canción de la cola sin rehacerla. */
  jump(id: string): void;
  toggle(): void;
  pause(): void;
  resume(): void;
  next(): void;
  previous(): void;
  seekTo(seconds: number): void;
  setShuffle(value?: boolean): void;
  setRepeat(mode: RepeatMode): void;
  stop(): void;
  state(): LocalPlayerState;
  subscribe(listener: (state: LocalPlayerState) => void): () => void;
  /** Carátula ya cargada o `null`; nunca más de 3 peticiones a la vez. */
  loadCover(id: string): Promise<HTMLImageElement | null>;
}

declare global {
  interface Window {
    localMusic?: LocalMusicApi;
    localMusicPlayer?: LocalMusicPlayerApi;
  }
}
