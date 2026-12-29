import { randomBytes } from 'node:crypto';
import {
  readFile,
  lstat,
  rename,
  stat,
  unlink,
  writeFile,
  realpath,
} from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

import { decodeTrack } from './entities';
import { loadIndex, saveIndex } from './index-store';
import { buildLists, listId, listSegment } from './lists';
import { moveEntries, pathInside } from './nesting';

import type {
  LibraryIndex,
  LocalFolder,
  LocalLibraryPage,
  LocalLibraryQuery,
  LocalLibraryState,
  LocalList,
  LocalTrack,
  MediaSource,
} from './types';

interface Root {
  id: string;
  path: string;
  available: boolean;
}
interface Deps {
  dataDir: string;
  workerPath: string;
  choose: () => Promise<string | undefined>;
  notify: (state: LocalLibraryState) => void;
  folderAvailable?: (path: string) => Promise<boolean>;
  workerFactory?: (
    file: string,
    data: { roots: string[]; previous: LibraryIndex },
  ) => Worker;
}
const idPattern = /^[A-Za-z0-9_-]{16,64}$/;
const collator = new Intl.Collator(undefined, {
  sensitivity: 'base',
  numeric: true,
});
const emptyIndex = (): LibraryIndex => ({ version: 1, entries: [] });
const publicTrack = ({
  id,
  title,
  artist,
  album,
  duration,
  format,
  available,
}: LibraryIndex['entries'][number]): LocalTrack => ({
  id,
  title,
  artist,
  album,
  duration,
  format,
  available,
});

