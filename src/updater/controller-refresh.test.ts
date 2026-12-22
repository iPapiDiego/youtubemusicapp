import { expect, test } from '@playwright/test';

import { createUpdateController } from './controller';
import { toDownloadError } from './download-error';
import { UpdateError, type UpdateStatus } from './types';

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
};

type Found = { version: string } | null;

// Un controlador ya en 'available' cuya siguiente búsqueda se resuelve a mano.
const setup = async (autoInstall = false) => {
  const calls = { check: 0, downloaded: [] as string[] };
  let next: () => Promise<Found> = () => Promise.resolve({ version: '4.7.0' });
  let found: Found = null;
  let auto = false;
  const controller = createUpdateController({
    currentVersion: '4.6.4',
    backend: {
      kind: 'mac',
      async check() {
        calls.check++;
        found = await next();
        return found;
      },
      download() {
        calls.downloaded.push(found!.version);
        return Promise.resolve();
      },
      install: () => Promise.resolve(),
    },
    settings: {
      getAutoInstall: () => auto,
      setAutoInstall: (value) => {
        auto = value;
      },
      getStartupCheck: () => true,
      setStartupCheck: () => {},
    },
    openReleasePage: () => {},
  });
  await controller.check();
  auto = autoInstall;
  const gate = deferred<Found>();
  next = () => gate.promise;
  const seen: [UpdateStatus, string | undefined][] = [];
  controller.subscribe(({ status, version }) => seen.push([status, version]));
  return { controller, calls, gate, seen };
};

test('sigue en available durante la búsqueda y no la duplica', async () => {
  const s = await setup();
  const first = s.controller.check();
  const second = s.controller.check();
  expect(s.controller.getState().status).toBe('available');
  expect(s.calls.check).toBe(2);
  s.gate.resolve({ version: '4.7.0' });
  await Promise.all([first, second]);
  expect(s.seen).toEqual([]);
});

test('pasa a la versión nueva sin pasar por checking', async () => {
  const s = await setup();
  const check = s.controller.check();
  s.gate.resolve({ version: '4.8.0' });
  await check;
  expect(s.seen).toEqual([['available', '4.8.0']]);
});

test('sin red se queda como estaba', async () => {
  const s = await setup();
  const check = s.controller.check();
  s.gate.reject(new Error('sin red'));
  await check;
  expect(s.seen).toEqual([]);
  expect(s.controller.getState()).toMatchObject({
    status: 'available',
    version: '4.7.0',
  });
});

test('Actualizar durante la búsqueda espera y baja la versión mostrada', async () => {
  const s = await setup();
  const check = s.controller.check();
  const downloads = [s.controller.download(), s.controller.download()];
  expect(s.calls.downloaded).toEqual([]);
  s.gate.resolve({ version: '4.8.0' });
  await Promise.all([check, ...downloads]);
  expect(s.calls.downloaded).toEqual(['4.8.0']);
  expect(s.controller.getState()).toMatchObject({
    status: 'ready',
    version: '4.8.0',
  });
});

test('con la automática encendida descarga tras la búsqueda', async () => {
  const s = await setup(true);
  const check = s.controller.check();
  s.gate.resolve({ version: '4.7.0' });
  await check;
  await expect.poll(() => s.controller.getState().status).toBe('ready');
  expect(s.calls.downloaded).toEqual(['4.7.0']);
});

test('si la release desaparece queda up-to-date y no descarga', async () => {
  const s = await setup();
  const check = s.controller.check();
  const download = s.controller.download();
  s.gate.resolve(null);
  await Promise.all([check, download]);
  expect(s.controller.getState().status).toBe('up-to-date');
  expect(s.calls.downloaded).toEqual([]);
});

test('el sha512 incorrecto de electron-updater es checksum', () => {
  const mismatch = Object.assign(new Error('sha512 checksum mismatch'), {
    code: 'ERR_CHECKSUM_MISMATCH',
  });
  const translated = toDownloadError(mismatch);
  expect(translated).toBeInstanceOf(UpdateError);
  expect((translated as UpdateError).code).toBe('checksum');
  const network = new Error('ECONNRESET');
  expect(toDownloadError(network)).toBe(network);
});
