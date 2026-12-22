import { expect, test } from '@playwright/test';

import { isNewerVersion } from './version';

test.describe('isNewerVersion', () => {
  test('una versión mayor es más nueva', () => {
    expect(isNewerVersion('4.6.5', '4.6.4')).toBe(true);
    expect(isNewerVersion('4.7.0', '4.6.4')).toBe(true);
    expect(isNewerVersion('5.0.0', '4.6.4')).toBe(true);
  });

  test('compara por número, no por texto', () => {
    expect(isNewerVersion('4.10.0', '4.9.9')).toBe(true);
    expect(isNewerVersion('4.9.9', '4.10.0')).toBe(false);
  });

  test('acepta el prefijo v', () => {
    expect(isNewerVersion('v4.6.5', '4.6.4')).toBe(true);
    expect(isNewerVersion('v4.6.4', '4.6.4')).toBe(false);
  });

  test('una versión igual o menor no es más nueva', () => {
    expect(isNewerVersion('4.6.4', '4.6.4')).toBe(false);
    expect(isNewerVersion('4.6.3', '4.6.4')).toBe(false);
    expect(isNewerVersion('3.9.9', '4.6.4')).toBe(false);
  });

  test('una versión inválida devuelve false', () => {
    for (const invalid of ['', 'abc', 'latest', 'v']) {
      expect(isNewerVersion(invalid, '4.6.4')).toBe(false);
    }
  });
});
