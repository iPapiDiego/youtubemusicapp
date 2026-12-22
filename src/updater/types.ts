export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'installing'
  | 'error';

export type UpdateErrorCode = 'network' | 'checksum' | 'install' | 'unknown';

export type UpdateStep = 'check' | 'download' | 'install';

export interface UpdateState {
  status: UpdateStatus;
  currentVersion: string;
  version?: string;
  /** 0-100, entero */
  percent?: number;
  errorCode?: UpdateErrorCode;
  failedStep?: UpdateStep;
  autoInstall: boolean;
  manualOnly: boolean;
}

export class UpdateError extends Error {
  readonly code: UpdateErrorCode;

  constructor(code: UpdateErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'UpdateError';
    this.code = code;
  }
}

export type UpdateKind = 'mac' | 'appimage' | 'deb' | 'rpm' | 'manual';

export interface UpdateBackend {
  kind: UpdateKind;
  check(): Promise<{ version: string } | null>;
  download(onProgress: (percent: number) => void): Promise<void>;
  install(options: { relaunch: boolean }): Promise<void>;
}

export interface UpdateSettings {
  getAutoInstall(): boolean;
  setAutoInstall(value: boolean): void;
  getStartupCheck(): boolean;
  setStartupCheck(value: boolean): void;
}
