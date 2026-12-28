import { BrowserWindow, session } from 'electron';
import {
  Platform,
  type Types,
} from '\u0079\u006f\u0075\u0074\u0075\u0062\u0065i.js';

import { createIdleCloser } from './idle-closer';
import {
  createRemoteEvaluator,
  type DecipherValues,
  isolatedContents,
} from './remote-eval';

// El código del reproductor de YouTube (descifrado de n y sig) es remoto: corre
// en un renderer con sandbox, sin Node, sin preload, sin red y con una sesión
// en memoria distinta de la del usuario.
const PARTITION = 'glassy-decipher';
const BLANK_PAGE = `data:text/html,${encodeURIComponent(
  '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-eval\'">',
)}`;
const TIMEOUT_MS = 10_000;
// Con el descargador en reposo la ventana no se queda ocupando memoria.
const IDLE_CLOSE_MS = 5 * 60_000;

type Isolated = {
  win: BrowserWindow;
  ready: Promise<void>;
  /** `kill` mata el proceso: solo si el script falló o pasó el tope. */
  discard: (kill?: boolean) => void;
};

let parent: BrowserWindow | undefined;
let current: Isolated | undefined;
let queue: Promise<unknown> = Promise.resolve();

const isolatedSession = () => {
  const isolated = session.fromPartition(PARTITION, { cache: false });
  // Todo cancelado salvo la propia página en blanco.
  isolated.webRequest.onBeforeRequest((details, callback) =>
    callback({ cancel: details.url !== BLANK_PAGE }),
  );
  isolated.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false),
  );
  isolated.setPermissionCheckHandler(() => false);
  isolated.removeAllListeners('will-download');
  isolated.on('will-download', (event) => event.preventDefault());
  return isolated;
};

const createIsolated = (): Isolated => {
  const owner = parent;
  if (!owner || owner.isDestroyed()) {
    throw new Error('No window to run the player script');
  }

  const isolated = isolatedSession();
  const win = new BrowserWindow({
    parent: owner,
    show: false,
    skipTaskbar: true,
    webPreferences: {
      session: isolated,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: false,
    },
  });
  const contents = win.webContents;
  isolatedContents.add(contents);
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event) => event.preventDefault());
  contents.on('will-redirect', (event) => event.preventDefault());
  // WebRTC no pasa por webRequest: sin UDP directo y con un proxy que no existe.
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');

  let discarded = false;
  const discard = (kill = false) => {
    if (discarded) return;
    discarded = true;
    if (current === entry) current = undefined;
    owner.removeListener('closed', release);
    if (win.isDestroyed()) return;
    // Un bucle infinito no atiende al cierre: hay que matar su proceso. Uno
    // sano se cierra sin forzar el fallo, que dejaría informes del sistema.
    if (kill && !contents.isDestroyed()) contents.forcefullyCrashRenderer();
    win.destroy();
  };
  // Los eventos pasan argumentos: no deben llegar como `kill`.
  const release = () => discard();
  // En Linux una ventana oculta viva impediría `window-all-closed`.
  owner.once('closed', release);
  win.once('closed', release);
  contents.once('render-process-gone', release);

  const ready = isolated
    .setProxy({
      proxyRules: 'http://127.0.0.1:1',
      proxyBypassRules: '<-loopback>',
    })
    .then(() => win.loadURL(BLANK_PAGE));
  const entry = { win, ready, discard };
  return entry;
};

const evaluator = createRemoteEvaluator({
  run: async (script) => {
    const entry = (current ??= createIsolated());
    await entry.ready;
    const value: unknown =
      await entry.win.webContents.executeJavaScript(script);
    return value;
  },
  timeoutMs: TIMEOUT_MS,
});

// La siguiente llamada la vuelve a crear.
const idle = createIdleCloser(() => current?.discard(), IDLE_CLOSE_MS);

// De una en una: así el tope cuenta solo la llamada que está corriendo.
const evaluate = (
  data: Types.BuildScriptResult,
  env: DecipherValues,
): Promise<DecipherValues> => {
  const task = queue.then(async () => {
    try {
      return await evaluator.evaluate(data, env);
    } catch (error) {
      current?.discard(true);
      throw error;
    }
  });
  queue = task.catch(() => undefined);
  // Contando desde que se encola: no se cierra con llamadas pendientes.
  return idle.run(() => task);
};

/**
 * Único sitio que fija `Platform.shim.eval`. La ventana se crea con el primer
 * descifrado y se reutiliza.
 */
export const installDecipherEval = (mainWindow: BrowserWindow) => {
  parent = mainWindow;
  Platform.shim.eval = (data, env) => evaluate(data, env);
};
