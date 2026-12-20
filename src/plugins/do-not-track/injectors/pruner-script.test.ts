import vm from 'node:vm';

import { expect, test } from '@playwright/test';

import {
  PRUNED_KEYS,
  PRUNED_NESTED_CONTAINERS,
  PRUNER_SCRIPT,
} from './pruner-script';

interface Sandbox {
  JSON: JSON;
  Response: { prototype: { json: () => Promise<unknown> } };
}

/** Ejecuta el script del mundo principal en un contexto limpio con JSON y Response propios. */
const createWorld = (body: unknown = {}) => {
  class FakeResponse {
    json() {
      return Promise.resolve(body);
    }
  }
  const sandbox = vm.createContext({ Response: FakeResponse }) as Sandbox;
  vm.runInContext(PRUNER_SCRIPT, sandbox);
  return {
    parse: (text: string) =>
      vm.runInContext(`JSON.parse(${JSON.stringify(text)})`, sandbox) as unknown,
    json: () =>
      new (sandbox.Response as unknown as new () => { json(): Promise<unknown> })().json(),
  };
};

const allAds = () => ({
  playerAds: [1],
  adPlacements: [2],
  adSlots: [3],
});

const keep = { videoDetails: { videoId: 'abc' }, streamingData: { x: 1 } };

test('se podan exactamente estas claves', () => {
  expect([...PRUNED_KEYS]).toEqual(['playerAds', 'adPlacements', 'adSlots']);
  expect([...PRUNED_NESTED_CONTAINERS]).toEqual([
    'playerResponse',
    'ytInitialPlayerResponse',
  ]);
});

test('el script solo contiene las claves y contenedores declarados', () => {
  for (const key of PRUNED_KEYS) expect(PRUNER_SCRIPT).toContain(key);
  for (const container of PRUNED_NESTED_CONTAINERS) {
    expect(PRUNER_SCRIPT).toContain(container);
  }
  // sin cruce de mundos: nada de _pruner ni contextBridge
  expect(PRUNER_SCRIPT).not.toContain('_pruner');
  expect(PRUNER_SCRIPT).not.toContain('contextBridge');
});

test('JSON.parse poda las claves en la raíz', () => {
  const world = createWorld();
  const result = world.parse(JSON.stringify({ ...allAds(), ...keep })) as Record<
    string,
    unknown
  >;
  expect(result).toEqual(keep);
});

test('JSON.parse poda dentro de playerResponse y ytInitialPlayerResponse', () => {
  const world = createWorld();
  const result = world.parse(
    JSON.stringify({
      playerResponse: { ...allAds(), ...keep },
      ytInitialPlayerResponse: { ...allAds(), ...keep },
      other: { ...allAds() },
    }),
  );
  expect(result).toEqual({
    playerResponse: keep,
    ytInitialPlayerResponse: keep,
    // solo un nivel: otros contenedores no se tocan
    other: allAds(),
  });
});

test('no poda claves anidadas más hondo ni en otros nombres', () => {
  const world = createWorld();
  const input = {
    playerResponse: { deep: allAds() },
    adPlacementsExtra: 1,
    nested: { playerResponse: allAds() },
  };
  expect(world.parse(JSON.stringify(input))).toEqual(input);
});

test('Response.json poda igual que JSON.parse', async () => {
  const body = {
    ...allAds(),
    ...keep,
    playerResponse: { ...allAds(), ...keep },
  };
  const world = createWorld(body);
  await expect(world.json()).resolves.toEqual({
    ...keep,
    playerResponse: keep,
  });
});

test('valores no objeto pasan sin lanzar', () => {
  const world = createWorld(null);
  expect(world.parse('null')).toBeNull();
  expect(world.parse('1')).toBe(1);
  expect(world.parse('"texto"')).toBe('texto');
  expect(world.parse('true')).toBe(true);
  expect(world.parse('[]')).toEqual([]);
});

test('Response.json con cuerpo no objeto no lanza', async () => {
  await expect(createWorld(null).json()).resolves.toBeNull();
  await expect(createWorld(7).json()).resolves.toBe(7);
});

test('playerResponse no objeto no rompe el podado', () => {
  const world = createWorld();
  expect(
    world.parse(JSON.stringify({ playerResponse: 'x', adSlots: [1], a: 1 })),
  ).toEqual({ playerResponse: 'x', a: 1 });
});
