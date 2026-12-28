/**
 * Enlaces youtubemusic:// sin depender de electron.
 */
export const APP_PROTOCOL =
  '\u0079\u006f\u0075\u0074\u0075\u0062\u0065\u006d\u0075\u0073\u0069\u0063';

const PREFIX = `${APP_PROTOCOL}://`;

// Un enlace viene de cualquier web: la cola no crece sin límite.
const MAX_PENDING = 10;

export interface ProtocolLink {
  command: string;
  args: string[];
}

export type ProtocolLinkHandler = (command: string, ...args: string[]) => void;

export interface ProtocolInbox {
  receive(uri: string): void;
  ready(handler: ProtocolLinkHandler): void;
  /** Vuelve a guardar los enlaces hasta el siguiente `ready`. */
  hold(): void;
}

export function findProtocolLink(argv: readonly string[]): string | undefined {
  return argv.find((arg) => arg.startsWith(PREFIX));
}

export function parseProtocolLink(uri: string): ProtocolLink | null {
  if (!uri.startsWith(PREFIX)) return null;
  const path = uri.slice(PREFIX.length).replace(/\/$/, '');
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return null;
  }
  const [command, ...args] = decoded.split(' ');
  return command ? { command, args } : null;
}

export function createProtocolInbox(): ProtocolInbox {
  const pending: ProtocolLink[] = [];
  let handler: ProtocolLinkHandler | undefined;

  return {
    receive(uri) {
      const link = parseProtocolLink(uri);
      if (!link) return;
      if (handler) {
        handler(link.command, ...link.args);
        return;
      }
      pending.push(link);
      if (pending.length > MAX_PENDING) pending.shift();
    },
    ready(next) {
      handler = next;
      for (const { command, args } of pending.splice(0)) {
        next(command, ...args);
      }
    },
    hold() {
      handler = undefined;
    },
  };
}
