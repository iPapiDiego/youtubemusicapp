/**
 * Enlaces youtubemusic:// sin depender de electron.
 * Solo firmas: la implementación está pendiente.
 */
export interface ProtocolLink {
  command: string;
  args: string[];
}

export type ProtocolLinkHandler = (command: string, ...args: string[]) => void;

export interface ProtocolInbox {
  receive(uri: string): void;
  ready(handler: ProtocolLinkHandler): void;
}

export function findProtocolLink(_argv: readonly string[]): string | undefined {
  throw new Error('pendiente');
}

export function parseProtocolLink(_uri: string): ProtocolLink | null {
  throw new Error('pendiente');
}

export function createProtocolInbox(): ProtocolInbox {
  throw new Error('pendiente');
}
