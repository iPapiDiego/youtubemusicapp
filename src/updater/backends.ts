import { execFile, spawn } from 'node:child_process';
import { accessSync, constants, existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readdir, rm, rmdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';

import { app, net } from 'electron';
import electronUpdater, {
  type AppUpdater,
  type BaseUpdater,
  type UpdateInfo,
} from 'electron-updater';
import semver from 'semver';

import { installKeepingAppImage } from './appimage-guard';
import { describeError } from './controller';
import { toDownloadError } from './download-error';
import { detectKind } from './kind';
import { downloadVerified } from './mac-download';
import { pickMacFile, resolveAppBundle } from './mac-files';
import { MAC_SWAP_SCRIPT } from './mac-swap';
import { createOwnTemp } from './temp';
import { UpdateError, type UpdateBackend, type UpdateKind } from './types';

export const RELEASES_URL =
  'https://github.com/iPapiDiego/youtubemusicapp/releases';

const APP_ID = 'glassy-music-nankill';
const SWAP_WAIT_SECONDS = 120;

const run = promisify(execFile);

const isWritable = (path: string) => {
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

const readPackageType = () => {
  try {
    return readFileSync(join(process.resourcesPath, 'package-type'), 'utf8');
  } catch {
    return undefined;
  }
};

const currentKind = (): UpdateKind =>
  detectKind({
    platform: process.platform,
    isPackaged: app.isPackaged,
    execPath: process.execPath,
    appImage: process.env.APPIMAGE,
    appDir: process.env.APPDIR,
    packageType: process.platform === 'linux' ? readPackageType() : undefined,
    isWritable,
  });

// La clase se elige según `kind` y no con `autoUpdater`: ese confía en
// package-type, que puede no corresponder a esta instalación.
const createUpdater = (kind: UpdateKind): AppUpdater => {
  const { AppImageUpdater, DebUpdater, MacUpdater, RpmUpdater } =
    electronUpdater;
  let updater: AppUpdater;
  if (process.platform === 'darwin') updater = new MacUpdater();
  else if (kind === 'deb') updater = new DebUpdater();
  else if (kind === 'rpm') updater = new RpmUpdater();
  else if (process.platform === 'linux') updater = new AppImageUpdater();
  else updater = electronUpdater.autoUpdater;

  // Su log incluye rutas de la carpeta del usuario.
  updater.logger = null;
  updater.autoDownload = false;
  // El cierre lo decide el controlador.
  updater.autoInstallOnAppQuit = false;
  updater.allowPrerelease = false;
  updater.allowDowngrade = false;
  updater.on('error', (error: Error) => {
    console.warn(`[updater] electron-updater: ${describeError(error)}`);
  });

  // tar.gz y similares no tienen APPIMAGE y AppImageUpdater no buscaría.
  if (process.platform === 'linux' && kind === 'manual' && app.isPackaged) {
    updater.forceDevUpdateConfig = true;
    updater.setFeedURL({
      provider: 'github',
      owner: 'iPapiDiego',
      repo: 'youtubemusicapp',
    });
  }
  return updater;
};

export const createBackend = (): UpdateBackend & {
  removeTempOnQuit(): void;
} => {
  const temp = createOwnTemp();
  const kind = currentKind();
  let instance: AppUpdater | undefined;
  const updater = () => (instance ??= createUpdater(kind));
  let found: UpdateInfo | undefined;
  let downloaded: { directory: string; path: string; version: string } | null =
    null;

  const check = async () => {
    const result = await updater().checkForUpdates();
    found = result?.isUpdateAvailable ? result.updateInfo : undefined;
    return found ? { version: found.version } : null;
  };

  const discardDownload = async () => {
    if (!downloaded) return;
    await temp.discard(downloaded.directory);
    downloaded = null;
  };

  const downloadMac = async (onProgress: (percent: number) => void) => {
    if (!found) throw new UpdateError('unknown');
    const version = semver.valid(found.version);
    if (!version) throw new UpdateError('unknown', 'Versión no válida');
    const file = pickMacFile(
      found.files,
      process.arch === 'arm64' ? 'arm64' : 'x64',
    );
    const fileName = basename(file.url);
    await discardDownload();
    const result = await downloadVerified({
      url: `${RELEASES_URL}/download/v${version}/${fileName}`,
      fileName,
      sha512: file.sha512,
      size: file.size,
      tmpRoot: app.getPath('temp'),
      fetcher: (url, init) => net.fetch(url, init),
      onProgress,
      onDirectory: (directory) => temp.add(directory),
    });
    downloaded = { ...result, version };
  };

  const installMac = async (relaunch: boolean) => {
    const bundle = resolveAppBundle(process.execPath);
    if (!bundle || !downloaded || currentKind() !== 'mac') {
      throw new UpdateError('install');
    }
    const parent = dirname(bundle);
    const name = basename(bundle, '.app');
    const suffix = `${process.pid}-${Date.now()}`;
    const staged = join(parent, `.${name}-nueva-${suffix}.app`);
    const backup = join(parent, `.${name}-anterior-${suffix}.app`);

    try {
      const mount = await mkdtemp(join(app.getPath('temp'), 'glassy-dmg-'));
      try {
        await run('/usr/bin/hdiutil', [
          'attach',
          '-nobrowse',
          '-readonly',
          '-noautoopen',
          '-mountpoint',
          mount,
          downloaded.path,
        ]);
        try {
          const appName = (await readdir(mount)).find((entry) =>
            entry.endsWith('.app'),
          );
          if (!appName) throw new Error('El dmg no trae ninguna app');
          const source = join(mount, appName);
          const readPlist = async (key: string) => {
            const { stdout } = await run('/usr/bin/plutil', [
              '-extract',
              key,
              'raw',
              '-o',
              '-',
              join(source, 'Contents', 'Info.plist'),
            ]);
            return stdout.trim();
          };
          if (
            (await readPlist('CFBundleIdentifier')) !== APP_ID ||
            (await readPlist('CFBundleShortVersionString')) !==
              downloaded.version
          ) {
            throw new Error('La app del dmg no es la esperada');
          }
          await run('/usr/bin/ditto', [source, staged]);
          await run('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', staged]);
        } finally {
          await run('/usr/bin/hdiutil', ['detach', mount]).catch(() =>
            run('/usr/bin/hdiutil', ['detach', '-force', mount]).catch(
              (error: unknown) => {
                console.warn(
                  `[updater] No se pudo desmontar: ${describeError(error)}`,
                );
              },
            ),
          );
        }
      } finally {
        // rmdir sin recursividad: si sigue montado, no se toca su contenido.
        await rmdir(mount).catch(() => {});
      }

      const swap = spawn(
        '/bin/bash',
        [
          '-c',
          MAC_SWAP_SCRIPT,
          'glassy-swap',
          String(process.pid),
          staged,
          bundle,
          backup,
          relaunch ? '1' : '0',
          String(SWAP_WAIT_SECONDS),
        ],
        { detached: true, stdio: 'ignore' },
      );
      await new Promise<void>((resolve, reject) => {
        swap.once('spawn', resolve);
        swap.once('error', reject);
      });
      swap.unref();
    } catch (error) {
      console.warn(
        `[updater] No se pudo preparar la instalación: ${describeError(error)}`,
      );
      await rm(staged, { recursive: true, force: true });
      throw new UpdateError('install');
    }

    await discardDownload().catch(() => {});
    app.quit();
  };

  const downloadLinux = async (onProgress: (percent: number) => void) => {
    const current = updater();
    const report = ({ percent }: { percent: number }) => onProgress(percent);
    current.on('download-progress', report);
    try {
      await current.downloadUpdate();
    } catch (error) {
      throw toDownloadError(error);
    } finally {
      current.off('download-progress', report);
    }
  };

  // quitAndInstall no devuelve nada: el fallo (por ejemplo, cancelar la
  // contraseña) llega como 'error' de forma síncrona y la app no se cierra.
  const quitAndInstall = (current: BaseUpdater, relaunch: boolean) => {
    let failed = false;
    const onError = () => {
      failed = true;
    };
    current.on('error', onError);
    try {
      current.quitAndInstall(true, relaunch);
    } catch {
      failed = true;
    } finally {
      current.off('error', onError);
    }
    return failed;
  };

  const installAppImage = (current: BaseUpdater, relaunch: boolean) => {
    const appImage = process.env.APPIMAGE;
    if (!appImage) throw new UpdateError('install');
    // La AppImage nueva arranca antes de que esta termine de salir.
    if (relaunch) app.releaseSingleInstanceLock();
    try {
      // Sin reabrir no hace falta nada más: con APPIMAGE_EXIT_AFTER_INSTALL el
      // AppRun de electron-builder sale sin lanzar la app.
      installKeepingAppImage(appImage, () => {
        let destination = appImage;
        const onRename = (path: string) => {
          destination = path;
        };
        current.once('appimage-filename-updated', onRename);
        const failed = quitAndInstall(current, relaunch);
        current.off('appimage-filename-updated', onRename);
        return { failed, destination };
      });
    } catch (error) {
      if (relaunch) app.requestSingleInstanceLock();
      throw error;
    }
  };

  const installPackage = (current: BaseUpdater, relaunch: boolean) => {
    const override = 'ELECTRON_BUILDER_LINUX_PACKAGE_MANAGER';
    const previous = process.env[override];
    // Con dpkg, un fallo lanza `apt-get install -f`, que puede "tener éxito"
    // sin instalar nada. apt hace una sola operación y una sola pregunta.
    if (kind === 'deb' && existsSync('/usr/bin/apt')) {
      process.env[override] = 'apt';
    }
    try {
      if (quitAndInstall(current, relaunch)) {
        throw new UpdateError('install');
      }
    } finally {
      if (previous === undefined) delete process.env[override];
      else process.env[override] = previous;
    }
  };

  const installLinux = (relaunch: boolean) =>
    new Promise<void>((resolve) => {
      const current = updater() as BaseUpdater;
      if (kind === 'appimage') installAppImage(current, relaunch);
      else installPackage(current, relaunch);
      resolve();
    });

  return {
    kind,
    removeTempOnQuit: () => temp.removeOnQuit(),
    check,
    download: (onProgress) =>
      process.platform === 'darwin'
        ? downloadMac(onProgress)
        : downloadLinux(onProgress),
    install: ({ relaunch }) =>
      process.platform === 'darwin'
        ? temp.hold(() => installMac(relaunch))
        : installLinux(relaunch),
  };
};
