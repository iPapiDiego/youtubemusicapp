import { getConnInfo } from '@hono/node-server/conninfo';
import { createRoute, z } from '@hono/zod-openapi';
import { dialog } from 'electron';
import { sign } from 'hono/jwt';

import { t } from '@/i18n';

import { type APIServerConfig, AuthStrategy } from '../../config';
import { createAuthPrompt } from '../auth-prompt';

import type { JWTPayload } from '../scheme';
import type { HonoApp } from '../types';
import type { BackendContext } from '@/types/contexts';

const DENY_COOLDOWN_MS = 30_000;

const routes = {
  request: createRoute({
    method: 'post',
    path: '/auth/{id}',
    summary: '',
    description: '',
    security: [],
    request: {
      params: z.object({
        id: z.string(),
      }),
    },
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: z.object({
              accessToken: z.string(),
            }),
          },
        },
      },
      403: {
        description: 'Forbidden',
      },
      429: {
        description: 'Too Many Requests',
      },
    },
  }),
};

export const register = (
  app: HonoApp,
  { getConfig, setConfig }: BackendContext<APIServerConfig>,
) => {
  let remoteAddress: string | undefined;
  // Una sola instancia por servidor: un aviso abierto y espera tras denegar.
  const authPrompt = createAuthPrompt({
    ask: async (id) => {
      const result = await dialog.showMessageBox({
        title: t('plugins.api-server.dialog.request.title'),
        message: t('plugins.api-server.dialog.request.message', {
          origin: remoteAddress,
          ID: id,
        }),
        buttons: [
          t('plugins.api-server.dialog.request.buttons.allow'),
          t('plugins.api-server.dialog.request.buttons.deny'),
        ],
        defaultId: 1,
        cancelId: 1,
      });
      return result.response === 0;
    },
    now: Date.now,
    cooldownMs: DENY_COOLDOWN_MS,
  });

  app.openapi(routes.request, async (ctx) => {
    const config = await getConfig();
    const { id } = ctx.req.param();

    // Un cliente ya autorizado, o sin autenticación, no ve ningún aviso.
    if (
      !config.authorizedClients.includes(id) &&
      config.authStrategy === AuthStrategy.AUTH_AT_FIRST
    ) {
      remoteAddress = getConnInfo(ctx).remote.address;
      const result = await authPrompt.request(id);

      if (result !== 'allowed') {
        ctx.status(result === 'busy' ? 429 : 403);
        return ctx.body(null);
      }
    }

    if (!config.authorizedClients.includes(id)) {
      setConfig({
        authorizedClients: [...config.authorizedClients, id],
      });
    }

    const token = await sign(
      {
        id,
        iat: ~~(Date.now() / 1000),
      } satisfies JWTPayload,
      config.secret,
    );

    ctx.status(200);
    return ctx.json({
      accessToken: token,
    });
  });
};
