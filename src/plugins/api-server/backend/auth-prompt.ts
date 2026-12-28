export type AuthPromptOptions = {
  ask: (id: string) => Promise<boolean>;
  now: () => number;
  cooldownMs: number;
};

export type AuthPromptResult = 'allowed' | 'denied' | 'busy';

export const createAuthPrompt = (
  _options: AuthPromptOptions,
): { request: (id: string) => Promise<AuthPromptResult> } => {
  throw new Error('pendiente');
};
