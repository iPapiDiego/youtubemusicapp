import { generateApiSecret } from '@/security/policy';

export enum AuthStrategy {
  AUTH_AT_FIRST = 'AUTH_AT_FIRST',
  NONE = 'NONE',
}

export interface APIServerConfig {
  enabled: boolean;
  hostname: string;
  port: number;
  authStrategy: AuthStrategy;
  secret: string;

  authorizedClients: string[];
  /** Orígenes web extra que pueden usar la API; solo se edita en el archivo. */
  allowedOrigins: string[];
  useHttps: boolean;
  certPath: string;
  keyPath: string;
}

export const defaultAPIServerConfig: APIServerConfig = {
  enabled: false,
  hostname: '127.0.0.1',
  port: 26538,
  authStrategy: AuthStrategy.AUTH_AT_FIRST,
  secret: generateApiSecret(),

  authorizedClients: [],
  allowedOrigins: [],
  useHttps: false,
  certPath: '',
  keyPath: '',
};
