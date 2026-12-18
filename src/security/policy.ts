export type WindowOpenDecision =
  | 'allow-pip'
  | 'allow-internal'
  | 'external'
  | 'deny';

export const classifyWindowOpen = (
  _url: string,
  _frameName: string,
): WindowOpenDecision => {
  throw new Error('not implemented');
};

export const isAllowedMainNavigation = (_url: string): boolean => {
  throw new Error('not implemented');
};

export const isTrustedIpcSenderUrl = (_url: string): boolean => {
  throw new Error('not implemented');
};

export const isAllowedRendererChannel = (_channel: string): boolean => {
  throw new Error('not implemented');
};

export const decidePermission = (
  _permission: string,
  _requestingUrl: string,
): boolean => {
  throw new Error('not implemented');
};

export const isAllowedMprisUri = (_uri: string): boolean => {
  throw new Error('not implemented');
};

export const generateApiSecret = (): string => {
  throw new Error('not implemented');
};
