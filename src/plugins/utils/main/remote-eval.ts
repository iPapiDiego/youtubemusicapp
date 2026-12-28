export type DecipherData = { output: string };
export type DecipherValues = { n?: string; sig?: string };

export type RemoteEvaluatorOptions = {
  run: (script: string) => Promise<unknown>;
  timeoutMs: number;
};

const MAX_LENGTH = 4096;

/** Renderers que ejecutan código remoto: se recrean solos si caen. */
export const isolatedContents = new WeakSet<object>();

/**
 * Texto que se evalúa en la ventana aislada: el código remoto más la llamada a
 * sus funciones, dentro de una función para que se pueda repetir. El código que
 * entrega youtubei.js ya termina en su propio `return`, que es el que manda.
 */
export const buildDecipherScript = (
  data: DecipherData,
  env: DecipherValues,
): string => {
  const properties = [];
  if (env.n) {
    properties.push(`n: exportedVars.nFunction(${JSON.stringify(env.n)})`);
  }
  if (env.sig) {
    properties.push(
      `sig: exportedVars.sigFunction(${JSON.stringify(env.sig)})`,
    );
  }

  return `(function () {\n${data.output}\nreturn { ${properties.join(', ')} };\n})()`;
};

/** Lo que sale de la ventana no es de fiar: solo pasan los textos pedidos. */
export const readDecipherResult = (
  value: unknown,
  env: DecipherValues,
): DecipherValues => {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Invalid result from the player script');
  }
  const result: DecipherValues = {};
  for (const key of ['n', 'sig'] as const) {
    if (!env[key]) continue;
    const text = (value as Record<string, unknown>)[key];
    if (typeof text !== 'string' || !text || text.length > MAX_LENGTH) {
      throw new Error(`Invalid "${key}" from the player script`);
    }
    result[key] = text;
  }
  return result;
};

export const createRemoteEvaluator = ({
  run,
  timeoutMs,
}: RemoteEvaluatorOptions) => ({
  evaluate: async (
    data: DecipherData,
    env: DecipherValues,
  ): Promise<DecipherValues> => {
    const script = buildDecipherScript(data, env);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const value = await Promise.race([
        Promise.resolve().then(() => run(script)),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('The player script timed out')),
            timeoutMs,
          );
        }),
      ]);
      return readDecipherResult(value, env);
    } finally {
      clearTimeout(timer);
    }
  },
});
