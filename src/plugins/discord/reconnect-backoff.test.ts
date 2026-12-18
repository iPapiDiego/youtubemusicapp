import { expect, test } from '@playwright/test';

import {
  DISCORD_RECONNECT_BASE_DELAY_MS,
  DISCORD_RECONNECT_MAX_DELAY_MS,
  DiscordReconnectBackoff,
} from './reconnect-backoff';

test('doubles the retry delay from 5 seconds and caps it at 5 minutes', () => {
  const backoff = new DiscordReconnectBackoff();

  expect([
    backoff.nextDelay(),
    backoff.nextDelay(),
    backoff.nextDelay(),
    backoff.nextDelay(),
    backoff.nextDelay(),
    backoff.nextDelay(),
    backoff.nextDelay(),
    backoff.nextDelay(),
    backoff.nextDelay(),
  ]).toEqual([
    5_000, 10_000, 20_000, 40_000, 80_000, 160_000, 300_000, 300_000, 300_000,
  ]);
  expect(DISCORD_RECONNECT_BASE_DELAY_MS).toBe(5_000);
  expect(DISCORD_RECONNECT_MAX_DELAY_MS).toBe(300_000);
});

test('reset starts the sequence again from 5 seconds', () => {
  const backoff = new DiscordReconnectBackoff();

  expect(backoff.nextDelay()).toBe(5_000);
  expect(backoff.nextDelay()).toBe(10_000);
  expect(backoff.nextDelay()).toBe(20_000);

  backoff.reset();
  expect(backoff.nextDelay()).toBe(5_000);
  expect(backoff.nextDelay()).toBe(10_000);
});
