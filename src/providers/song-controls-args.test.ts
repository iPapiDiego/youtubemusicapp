import { expect, test } from '@playwright/test';

import { createValueControls } from './control-args';

const fake = () => {
  const sent: unknown[][] = [];
  const full: boolean[] = [];
  return {
    sent,
    full,
    controls: createValueControls(
      (...args: unknown[]) => sent.push(args),
      (value) => full.push(value),
    ),
  };
};

// Un enlace youtubemusic:// entrega los argumentos como cadenas sueltas.
test('los enlaces con número envían el número convertido', () => {
  const { sent, controls } = fake();
  controls.setVolume('7');
  controls.seekTo('30');
  controls.goBack('5');
  controls.goForward('10');
  controls.switchRepeat('2');
  expect(sent).toEqual([
    ['peard:update-volume', 7],
    ['peard:seek-to', 30],
    ['peard:seek-by', -5],
    ['peard:seek-by', 10],
    ['peard:switch-repeat', 2],
  ]);
});

test('lo que no es un número finito se ignora', () => {
  const { sent, controls } = fake();
  for (const value of ['', ' ', 'abc', 'NaN', 'Infinity', '-Infinity', NaN, Infinity]) {
    for (const command of ['setVolume', 'seekTo', 'goBack', 'goForward', 'switchRepeat'] as const) {
      controls[command](value);
    }
  }
  controls.setVolume([]);
  expect(sent).toEqual([]);
});

test('el volumen queda entre 0 y 100', () => {
  const { sent, controls } = fake();
  controls.setVolume('500');
  controls.setVolume(-3);
  expect(sent.map(([, value]) => value)).toEqual([100, 0]);
});

test('setFullscreen solo acepta true o false', () => {
  const { sent, full, controls } = fake();
  controls.setFullscreen('true');
  controls.setFullscreen('false');
  controls.setFullscreen('yes');
  controls.setFullscreen(true);
  expect(full).toEqual([true, false, true]);
  expect(sent.map(([, value]) => value)).toEqual([true, false, true]);
});

test('con números sigue igual que antes', () => {
  const { sent, controls } = fake();
  controls.setVolume(42);
  controls.seekTo(12.5);
  controls.goBack(10);
  controls.goForward(10);
  controls.switchRepeat();
  controls.switchRepeat(2);
  expect(sent).toEqual([
    ['peard:update-volume', 42],
    ['peard:seek-to', 12.5],
    ['peard:seek-by', -10],
    ['peard:seek-by', 10],
    ['peard:switch-repeat', 1],
    ['peard:switch-repeat', 2],
  ]);
});

test('las cadenas de la cola no pasan por aquí', () => {
  const { controls } = fake();
  expect(Object.keys(controls).sort()).toEqual([
    'goBack',
    'goForward',
    'seekTo',
    'setFullscreen',
    'setVolume',
    'switchRepeat',
  ]);
});
