import type { MiddlewareHandler } from 'hono';

export type OriginGuardOptions = {
  allowedOrigins: readonly string[];
  listenHostname: string;
};

export const isAllowedOrigin = (
  _origin: string | undefined,
  _host: string | undefined,
  _allowedOrigins: readonly string[],
): boolean => {
  throw new Error('pendiente');
};

export const isAllowedHost = (
  _host: string | undefined,
  _listenHostname: string,
): boolean => {
  throw new Error('pendiente');
};

export const createOriginGuard = (
  _options: OriginGuardOptions,
): MiddlewareHandler => {
  throw new Error('pendiente');
};
