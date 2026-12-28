import { createContext, runInContext } from 'node:vm';

import { expect, test } from '@playwright/test';

import {
  buildDecipherScript,
  createRemoteEvaluator,
  readDecipherResult,
} from './remote-eval';

const output = `const exportedVars = {
  nFunction: (value) => 'n:' + value,
  sigFunction: (value) => 'sig:' + value,
};`;

const run = (script: string, context = createContext({})): unknown =>
  runInContext(script, context);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('el script devuelve n y sig', () => {
  const script = buildDecipherScript({ output }, { n: 'abc', sig: 'xyz' });
  expect(run(script)).toEqual({ n: 'n:abc', sig: 'sig:xyz' });
});

test('el script solo pide lo que venga en env', () => {
  const only = (name: 'nFunction' | 'sigFunction') => ({
    output: `const exportedVars = { ${name}: (value) => value };`,
  });
  expect(run(buildDecipherScript(only('nFunction'), { n: 'a' }))).toEqual({
    n: 'a',
  });
  expect(run(buildDecipherScript(only('sigFunction'), { sig: 'b' }))).toEqual({
    sig: 'b',
  });
});

test('el script sirve varias veces en la misma ventana', () => {
  const context = createContext({});
  for (const n of ['uno', 'dos']) {
    expect(run(buildDecipherScript({ output }, { n }), context)).toEqual({
      n: `n:${n}`,
    });
  }
});

test('un comentario al final del código remoto no se come la expresión', () => {
  const script = buildDecipherScript(
    { output: `${output}\n// fin` },
    { n: 'a' },
  );
  expect(run(script)).toEqual({ n: 'n:a' });
});

for (const [name, value] of Object.entries({
  'comillas': '"); globalThis.pwned = 1; ("',
  'comillas simples y plantilla': "'`${globalThis.pwned = 1}`'",
  'saltos de línea': 'a\n"); globalThis.pwned = 1;\r\n//',
  'separadores U+2028 y U+2029': 'a\u2028globalThis.pwned = 1\u2029b',
  'barra invertida': 'a\\',
})) {
  test(`los valores no rompen ni inyectan código: ${name}`, () => {
    const context = createContext({});
    const script = buildDecipherScript({ output }, { n: value, sig: value });
    expect(run(script, context)).toEqual({
      n: `n:${value}`,
      sig: `sig:${value}`,
    });
    expect(runInContext('globalThis.pwned', context)).toBeUndefined();
  });
}

test('el resultado válido descarta claves extra y lo no pedido', () => {
  const long = 'a'.repeat(4096);
  const result = readDecipherResult(
    { n: long, sig: 'no pedido', extra: 'x' },
    { n: 'a' },
  );
  expect(result.n).toBe(long);
  expect(result.sig).toBeUndefined();
  expect(Object.keys(result)).not.toContain('extra');
  expect(
    readDecipherResult({ n: '1', sig: '2' }, { n: 'a', sig: 'b' }),
  ).toEqual({ n: '1', sig: '2' });
});

for (const [name, value] of Object.entries({
  'undefined': undefined,
  'null': null,
  'texto': 'n',
  'objeto vacío': {},
  'falta sig': { n: 'ok' },
  'número': { n: 'ok', sig: 1 },
  'objeto': { n: 'ok', sig: { toString: () => 'x' } },
  'texto vacío': { n: 'ok', sig: '' },
  'más de 4096': { n: 'ok', sig: 'a'.repeat(4097) },
})) {
  test(`el resultado inválido lanza: ${name}`, () => {
    expect(() => readDecipherResult(value, { n: 'a', sig: 'b' })).toThrow(
      /^(?!pendiente$)/,
    );
  });
}

test('el evaluador ejecuta el script y valida el resultado', async () => {
  const evaluator = createRemoteEvaluator({
    run: (script) => Promise.resolve(run(script)),
    timeoutMs: 1000,
  });
  expect(await evaluator.evaluate({ output }, { n: 'a' })).toEqual({
    n: 'n:a',
  });
});

test('las llamadas simultáneas no mezclan resultados', async () => {
  const evaluator = createRemoteEvaluator({
    run: async (script) => {
      await sleep(script.includes('lenta') ? 40 : 5);
      return run(script);
    },
    timeoutMs: 1000,
  });
  const results = await Promise.all(
    ['lenta', 'rapida'].map((n) => evaluator.evaluate({ output }, { n })),
  );
  expect(results).toEqual([{ n: 'n:lenta' }, { n: 'n:rapida' }]);
});

for (const [name, fail] of Object.entries<() => Promise<unknown>>({
  'no responde': () => new Promise(() => {}),
  'rechaza': () => Promise.reject(new Error('ventana cerrada')),
  'lanza al llamar': () => {
    throw new Error('ventana destruida');
  },
  'devuelve basura': () => Promise.resolve({ n: 1 }),
})) {
  test(`un fallo no impide la siguiente: la ventana ${name}`, async () => {
    let failing = true;
    const evaluator = createRemoteEvaluator({
      run: (script) => (failing ? fail() : Promise.resolve(run(script))),
      timeoutMs: 30,
    });
    await expect(
      evaluator.evaluate({ output }, { n: 'a' }),
    ).rejects.toBeInstanceOf(Error);
    failing = false;
    expect(await evaluator.evaluate({ output }, { n: 'b' })).toEqual({
      n: 'n:b',
    });
  });
}
