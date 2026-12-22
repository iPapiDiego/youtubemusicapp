import { expect, test } from '@playwright/test';

import { createUpdateController } from './controller';
import {
  UpdateError,
  type UpdateBackend,
  type UpdateState,
  type UpdateStatus,
} from './types';

interface Options {
  kind?: UpdateBackend['kind'];
  autoInstall?: boolean;
  startupCheck?: boolean;
  currentVersion?: string;
}

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

const setup = (options: Options = {}) => {
  const calls = {
    check: 0,
    download: 0,
    install: [] as boolean[],
    releasePage: 0,
  };
  // Cada prueba cambia el comportamiento del backend según lo que necesite.
  const behaviour = {
    check: (): Promise<{ version: string } | null> =>
      Promise.resolve({ version: '4.7.0' }),
    download: (_onProgress: (percent: number) => void): Promise<void> =>
      Promise.resolve(),
    install: (): Promise<void> => Promise.resolve(),
  };
  const stored = {
    autoInstall: options.autoInstall ?? false,
    startupCheck: options.startupCheck ?? true,
  };
  const backend: UpdateBackend = {
    kind: options.kind ?? 'mac',
    check: () => {
      calls.check++;
      return behaviour.check();
    },
    download: (onProgress) => {
      calls.download++;
      return behaviour.download(onProgress);
    },
    install: ({ relaunch }) => {
      calls.install.push(relaunch);
      return behaviour.install();
    },
  };
  const controller = createUpdateController({
    currentVersion: options.currentVersion ?? '4.6.4',
    backend,
    settings: {
      getAutoInstall: () => stored.autoInstall,
      setAutoInstall: (value) => {
        stored.autoInstall = value;
      },
      getStartupCheck: () => stored.startupCheck,
      setStartupCheck: (value) => {
        stored.startupCheck = value;
      },
    },
    openReleasePage: () => {
      calls.releasePage++;
    },
  });
  const states: UpdateState[] = [];
  controller.subscribe((state) => states.push({ ...state }));
  return { controller, calls, behaviour, stored, states };
};

const status = (s: ReturnType<typeof setup>) => s.controller.getState().status;

