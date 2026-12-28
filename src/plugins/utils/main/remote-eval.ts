export type DecipherData = { output: string };
export type DecipherValues = { n?: string; sig?: string };

export type RemoteEvaluatorOptions = {
  run: (script: string) => Promise<unknown>;
  timeoutMs: number;
};

export const buildDecipherScript = (
  _data: DecipherData,
  _env: DecipherValues,
): string => {
  throw new Error('pendiente');
};

export const readDecipherResult = (
  _value: unknown,
  _env: DecipherValues,
): DecipherValues => {
  throw new Error('pendiente');
};

export const createRemoteEvaluator = (
  _options: RemoteEvaluatorOptions,
): {
  evaluate: (
    data: DecipherData,
    env: DecipherValues,
  ) => Promise<DecipherValues>;
} => {
  throw new Error('pendiente');
};
