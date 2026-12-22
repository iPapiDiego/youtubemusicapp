import { ABOUT_INVOKE_CHANNELS } from './channels';

import type { UpdateController } from '@/updater/controller';
import type { UpdateStatus } from '@/updater/types';

type AboutUpdater = Pick<
  UpdateController,
  'getState' | 'check' | 'download' | 'install' | 'retry' | 'setAutoInstall'
>;

interface AboutIpcMain {
  handle(
    channel: string,
    listener: (event: unknown, ...args: unknown[]) => unknown,
  ): void;
}

/** Los argumentos del renderer se ignoran salvo el booleano estricto. */
export const registerAboutIpc = (ipc: AboutIpcMain, updater: AboutUpdater) => {
  ipc.handle(ABOUT_INVOKE_CHANNELS.getState, () => updater.getState());
  ipc.handle(ABOUT_INVOKE_CHANNELS.check, () => updater.check());
  ipc.handle(ABOUT_INVOKE_CHANNELS.download, () => updater.download());
  ipc.handle(ABOUT_INVOKE_CHANNELS.install, () => updater.install());
  ipc.handle(ABOUT_INVOKE_CHANNELS.retry, () => updater.retry());
  ipc.handle(ABOUT_INVOKE_CHANNELS.setAutoInstall, (_event, value) => {
    if (typeof value === 'boolean') updater.setAutoInstall(value);
  });
};

/** Hay una versión nueva pendiente: el menú lo anuncia. */
export const isUpdatePending = (status: UpdateStatus) =>
  status === 'available' || status === 'downloading' || status === 'ready';

/** Al abrir About se busca, salvo con una descarga o instalación en marcha. */
export const shouldCheckOnOpen = (status: UpdateStatus) =>
  status !== 'downloading' && status !== 'ready' && status !== 'installing';