// La descarga automática puede terminar después de que check() resuelva.
const waitFor = async (s: ReturnType<typeof setup>, expected: UpdateStatus) => {
  await expect.poll(() => status(s)).toBe(expected);
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

const fail = (error: Error) => (): Promise<never> => Promise.reject(error);

test.describe('controlador del actualizador: transiciones', () => {
  test('estado inicial', () => {
    const s = setup();
    expect(s.controller.getState()).toMatchObject({
      status: 'idle',
      currentVersion: '4.6.4',
      autoInstall: false,
      manualOnly: false,
    });
  });

  test('check → available → downloading → ready → installing', async () => {
    const s = setup();
    await s.controller.check();
    expect(s.controller.getState()).toMatchObject({
      status: 'available',
      version: '4.7.0',
    });
    await s.controller.download();
    expect(status(s)).toBe('ready');
    await s.controller.install();
    expect(status(s)).toBe('installing');
    expect(s.calls.install).toEqual([true]);

    const seen = s.states
      .map((state) => state.status)
      .filter((value, i, all) => value !== all[i - 1]);
    expect(seen).toEqual([
      'checking',
      'available',
      'downloading',
      'ready',
      'installing',
    ]);
  });

  test('sin versión nueva queda up-to-date', async () => {
    const s = setup();
    s.behaviour.check = () => Promise.resolve(null);
    await s.controller.check();
    expect(status(s)).toBe('up-to-date');
  });

  test('nunca ofrece una versión igual o menor', async () => {
    for (const version of ['4.6.4', 'v4.6.4', '4.6.3', '3.0.0']) {
      const s = setup({ autoInstall: true });
      s.behaviour.check = () => Promise.resolve({ version });
      await s.controller.check();
      await settle();
      expect(status(s)).toBe('up-to-date');
      expect(s.calls.download).toBe(0);
    }
  });

  test('el progreso es un porcentaje entero', async () => {
    const s = setup();
    const gate = deferred();
    s.behaviour.download = async (onProgress) => {
      onProgress(42.7);
      await gate.promise;
    };
    await s.controller.check();
    const download = s.controller.download();
    await waitFor(s, 'downloading');
    const { percent } = s.controller.getState();
    expect(Number.isInteger(percent)).toBe(true);
    expect(percent).toBeGreaterThanOrEqual(42);
    expect(percent).toBeLessThanOrEqual(43);
    gate.resolve();
    await download;
    expect(status(s)).toBe('ready');
  });

  test('download() e install() no actúan fuera de su estado', async () => {
    const s = setup();
    await s.controller.download();
    await s.controller.install();
    expect(status(s)).toBe('idle');
    await s.controller.check();
    await s.controller.install();
    expect(status(s)).toBe('available');
    expect(s.calls.download).toBe(0);
    expect(s.calls.install).toEqual([]);
  });

  test('check() no hace nada en checking, downloading, ready ni installing', async () => {
    const s = setup();
    const checkGate = deferred();
    const downloadGate = deferred();
    s.behaviour.check = async () => {
      await checkGate.promise;
      return { version: '4.7.0' };
    };
    s.behaviour.download = () => downloadGate.promise;

    const first = s.controller.check();
    await s.controller.check();
    expect(s.calls.check).toBe(1);
    checkGate.resolve();
    await first;

    const download = s.controller.download();
    await s.controller.check();
    expect(status(s)).toBe('downloading');
    downloadGate.resolve();
    await download;

    await s.controller.check();
    expect(status(s)).toBe('ready');
    await s.controller.install();
    await s.controller.check();
    expect(status(s)).toBe('installing');
    expect(s.calls.check).toBe(1);
  });

  test('subscribe devuelve una función para dejar de escuchar', async () => {
    const s = setup();
    let count = 0;
    const unsubscribe = s.controller.subscribe(() => count++);
    unsubscribe();
    await s.controller.check();
    expect(count).toBe(0);
    expect(s.states.length).toBeGreaterThan(0);
  });
});

test.describe('controlador del actualizador: llamadas repetidas', () => {
  test('no duplica búsquedas, descargas ni instalaciones', async () => {
    const s = setup();
    await Promise.all([s.controller.check(), s.controller.check()]);
    expect(s.calls.check).toBe(1);

    const downloadGate = deferred();
    s.behaviour.download = () => downloadGate.promise;
    const downloads = [s.controller.download(), s.controller.download()];
    downloadGate.resolve();
    await Promise.all(downloads);
    expect(s.calls.download).toBe(1);

    const installGate = deferred();
    s.behaviour.install = () => installGate.promise;
    const installs = [s.controller.install(), s.controller.install()];
    installGate.resolve();
    await Promise.all(installs);
    expect(s.calls.install).toEqual([true]);
  });
});

test.describe('controlador del actualizador: errores y reintento', () => {
  test('sin red al buscar: error network y retry repite la búsqueda', async () => {
    const s = setup();
    s.behaviour.check = fail(new Error('ENOTFOUND'));
    await s.controller.check();
    expect(s.controller.getState()).toMatchObject({
      status: 'error',
      errorCode: 'network',
      failedStep: 'check',
    });
    s.behaviour.check = () => Promise.resolve({ version: '4.7.0' });
    await s.controller.retry();
    expect(status(s)).toBe('available');
    expect(s.calls.check).toBe(2);
    expect(s.calls.download).toBe(0);
  });

  test('fallo de descarga: error network y retry repite la descarga', async () => {
    const s = setup();
    s.behaviour.download = fail(new Error('ECONNRESET'));
    await s.controller.check();
    await s.controller.download();
    expect(s.controller.getState()).toMatchObject({
      status: 'error',
      errorCode: 'network',
      failedStep: 'download',
    });
    s.behaviour.download = () => Promise.resolve();
    await s.controller.retry();
    expect(status(s)).toBe('ready');
    expect(s.calls.check).toBe(1);
    expect(s.calls.download).toBe(2);
  });

  test('conserva el código de un UpdateError (checksum) y no instala', async () => {
    const s = setup({ autoInstall: true });
    s.behaviour.download = fail(new UpdateError('checksum'));
    await s.controller.check();
    await waitFor(s, 'error');
    expect(s.controller.getState()).toMatchObject({
      errorCode: 'checksum',
      failedStep: 'download',
    });
    expect(await s.controller.installOnQuit()).toBe(false);
    expect(s.calls.install).toEqual([]);
  });

  test('fallo de instalación: error install y retry repite la instalación', async () => {
    const s = setup();
    s.behaviour.install = fail(new Error('EACCES'));
    await s.controller.check();
    await s.controller.download();
    await s.controller.install();
    expect(s.controller.getState()).toMatchObject({
      status: 'error',
      errorCode: 'install',
      failedStep: 'install',
    });
    s.behaviour.install = () => Promise.resolve();
    await s.controller.retry();
    expect(s.calls.install).toEqual([true, true]);
    expect(s.calls.download).toBe(1);
    expect(status(s)).toBe('installing');
  });
});

test.describe('controlador del actualizador: búsqueda al arrancar', () => {
  test('busca si está activada', async () => {
    const s = setup();
    await s.controller.checkOnStartup();
    expect(s.calls.check).toBe(1);
    expect(status(s)).toBe('available');
  });

  test('no busca si está desactivada', async () => {
    const s = setup({ startupCheck: false });
    await s.controller.checkOnStartup();
    expect(s.calls.check).toBe(0);
    expect(status(s)).toBe('idle');
  });

  test('un fallo silencioso al arrancar deja el estado en idle', async () => {
    const s = setup();
    s.behaviour.check = fail(new Error('sin red'));
    await s.controller.checkOnStartup();
    expect(status(s)).toBe('idle');
  });

  test('check() manual busca aunque la del arranque esté desactivada', async () => {
    const s = setup({ startupCheck: false });
    await s.controller.check();
    expect(s.calls.check).toBe(1);
  });
});

test.describe('controlador del actualizador: actualización automática', () => {
  test('apagada: no descarga ni instala sin clic', async () => {
    const s = setup();
    await s.controller.checkOnStartup();
    await settle();
    expect(status(s)).toBe('available');
    expect(s.calls.download).toBe(0);
    expect(await s.controller.installOnQuit()).toBe(false);
    await s.controller.download();
    expect(await s.controller.installOnQuit()).toBe(false);
    expect(s.calls.install).toEqual([]);
  });

  for (const kind of ['mac', 'appimage'] as const) {
    test(`encendida (${kind}): descarga sola e instala al cerrar sin reabrir`, async () => {
      const s = setup({ kind, autoInstall: true });
      await s.controller.checkOnStartup();
      await waitFor(s, 'ready');
      expect(s.calls.download).toBe(1);
      expect(s.calls.install).toEqual([]);
      expect(await s.controller.installOnQuit()).toBe(true);
      expect(s.calls.install).toEqual([false]);
    });
  }

  for (const kind of ['deb', 'rpm'] as const) {
    test(`encendida (${kind}): descarga sola pero nunca instala al cerrar`, async () => {
      const s = setup({ kind, autoInstall: true });
      await s.controller.check();
      await waitFor(s, 'ready');
      expect(await s.controller.installOnQuit()).toBe(false);
      expect(status(s)).toBe('ready');
      expect(s.calls.install).toEqual([]);
    });
  }

  test('setAutoInstall(true) guarda, activa la búsqueda al arrancar y descarga', async () => {
    const s = setup({ startupCheck: false });
    await s.controller.check();
    s.controller.setAutoInstall(true);
    await waitFor(s, 'ready');
    expect(s.stored).toEqual({ autoInstall: true, startupCheck: true });
    expect(s.controller.getState().autoInstall).toBe(true);
    expect(s.calls.download).toBe(1);
  });

  test('setAutoInstall(false) no cancela la descarga y no instala al cerrar', async () => {
    const s = setup({ autoInstall: true });
    const gate = deferred();
    s.behaviour.download = () => gate.promise;
    const check = s.controller.check();
    await waitFor(s, 'downloading');
    s.controller.setAutoInstall(false);
    expect(s.stored.autoInstall).toBe(false);
    expect(s.controller.getState().autoInstall).toBe(false);
    gate.resolve();
    await check;
    await waitFor(s, 'ready');
    expect(await s.controller.installOnQuit()).toBe(false);
    expect(s.calls.install).toEqual([]);
  });
});

test.describe('controlador del actualizador: instalación manual', () => {
  test('download() abre la release y no descarga', async () => {
    const s = setup({ kind: 'manual' });
    await s.controller.check();
    expect(s.controller.getState()).toMatchObject({
      status: 'available',
      manualOnly: true,
    });
    await s.controller.download();
    expect(s.calls.releasePage).toBe(1);
    expect(s.calls.download).toBe(0);
  });

  test('con la automática encendida tampoco descarga ni abre nada sola', async () => {
    const s = setup({ kind: 'manual' });
    await s.controller.check();
    s.controller.setAutoInstall(true);
    await s.controller.checkOnStartup();
    await settle();
    expect(s.calls.download).toBe(0);
    expect(s.calls.releasePage).toBe(0);
    expect(await s.controller.installOnQuit()).toBe(false);
    expect(s.calls.install).toEqual([]);
  });
});
