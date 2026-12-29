import { expect, test } from '@playwright/test';
import Color from 'color';

import { generatedCover } from './logic';

/** Lo que hace el tema: color medio de la carátula, un 30 % más oscuro. */
const themeColor = (id: string) => {
  const svg = decodeURIComponent(generatedCover(id));
  const stops = [...svg.matchAll(/stop-color="([^"]+)"/g)].map(([, value]) =>
    Color(value).rgb().array(),
  );
  const average = [0, 1, 2].map((i) => (stops[0][i] + stops[1][i]) / 2);
  return Color.rgb(average).darken(0.3);
};

test('every generated cover leaves a readable progress bar', () => {
  const hues = new Set<number>();
  for (let i = 0; i < 1000; i++) {
    const color = themeColor(`track-${i}`);
    expect(color.contrast(Color('#0f0f0f'))).toBeGreaterThan(3);
    // Por encima de 0.5 el tema volvería a oscurecerlo.
    expect(color.luminosity()).toBeLessThan(0.5);
    hues.add(Math.floor(color.hue() / 30));
  }
  expect(hues.size).toBe(12);
});
