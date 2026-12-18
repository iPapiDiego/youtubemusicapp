/**
 * Exponential backoff for Discord RPC reconnection attempts.
 * Kept free of Electron imports so it can be unit-tested.
 */

export const DISCORD_RECONNECT_BASE_DELAY_MS = 5_000;
export const DISCORD_RECONNECT_MAX_DELAY_MS = 5 * 60 * 1000;

/**
 * Returns 5 s, 10 s, 20 s, 40 s, 80 s, 160 s, 300 s, 300 s, ...
 */
export class DiscordReconnectBackoff {
  private attempt = 0;

  nextDelay(): number {
    const delay = Math.min(
      DISCORD_RECONNECT_BASE_DELAY_MS * (2 ** this.attempt),
      DISCORD_RECONNECT_MAX_DELAY_MS,
    );
    this.attempt++;
    return delay;
  }

  reset(): void {
    this.attempt = 0;
  }
}
