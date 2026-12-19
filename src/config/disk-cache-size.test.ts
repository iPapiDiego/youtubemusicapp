import { expect, test } from '@playwright/test';

import {
  DEFAULT_DISK_CACHE_SIZE_MB,
  DISK_CACHE_SIZE_OPTIONS,
  resolveDiskCacheSizeMB,
} from './defaults';

test('accepts every allowed disk cache size', () => {
  expect(DISK_CACHE_SIZE_OPTIONS).toEqual([512, 1024, 2048, 5120, 10240]);
  for (const size of DISK_CACHE_SIZE_OPTIONS) {
    expect(resolveDiskCacheSizeMB(size)).toBe(size);
  }
});

test('falls back to 1024 MB for missing or invalid values', () => {
  expect(DEFAULT_DISK_CACHE_SIZE_MB).toBe(1024);
  expect(resolveDiskCacheSizeMB(undefined)).toBe(1024);
  expect(resolveDiskCacheSizeMB(null)).toBe(1024);
  expect(resolveDiskCacheSizeMB(0)).toBe(1024);
  expect(resolveDiskCacheSizeMB(999)).toBe(1024);
  expect(resolveDiskCacheSizeMB('2048')).toBe(1024);
  expect(resolveDiskCacheSizeMB(2048.5)).toBe(1024);
});
