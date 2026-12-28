export type AuthPromptOptions = {
  ask: (id: string) => Promise<boolean>;
  now: () => number;
  cooldownMs: number;
};

export type AuthPromptResult = 'allowed' | 'denied' | 'busy';

// El id lo elige el cliente y se muestra en el diálogo.
const isValidId = (id: string) =>
  id.length > 0 && id.length <= 64 && !/\p{Cc}/u.test(id);

export const createAuthPrompt = ({
  ask,
  now,
  cooldownMs,
}: AuthPromptOptions): {
  request: (id: string) => Promise<AuthPromptResult>;
} => {
  let open = false;
  let blockedUntil = -Infinity;

  return {
    async request(id) {
      if (!isValidId(id)) return 'denied';
      if (open || now() < blockedUntil) return 'busy';

      open = true;
      let allowed = false;
      try {
        // `ask` se llama aquí de forma síncrona: la ruta cuenta con ello.
        allowed = await ask(id);
      } catch (error) {
        console.error('API server: authorization prompt failed:', error);
      }
      open = false;

      if (allowed) return 'allowed';
      blockedUntil = now() + cooldownMs;
      return 'denied';
    },
  };
};