export class LocalMusicService {
  private roots: Root[] = [];
  private index: LibraryIndex = emptyIndex();
  private worker: Worker | undefined;
  private generation = 0;
  private stopped = false;
  private scanning = false;
  private checking = false;
  private choosing = false;
  private warning: LocalLibraryState['warning'] = null;
  private persistenceFailed = false;
  private scanFailed = false;
  private unreadable = new Set<string>();
  /** El usuario pidió releer: las carpetas vacías ya se pueden purgar. */
  private purgeEmpty = false;
  private pendingSave: Promise<void> = Promise.resolve();
  private mutations: Promise<void> = Promise.resolve();
  private retirement: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly rootFile: string;
  private readonly indexFile: string;
  constructor(private readonly deps: Deps) {
    this.rootFile = path.join(deps.dataDir, 'local-music-folders.json');
    this.indexFile = path.join(deps.dataDir, 'local-music-index.json');
  }
  private snapshot(): LocalLibraryState {
    return {
      folders: this.roots.map(
        ({ id, path: folder, available }): LocalFolder => ({
          id,
          name: path.basename(folder) || 'Música',
          available,
        }),
      ),
      scanning: this.scanning,
      warning: this.warning,
    };
  }
  state(): LocalLibraryState {
    return this.snapshot();
  }
  private publish(): void {
    if (!this.stopped) this.deps.notify(this.snapshot());
  }
  private availabilityWarning(): LocalLibraryState['warning'] {
    if (this.roots.some((root) => !root.available)) return 'folder-unavailable';
    if (this.roots.some((root) => this.unreadable.has(root.path)))
      return 'folder-unreadable';
    return this.persistenceFailed || this.scanFailed ? 'scan-failed' : null;
  }
  private saveCurrentIndex(): Promise<void> {
    const snapshot: LibraryIndex = {
      version: 1,
      entries: [...this.index.entries],
    };
    this.pendingSave = this.pendingSave
      .catch(() => undefined)
      .then(async () => {
        try {
          await saveIndex(this.indexFile, snapshot);
          const wasFailed = this.persistenceFailed;
          this.persistenceFailed = false;
          if (wasFailed && !this.scanning) {
            this.warning = this.availabilityWarning();
            this.publish();
          }
        } catch (error) {
          this.persistenceFailed = true;
          throw error;
        }
      });
    return this.pendingSave;
  }
  private retireWorker(): Promise<void> {
    const worker = this.worker;
    this.worker = undefined;
    if (worker) {
      this.retirement = this.retirement
        .then(() => worker.terminate())
        .then(
          () => undefined,
          () => undefined,
        );
    }
    return this.retirement;
  }
  private async saveRoots(): Promise<void> {
    const temp = `${this.rootFile}.${randomBytes(12).toString('hex')}.tmp`;
    try {
      await writeFile(
        temp,
        JSON.stringify({
          version: 1,
          folders: this.roots.map(({ id, path: folder }) => ({
            id,
            path: folder,
          })),
        }),
        { mode: 0o600, flag: 'wx' },
      );
      await rename(temp, this.rootFile);
    } finally {
      await unlink(temp).catch(() => undefined);
    }
  }
  async start(): Promise<void> {
    try {
      const parsed = JSON.parse(await readFile(this.rootFile, 'utf8')) as {
        version?: unknown;
        folders?: unknown;
      };
      if (parsed.version === 1 && Array.isArray(parsed.folders)) {
        const ids = new Set<string>();
        const folders = new Set<string>();
        for (const item of parsed.folders) {
          if (!item || typeof item !== 'object') continue;
          const entry = item as Record<string, unknown>;
          if (
            typeof entry.id !== 'string' ||
            !idPattern.test(entry.id) ||
            typeof entry.path !== 'string' ||
            !path.isAbsolute(entry.path) ||
            ids.has(entry.id) ||
            folders.has(entry.path)
          )
            continue;
          ids.add(entry.id);
          folders.add(entry.path);
          this.roots.push({
            id: entry.id,
            path: entry.path,
            available: false,
          });
        }
      }
    } catch {
      /* no saved folders */
    }
    this.index = (await loadIndex(this.indexFile)) ?? emptyIndex();
    this.index.entries = this.index.entries.flatMap((entry) => {
      return this.roots.some((folder) => folder.path === entry.root) &&
        idPattern.test(entry.id)
        ? [entry]
        : [];
    });
    if (this.stopped || !this.roots.length) return;
    this.scanning = true;
    this.publish();
    this.ensureTimer();
    const initialize = async () => {
      await this.checkAvailability(false);
      // Lo guardado puede traer carpetas unas dentro de otras.
      await this.mutate(() => this.mergeNested());
      if (this.stopped) return;
      const unavailable = new Set(
        this.roots.filter((root) => !root.available).map((root) => root.path),
      );
      this.index.entries = this.index.entries.map((entry) =>
        unavailable.has(entry.root) ? { ...entry, available: false } : entry,
      );
      this.warning = this.availabilityWarning();
      this.rescan();
    };
    initialize().catch(() => {
      if (this.stopped) return;
      this.scanning = false;
      this.scanFailed = true;
      this.warning = 'scan-failed';
      this.publish();
    });
  }
  private mutate<T>(action: () => Promise<T>): Promise<T> {
    const next = this.mutations.then(action);
    this.mutations = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
  chooseFolder(): Promise<LocalLibraryState> {
    return this.mutate(() => this.chooseFolderNow());
  }
  private async chooseFolderNow(): Promise<LocalLibraryState> {
    if (this.choosing || this.stopped) return this.snapshot();
    this.choosing = true;
    try {
      const chosen = await this.deps.choose();
      if (!chosen || this.stopped) return this.snapshot();
      const folder = await realpath(chosen);
      if (!(await stat(folder)).isDirectory()) throw new Error('Unavailable');
      if (this.stopped) return this.snapshot();
      let known = false;
      for (const root of this.roots) {
        const inside = await pathInside(root.path, folder);
        if (inside === null) continue;
        if (inside)
          return {
            ...this.snapshot(),
            inside: path.basename(root.path) || 'Música',
          };
        known = true;
      }
      if (!known) {
        this.roots.push({
          id: randomBytes(18).toString('base64url'),
          path: folder,
          available: true,
        });
        try {
          await this.saveRoots();
        } catch {
          this.roots.pop();
          throw new Error('Unavailable');
        }
      }
      await this.mergeNested();
      if (this.stopped) return this.snapshot();
      this.ensureTimer();
      this.rescan();
      return this.snapshot();
    } finally {
      this.choosing = false;
    }
  }
  /**
   * La carpeta de fuera absorbe a las de dentro. Primero se guarda el índice:
   * si algo falla después, al arrancar se vuelve a absorber con los mismos ids.
   */
  private async mergeNested(): Promise<boolean> {
    let merged = false;
    for (const child of [...this.roots]) {
      for (const parent of this.roots) {
        if (parent === child || !this.roots.includes(child)) continue;
        // Una de dentro que falta con la de fuera presente no se toca: al
        // releer la de fuera se perderían sus canciones.
        if (parent.available && !child.available) continue;
        const inside = await pathInside(parent.path, child.path);
        if (inside === null) continue;
        if (!merged) {
          // Un escaneo en marcha devolvería las raíces de antes.
          ++this.generation;
          this.scanning = false;
          await this.retireWorker();
          merged = true;
        }
        this.index.entries = moveEntries(
          this.index.entries,
          child.path,
          parent,
          inside,
        );
        this.roots = this.roots.filter((root) => root !== child);
      }
    }
    if (merged) {
      try {
        await this.saveCurrentIndex();
        await this.saveRoots();
      } catch {
        this.scanFailed = true;
      }
    }
    return merged;
  }
  private ensureTimer(): void {
    if (!this.timer && this.roots.length) {
      this.timer = setInterval(() => {
        this.checkAvailability().catch(() => undefined);
      }, 60_000);
      this.timer.unref?.();
    }
  }
  removeFolder(id: string): Promise<LocalLibraryState> {
    return this.mutate(() => this.removeFolderNow(id));
  }
  private async removeFolderNow(id: string): Promise<LocalLibraryState> {
    if (this.stopped) return this.snapshot();
    const removed = this.roots.find((root) => root.id === id);
    if (!removed) return this.snapshot();
    ++this.generation;
    this.scanning = false;
    this.roots = this.roots.filter((root) => root.id !== id);
    await this.retireWorker();
    try {
      await this.saveRoots();
    } catch {
      this.roots.push(removed);
      this.rescan();
      throw new Error('Unavailable');
    }
    this.index.entries = this.index.entries.filter(
      (entry) => entry.root !== removed.path,
    );
    try {
      await this.saveCurrentIndex();
    } finally {
      if (!this.roots.length) {
        clearInterval(this.timer);
        this.timer = undefined;
      }
      this.rescan();
    }
    return this.snapshot();
  }
  rescan(requestedByUser = false): LocalLibraryState {
    if (requestedByUser) this.purgeEmpty = true;
    const generation = ++this.generation;
    const retired = this.retireWorker();
    this.scanFailed = false;
    this.scanning = this.roots.length > 0 && !this.stopped;
    this.warning = this.availabilityWarning();
    this.publish();
    if (!this.scanning) return this.snapshot();
    const launch = async () => {
      await retired;
      if (generation !== this.generation || this.stopped) return;
      try {
        const available = this.roots
          .filter((root) => root.available)
          .map((root) => root.path);
        const offline = new Set(
          this.roots.filter((root) => !root.available).map((root) => root.path),
        );
        const preserved = this.index.entries
          .filter((entry) => offline.has(entry.root))
          .map((entry) => ({ ...entry, available: false }));
        if (!available.length) {
          this.index = { version: 1, entries: preserved };
          this.scanning = false;
          this.saveCurrentIndex().catch(() => {
            this.warning = 'scan-failed';
            this.publish();
          });
          this.publish();
          return;
        }
        const data = {
          roots: available,
          previous: this.index,
        };
        const worker =
          this.deps.workerFactory?.(this.deps.workerPath, data) ??
          new Worker(this.deps.workerPath, { workerData: data });
        this.worker = worker;
        const fail = () => {
          if (generation !== this.generation || this.stopped) return;
          this.worker = undefined;
          this.scanning = false;
          this.scanFailed = true;
          this.warning = 'scan-failed';
          this.publish();
        };
        worker.on(
          'message',
          (message: { type: string; index?: LibraryIndex }) => {
            if (generation !== this.generation || this.stopped) return;
            if (message.type === 'error') {
              fail();
              return;
            }
            if (message.type !== 'done' || !message.index) return;
            const { entries, unreadable = [], empty = [] } = message.index;
            this.unreadable = new Set(unreadable);
            // Un montaje fijo desmontado queda como carpeta vacía: lo que
            // había se conserva como no disponible hasta que el usuario relea.
            const emptied = new Set(this.purgeEmpty ? [] : empty);
            this.purgeEmpty = false;
            const found = new Set(
              entries.map((entry) => path.join(entry.root, entry.relativePath)),
            );
            const kept = data.previous.entries
              .filter(
                (entry) =>
                  emptied.has(entry.root) &&
                  !found.has(path.join(entry.root, entry.relativePath)),
              )
              .map((entry) => ({ ...entry, available: false }));
            this.index = {
              version: 1,
              entries: [...entries, ...kept, ...preserved],
            };
            this.worker = undefined;
            this.scanning = false;
            this.warning = this.availabilityWarning();
            this.saveCurrentIndex().catch(() => {
              this.warning = 'scan-failed';
              this.publish();
            });
            this.publish();
            this.checkAvailability().catch(() => undefined);
          },
        );
        worker.once('error', fail);
        worker.once('exit', (code) => {
          if (code !== 0 || this.scanning) fail();
        });
      } catch {
        this.scanning = false;
        this.scanFailed = true;
        this.warning = 'scan-failed';
        this.publish();
      }
    };
    launch().catch(() => undefined);
    return this.snapshot();
  }
  lists(): LocalList[] {
    return buildLists(this.roots, this.index.entries);
  }
  /** Un id que no sea de una lista conocida no devuelve nada. */
  private entriesOf(list: string | undefined): LibraryIndex['entries'] {
    if (list === undefined) return this.index.entries;
    if (!idPattern.test(list)) return [];
    const ids = new Map<string, string>();
    return this.index.entries.filter((entry) => {
      const segment = listSegment(entry.relativePath);
      const key = `${entry.root}\0${segment}`;
      let id = ids.get(key);
      if (id === undefined) {
        const root = this.roots.find((item) => item.path === entry.root);
        id = root ? listId(root.id, segment) : '';
        ids.set(key, id);
      }
      return id === list;
    });
  }
  page(query: LocalLibraryQuery = {}): LocalLibraryPage {
    const search = query.search?.trim().toLocaleLowerCase() ?? '';
    const order = query.order ?? 'title';
    const availableRoots = new Set(
      this.roots.filter((root) => root.available).map((root) => root.path),
    );
    const entries = this.entriesOf(query.list)
      .map(decodeTrack)
      .filter(
        (entry) =>
          !search ||
          [entry.title, entry.artist, entry.album].some((value) =>
            value.toLocaleLowerCase().includes(search),
          ),
      );
    entries.sort(
      (a, b) =>
        collator.compare(a[order], b[order]) || a.id.localeCompare(b.id),
    );
    return {
      total: entries.length,
      tracks: entries
        .slice(query.offset ?? 0, (query.offset ?? 0) + (query.limit ?? 50))
        .map((entry) =>
          publicTrack({
            ...entry,
            available: entry.available && availableRoots.has(entry.root),
          }),
        ),
    };
  }
  resolve(id: string): Promise<MediaSource | undefined> {
    if (!idPattern.test(id)) return Promise.resolve(undefined);
    const entry = this.index.entries.find(
      (item) => item.id === id && item.available,
    );
    const root =
      entry &&
      this.roots.find((item) => item.path === entry.root && item.available);
    if (!entry || !root) return Promise.resolve(undefined);
    return Promise.resolve({
      root: root.path,
      path: path.join(root.path, entry.relativePath),
    });
  }
  async checkAvailability(rescan = true): Promise<void> {
    if (this.checking || this.stopped || !this.roots.length) return;
    this.checking = true;
    try {
      let changed = false;
      for (const root of this.roots) {
        const available = await (this.deps.folderAvailable
          ? this.deps.folderAvailable(root.path)
          : lstat(root.path).then(
              (value) => value.isDirectory() && !value.isSymbolicLink(),
              () => false,
            ));
        if (root.available !== available) {
          root.available = available;
          changed = true;
        }
      }
      if (changed && !this.stopped) {
        const unavailable = new Set(
          this.roots.filter((root) => !root.available).map((root) => root.path),
        );
        this.index.entries = this.index.entries.map((entry) =>
          unavailable.has(entry.root) ? { ...entry, available: false } : entry,
        );
        this.warning = this.availabilityWarning();
        this.publish();
        if (rescan) {
          // Al volver un disco puede haber ya a quién absorber.
          await this.mutate(() => this.mergeNested());
          this.rescan();
        }
      }
    } finally {
      this.checking = false;
    }
  }
  async stop(): Promise<void> {
    this.stopped = true;
    this.generation++;
    clearInterval(this.timer);
    this.timer = undefined;
    await this.retireWorker();
    await this.pendingSave.catch(() => undefined);
  }
}
