import type { MiddlewareHandler } from 'hono';

export type OriginGuardOptions = {
  allowedOrigins: readonly string[];
  listenHostname: string;
};

const LOOPBACK_NAMES = ['localhost', '127.0.0.1', '[::1]'];
const LOOPBACK_LISTEN = /^(localhost|::1|127(\.\d{1,3}){3})$/i;
const ALLOWED_METHODS = 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS';

export const isAllowedOrigin = (
  origin: string | undefined,
  host: string | undefined,
  allowedOrigins: readonly string[],
): boolean => {
  // Sin Origin no es una web: curl, mandos y otros clientes nativos.
  if (origin === undefined) return true;
  // "null" lo envía cualquier iframe aislado, así que no vale ni en la lista.
  if (origin === 'null') return false;
  if (allowedOrigins.includes(origin)) return true;

  const url = URL.parse(origin);
  if (
    !url ||
    url.origin !== origin ||
    (url.protocol !== 'http:' && url.protocol !== 'https:')
  ) {
    return false;
  }
  return (
    LOOPBACK_NAMES.includes(url.hostname) || url.host === host?.toLowerCase()
  );
};

/** Escuchando solo en este equipo, un Host ajeno delata DNS rebinding. */
export const isAllowedHost = (
  host: string | undefined,
  listenHostname: string,
): boolean => {
  if (!LOOPBACK_LISTEN.test(listenHostname)) return true;

  const name = host?.toLowerCase().replace(/:\d+$/, '');
  return (
    name !== undefined &&
    (LOOPBACK_NAMES.includes(name) || name === listenHostname.toLowerCase())
  );
};

// Las opciones se leen en cada petición para que admitan getters.
export const createOriginGuard =
  (options: OriginGuardOptions): MiddlewareHandler =>
  async (ctx, next) => {
    const origin = ctx.req.header('origin');
    const host = ctx.req.header('host');
    if (
      !isAllowedHost(host, options.listenHostname) ||
      !isAllowedOrigin(origin, host, options.allowedOrigins)
    ) {
      return ctx.body(null, 403);
    }
    if (origin === undefined) return next();

    const cors = () => {
      ctx.header('Access-Control-Allow-Origin', origin);
      ctx.header('Access-Control-Allow-Private-Network', 'true');
      ctx.header('Vary', 'Origin', { append: true });
    };

    if (ctx.req.method === 'OPTIONS') {
      cors();
      ctx.header('Access-Control-Allow-Methods', ALLOWED_METHODS);
      ctx.header(
        'Access-Control-Allow-Headers',
        ctx.req.header('access-control-request-headers') ??
          'Authorization, Content-Type',
      );
      ctx.header('Vary', 'Access-Control-Request-Headers', { append: true });
      return ctx.body(null, 204);
    }

    // Después de next() para que también las lleven los errores.
    await next();
    cors();
  };
