import { expect, test } from '@playwright/test';

import { createAuthPrompt } from './auth-prompt';

const COOLDOWN = 5000;

const setup = (answer: (id: string) => Promise<boolean>) => {
  const asked: string[] = [];
  const clock = { now: 1000 };
  const prompt = createAuthPrompt({
    ask: (id) => {
      asked.push(id);
      return answer(id);
    },
    now: () => clock.now,
    cooldownMs: COOLDOWN,
  });
  return { asked, clock, prompt };
};

test('permitir da allowed y no deja espera', async () => {
  const { asked, prompt } = setup(() => Promise.resolve(true));
  expect(await prompt.request('a')).toBe('allowed');
  expect(await prompt.request('b')).toBe('allowed');
  expect(asked).toEqual(['a', 'b']);
});

test('solo hay un aviso abierto a la vez', async () => {
  let answer: (value: boolean) => void = () => {};
  const { asked, prompt } = setup(
    () => new Promise<boolean>((resolve) => (answer = resolve)),
  );
  const first = prompt.request('a');
  expect(await prompt.request('a')).toBe('busy');
  expect(await prompt.request('b')).toBe('busy');
  answer(true);
  expect(await first).toBe('allowed');
  expect(asked).toEqual(['a']);
});

test('tras denegar hay espera desde la respuesta, para cualquier id', async () => {
  let allow = false;
  const { asked, clock, prompt } = setup(() => {
    clock.now += 60_000; // El usuario tarda en contestar.
    return Promise.resolve(allow);
  });
  expect(await prompt.request('a')).toBe('denied');
  const deniedAt = clock.now;

  clock.now = deniedAt + 1;
  expect(await prompt.request('a')).toBe('busy');
  clock.now = deniedAt + COOLDOWN - 1;
  expect(await prompt.request('b')).toBe('busy');
  expect(asked).toEqual(['a']);

  // Los intentos rechazados no alargan la espera.
  allow = true;
  clock.now = deniedAt + COOLDOWN + 1;
  expect(await prompt.request('b')).toBe('allowed');
  expect(asked).toEqual(['a', 'b']);
});

for (const [name, fail] of Object.entries<() => Promise<boolean>>({
  'rechaza': () => Promise.reject(new Error('sin ventana')),
  'lanza al llamar': () => {
    throw new Error('sin ventana');
  },
})) {
  test(`si ask ${name} cuenta como denegado y no se bloquea`, async () => {
    let failing = true;
    const { clock, prompt } = setup(() =>
      failing ? fail() : Promise.resolve(true),
    );
    expect(await prompt.request('a')).toBe('denied');
    expect(await prompt.request('a')).toBe('busy');
    failing = false;
    clock.now += COOLDOWN + 1;
    expect(await prompt.request('a')).toBe('allowed');
  });
}

test('un id inválido se deniega sin mostrar el aviso', async () => {
  const { asked, prompt } = setup(() => Promise.resolve(true));
  for (const id of [
    '',
    'a'.repeat(65),
    'a\nb',
    'a\tb',
    'a\u0000',
    '\u001b[31m',
    'a\u007f',
    'a\u0085b',
  ]) {
    expect(await prompt.request(id), JSON.stringify(id)).toBe('denied');
  }
  expect(asked).toEqual([]);
  // No cuenta como denegación del usuario: no deja espera.
  const valid = 'a'.repeat(64);
  expect(await prompt.request(valid)).toBe('allowed');
  expect(asked).toEqual([valid]);
});
