import {
  UpdateError,
  type UpdateBackend,
  type UpdateErrorCode,
  type UpdateSettings,
  type UpdateState,
  type UpdateStep,
} from './types';
import { isNewerVersion } from './version';

export interface UpdateLogger {
  warn(message: string): void;
}

export interface UpdateControllerOptions {
  currentVersion: string;
  backend: UpdateBackend;
  settings: UpdateSettings;
  openReleasePage: () => void | Promise<void>;
  logger?: UpdateLogger;
}

type Snapshot = Omit<UpdateState, 'autoInstall'>;

/** Solo nombre o código: los mensajes pueden llevar rutas del usuario. */
export const describeError = (error: unknown): string => {
  if (!(error instanceof Error)) return 'desconocido';
  const { code } = error as { code?: unknown };
  return typeof code === 'string' ? code : error.name;
};

export const createUpdateController = ({
  currentVersion,
  backend,
  settings,
  openReleasePage,
  logger,
}: UpdateControllerOptions) => {
  const manualOnly = backend.kind === 'manual';
  const listeners = new Set<(state: UpdateState) => void>();
  let snapshot: Snapshot = { status: 'idle', currentVersion, manualOnly };
  let silentCheck = false;
  let refreshing: Promise<void> | null = null;

  const getState = (): UpdateState => ({
    ...snapshot,
    autoInstall: settings.getAutoInstall(),
  });

  const emit = () => {
    const state = getState();
    for (const listener of listeners) {
      try {
        listener({ ...state });
      } catch (error) {
        logger?.warn(
          `Un oyente del actualizador falló: ${describeError(error)}`,
        );
      }
    }
  };

  const setState = (
    next: Omit<Snapshot, 'currentVersion' | 'manualOnly'>,
  ): void => {
    snapshot = { currentVersion, manualOnly, ...next };
    emit();
  };

  const fail = (
    step: UpdateStep,
    fallback: UpdateErrorCode,
    error: unknown,
  ) => {
    logger?.warn(`Falló el paso «${step}»: ${describeError(error)}`);
    setState({
      status: 'error',
      version: snapshot.version,
      errorCode: error instanceof UpdateError ? error.code : fallback,
      failedStep: step,
    });
  };

  const canEnter = (from: UpdateState['status'], step: UpdateStep) =>
    snapshot.status === from ||
    (snapshot.status === 'error' && snapshot.failedStep === step);

  const download = async (): Promise<void> => {
    if (!canEnter('available', 'download')) return;
    if (refreshing) {
      // La versión puede cambiar: se descarga la que quede tras la búsqueda.
      await refreshing;
      return download();
    }
    if (manualOnly) {
      try {
        await openReleasePage();
      } catch (error) {
        logger?.warn(`No se pudo abrir la release: ${describeError(error)}`);
      }
      return;
    }

    const { version } = snapshot;
    setState({ status: 'downloading', version, percent: 0 });
    try {
      await backend.download((value) => {
        if (snapshot.status !== 'downloading' || !Number.isFinite(value))
          return;
        const percent = Math.min(100, Math.max(0, Math.floor(value)));
        if (percent !== snapshot.percent) {
          setState({ status: 'downloading', version, percent });
        }
      });
      setState({ status: 'ready', version });
    } catch (error) {
      fail('download', 'network', error);
    }
  };

  const downloadIfAutomatic = () => {
    if (settings.getAutoInstall() && !manualOnly) {
      // No se espera: el progreso llega por subscribe(). Nunca rechaza.
      download().catch(() => {});
    }
  };

  // Vuelve a buscar con una versión ya ofrecida: el estado sigue en
  // 'available' para que ni el botón ni el menú parpadeen.
  const refresh = async (): Promise<void> => {
    try {
      const found = await backend.check();
      refreshing = null;
      if (!found || !isNewerVersion(found.version, currentVersion)) {
        setState({ status: 'up-to-date' });
        return;
      }
      if (found.version !== snapshot.version) {
        setState({ status: 'available', version: found.version });
      }
      downloadIfAutomatic();
    } catch (error) {
      refreshing = null;
      logger?.warn(`Búsqueda fallida: ${describeError(error)}`);
    }
  };

  const runCheck = async (silent: boolean): Promise<void> => {
    const { status } = snapshot;
    if (status === 'checking') {
      // Si alguien pide buscar mientras corre la búsqueda silenciosa, el
      // fallo ya no puede quedarse callado.
      if (!silent) silentCheck = false;
      return;
    }
    if (
      status === 'downloading' ||
      status === 'ready' ||
      status === 'installing'
    ) {
      return;
    }
    if (status === 'available') {
      refreshing ??= refresh();
      await refreshing;
      return;
    }

    silentCheck = silent;
    setState({ status: 'checking' });
    try {
      const found = await backend.check();
      if (!found || !isNewerVersion(found.version, currentVersion)) {
        setState({ status: 'up-to-date' });
        return;
      }
      setState({ status: 'available', version: found.version });
      downloadIfAutomatic();
    } catch (error) {
      if (silentCheck) {
        logger?.warn(`Búsqueda al arrancar fallida: ${describeError(error)}`);
        setState({ status: 'idle' });
      } else {
        fail('check', 'network', error);
      }
    }
  };

  const runInstall = async (relaunch: boolean): Promise<void> => {
    if (!canEnter('ready', 'install')) return;
    const { version } = snapshot;
    setState({ status: 'installing', version });
    try {
      await backend.install({ relaunch });
    } catch (error) {
      fail('install', 'install', error);
    }
  };

  const check = () => runCheck(false);
  const install = () => runInstall(true);

  return {
    kind: backend.kind,
    getState,
    subscribe(listener: (state: UpdateState) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async checkOnStartup(): Promise<void> {
      if (!settings.getStartupCheck()) return;
      await runCheck(true);
    },
    check,
    download,
    install,
    async retry(): Promise<void> {
      if (snapshot.status !== 'error') return;
      if (snapshot.failedStep === 'check') await check();
      else if (snapshot.failedStep === 'download') await download();
      else await install();
    },
    setAutoInstall(on: boolean): void {
      try {
        settings.setAutoInstall(on);
        if (on) settings.setStartupCheck(true);
      } catch (error) {
        logger?.warn(`No se pudo guardar el ajuste: ${describeError(error)}`);
      }
      emit();
      if (on && snapshot.status === 'available' && !manualOnly) {
        download().catch(() => {});
      }
    },
    async installOnQuit(): Promise<boolean> {
      if (
        snapshot.status !== 'ready' ||
        !settings.getAutoInstall() ||
        (backend.kind !== 'mac' && backend.kind !== 'appimage')
      ) {
        return false;
      }
      await runInstall(false);
      return getState().status === 'installing';
    },
  };
};

export type UpdateController = ReturnType<typeof createUpdateController>;
