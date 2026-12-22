import { UpdateError } from './types';

/**
 * electron-updater (builder-util-runtime) marca un sha512 distinto con este
 * código; sin traducirlo se anunciaría como fallo de red.
 */
export const toDownloadError = (error: unknown): unknown =>
  (error as { code?: unknown } | null)?.code === 'ERR_CHECKSUM_MISMATCH'
    ? new UpdateError('checksum')
    : error;
