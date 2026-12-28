import { expect, test } from '@playwright/test';

import { redactProxyUrl } from './redact-proxy';

test('quita usuario y contraseña', () => {
  expect(redactProxyUrl('socks5://user:s3cret@10.0.0.1:1080')).toBe(
    'socks5://10.0.0.1:1080',
  );
  expect(redactProxyUrl('http://user@proxy.local:8080/')).toBe(
    'http://proxy.local:8080',
  );
});

test('una URL sin credenciales se sigue viendo', () => {
  expect(redactProxyUrl('socks5://127.0.0.1:4545')).toBe(
    'socks5://127.0.0.1:4545',
  );
});

test('si no se puede analizar no se imprime el valor', () => {
  for (const value of [
    'user:s3cret@10.0.0.1:1080',
    'socks5://user:s3#cret@host:1080',
    'socks5://user:12#cret@host:1080',
    'socks5://user:12/s3cret@host:1080',
    'http=user:s3cret@a:1;https=user:s3cret@b:2',
  ]) {
    expect(redactProxyUrl(value)).toBe('<oculto>');
  }
});
