#!/usr/bin/env node
// Diagnóstico de GPU en Linux para Glassy Music (YouTube Music).
// Se ejecuta con el Node de Electron (ELECTRON_RUN_AS_NODE=1) o con node 22+.
// Las funciones puras de cálculo se exportan para poder probarlas con node.

import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync, spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const APP_PACKAGE = 'glassy-music-nankill';
const WATCH_URL = 'https://music.youtube.com/watch?v=fJ9rUzIMcZQ';
const SETTLE_MS = 3000;
const COUNTDOWN_S = 10;
const MEASURE_MS = 10000;
const RAF_EXTRA_TIMEOUT_MS = 3000;
const STARTUP_TIMEOUT_MS = 45000;
const OUTPUT_FILE = 'diagnostico-gpu-linux.txt';

const PHASES = [
  {
    label: '1 visible+foco',
    title: 'Visible y enfocada',
    action: 'Haz clic dentro de la ventana de YouTube Music para que quede visible y con el foco.',
    actionAfterEnter: true,
  },
  {
    label: '2 terminal',
    title: 'Visible con la terminal enfocada',
    action: 'Haz clic en esta terminal para que tenga el foco, SIN tapar ni minimizar la ventana de YouTube Music.',
  },
  {
    label: '3 mín. app',
    title: 'Minimizada con el botón de la app',
    action: 'Minimiza la ventana de YouTube Music usando su propio botón de minimizar.',
  },
  {
    label: '4 mín. sistema',
    title: 'Minimizada desde el sistema',
    action: 'Restaura la ventana si está minimizada y vuelve a minimizarla desde el sistema (dock, barra de tareas o atajo del compositor).',
  },
  {
    label: '5 pantalla completa',
    title: 'Tapada por una ventana a pantalla completa',
    action: 'Pon esta misma terminal a pantalla completa con F11 (opción fácil) o abre otra aplicación o ventana en pantalla completa que tape por completo la ventana de YouTube Music.',
    actionAfterEnter: true,
  },
  {
    label: '6 restaurada',
    title: 'Restaurada',
    action: 'Si la terminal estaba a pantalla completa, sal con F11; restaura YouTube Music y haz clic dentro de ella para que quede visible y enfocada.',
    actionAfterEnter: true,
  },
];

// --- Funciones puras de cálculo (exportadas para las pruebas) ---------------

/**
 * Parsea el fdinfo de un descriptor DRM de /proc/<pid>/fdinfo/<fd>.
 * Devuelve { driver, clientId, pdev, engines: { nombre: ns } } o null.
 */
export function parseFdinfo(text) {
  if (typeof text !== 'string') return null;
  let driver = null;
  let clientId = null;
  let pdev = null;
  let sawDrm = false;
  const engines = {};

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();

    if (key === 'drm-driver') {
      driver = value || null;
      sawDrm = true;
    } else if (key === 'drm-client-id') {
      const parsed = Number.parseInt(value, 10);
      if (Number.isFinite(parsed)) clientId = parsed;
      sawDrm = true;
    } else if (key === 'drm-pdev') {
      pdev = value || null;
      sawDrm = true;
    } else if (key.startsWith('drm-engine-') && !key.startsWith('drm-engine-capacity-')) {
      const engine = key.slice('drm-engine-'.length);
      if (!engine) continue;
      // El formato de DRM es «<ns> ns»; las líneas de capacidad no llevan unidad.
      const match = value.match(/^(\d+)\s*ns$/i);
      if (!match) continue;
      const ns = Number(match[1]);
      if (Number.isFinite(ns)) {
        engines[engine] = ns;
        sawDrm = true;
      }
    }
  }

  if (!sawDrm) return null;
  if (!driver && Object.keys(engines).length === 0) return null;
  return { driver, clientId, pdev, engines };
}

/** Clave de deduplicación de un cliente DRM: driver + dispositivo + drm-client-id. */
export function drmClientKey(parsed, fallback = '') {
  const id =
    parsed.clientId !== null && parsed.clientId !== undefined
      ? String(parsed.clientId)
      : `sin-id:${fallback}`;
  return `${parsed.driver ?? 'desconocido'}|${parsed.pdev ?? ''}|${id}`;
}

/**
 * Construye la foto de clientes DRM a partir de lecturas de fdinfo.
 * Cada elemento puede ser un texto o { text, fallbackKey }. Deduplica por
 * drm-client-id (un mismo cliente aparece en varios fd del mismo proceso).
 */
export function snapshotFromFdinfo(items) {
  const clients = new Map();
  for (const item of items ?? []) {
    const text = typeof item === 'string' ? item : item?.text;
    const fallback = typeof item === 'string' ? '' : (item?.fallbackKey ?? '');
    const parsed = parseFdinfo(text);
    if (!parsed) continue;
    const key = drmClientKey(parsed, fallback);
    if (!clients.has(key)) {
      clients.set(key, { ...parsed, engines: { ...parsed.engines }, key });
    }
  }
  return clients;
}

/** Suma los nanosegundos de cada motor entre todos los clientes únicos. */
export function engineTotals(snapshot) {
  const totals = {};
  for (const client of snapshot.values()) {
    for (const [engine, ns] of Object.entries(client.engines)) {
      totals[engine] = (totals[engine] ?? 0) + ns;
    }
  }
  return totals;
}

/**
 * Diferencia de motores DRM entre dos fotos, emparejando clientes por su
 * clave (drm-client-id deduplicado). Los clientes nuevos o desaparecidos no
 * se inventan: solo se restan los presentes en ambas fotos.
 */
export function diffDrmSnapshots(start, end) {
  const enginesNs = {};
  const drivers = new Set();
  let matchedClients = 0;

  for (const [key, endClient] of end.entries()) {
    const startClient = start.get(key);
    if (!startClient) continue;
    matchedClients += 1;
    if (endClient.driver) drivers.add(endClient.driver);
    const engineNames = new Set([
      ...Object.keys(endClient.engines),
      ...Object.keys(startClient.engines),
    ]);
    for (const engine of engineNames) {
      const endNs = endClient.engines[engine] ?? 0;
      const startNs = startClient.engines[engine] ?? 0;
      const delta = Math.max(0, endNs - startNs);
      enginesNs[engine] = (enginesNs[engine] ?? 0) + delta;
    }
  }

  let totalNs = 0;
  for (const ns of Object.values(enginesNs)) totalNs += ns;
  return { enginesNs, totalNs, drivers: [...drivers], clients: end.size, matchedClients };
}

/** Parsea /proc/<pid>/stat: estado, ppid y ticks de CPU (utime + stime). */
export function parseProcStat(statText) {
  if (typeof statText !== 'string') return null;
  const close = statText.lastIndexOf(')');
  if (close < 0) return null;
  const rest = statText.slice(close + 1).trim().split(/\s+/);
  // rest[0] = estado (campo 3), rest[1] = ppid (4), rest[11] = utime (14), rest[12] = stime (15)
  if (rest.length < 13) return null;
  const utime = Number(rest[11]);
  const stime = Number(rest[12]);
  if (!Number.isFinite(utime) || !Number.isFinite(stime)) return null;
  const ppid = Number.parseInt(rest[1], 10);
  return {
    state: rest[0],
    ppid: Number.isFinite(ppid) ? ppid : null,
    utimeTicks: utime,
    stimeTicks: stime,
  };
}

/** Parsea la salida de `nvidia-smi pmon -c 1`. Devuelve filas o null. */
export function parseNvidiaPmon(output) {
  if (typeof output !== 'string') return null;
  const lines = output.split(/\r?\n/);
  let header = null;
  const rows = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const cols = line.replace(/^#+\s*/, '').split(/\s+/);
      if (cols.includes('pid') && cols.includes('sm')) header = cols;
      continue;
    }
    if (!header) continue;
    if (/no devices|not supported|not found|unable/i.test(line)) continue;
    const parts = line.split(/\s+/);
    const indexOf = (name) => header.indexOf(name);
    const pidStr = parts[indexOf('pid')];
    if (!/^\d+$/.test(pidStr ?? '')) continue;
    const numberOrNull = (name) => {
      const idx = indexOf(name);
      if (idx < 0) return null;
      const value = parts[idx];
      if (value === undefined || value === '-' || value === '[N/A]' || value === 'N/A') return null;
      const n = Number.parseFloat(value);
      return Number.isFinite(n) ? n : null;
    };
    const cmdIdx = indexOf('command');
    rows.push({
      gpu: indexOf('gpu') >= 0 ? (parts[indexOf('gpu')] ?? null) : null,
      pid: Number(pidStr),
      type: indexOf('type') >= 0 ? (parts[indexOf('type')] ?? null) : null,
      sm: numberOrNull('sm'),
      mem: numberOrNull('mem'),
      enc: numberOrNull('enc'),
      dec: numberOrNull('dec'),
      command: cmdIdx >= 0 ? parts.slice(cmdIdx).join(' ') : null,
    });
  }

  return header ? rows : null;
}

/** Suma sm/mem de las filas de nvidia-smi pmon que pertenecen a la app. */
export function summarizeNvidiaPmon(rows, appPids) {
  if (!Array.isArray(rows)) return null;
  const pids = appPids instanceof Set ? appPids : new Set(appPids);
  const matched = rows.filter((row) => pids.has(row.pid));
  if (matched.length === 0) return { matched: 0, smPct: 0, memPct: 0 };
  let smPct = 0;
  let memPct = 0;
  for (const row of matched) {
    if (typeof row.sm === 'number') smPct += row.sm;
    if (typeof row.mem === 'number') memPct += row.mem;
  }
  return { matched: matched.length, smPct, memPct };
}

/** Porcentaje de tiempo de un motor respecto a la ventana medida. */
export function engineBusyPercent(ns, windowSec) {
  if (!(windowSec > 0) || !Number.isFinite(ns)) return null;
  return (ns / 1e9 / windowSec) * 100;
}

/**
 * Formatea la diferencia de motores como ms de motor por segundo de ventana.
 * 1000 ms/s equivale al 100% de un motor.
 */
export function formatEngines(enginesNs, windowSec, maxEngines = Infinity, decimals = 1) {
  const entries = Object.entries(enginesNs ?? {});
  if (entries.length === 0 || !(windowSec > 0)) return 'n/d';
  entries.sort((a, b) => b[1] - a[1]);
  return entries
    .slice(0, maxEngines)
    .map(([engine, ns]) => `${engine}=${(ns / 1e6 / windowSec).toFixed(decimals)}`)
    .join(' ');
}

/** Quita rutas del home y nombres de usuario de cualquier texto mostrado. */
export function redact(text) {
  let result = String(text ?? '');
  const homes = new Set([os.homedir(), process.env.HOME].filter((h) => h && h.length > 1));
  for (const home of homes) result = result.split(home).join('~');
  result = result.replace(/\/(?:home|Users)\/[^/\s"'`]+/g, '~');
  return result;
}

/** Construye la tabla Markdown corta que se imprime y se guarda en el archivo. */
export function formatTable(rows, envLine, notes = []) {
  const headers = [
    'Fase',
    'rAF/s',
    'vis',
    'foco',
    'host-hid',
    'detach',
    'pausa',
    'GPU app ms/s',
    'gpu_busy%',
    'NVIDIA sm%',
    'CPU GPU%',
    'CPU rend%',
  ];
  const keys = [
    'label',
    'raf',
    'vis',
    'focus',
    'hostHidden',
    'detached',
    'videoPaused',
    'gpu',
    'gpuBusy',
    'nvidia',
    'cpuGpu',
    'cpuRenderer',
  ];
  const lines = [];
  if (envLine) {
    lines.push(envLine);
    lines.push('');
  }
  lines.push(`| ${headers.join(' | ')} |`);
  lines.push(`| ${headers.map(() => '---').join(' | ')} |`);
  for (const row of rows) {
    lines.push(`| ${keys.map((key) => String(row[key] ?? 'n/d')).join(' | ')} |`);
  }
  if (notes.length > 0) {
    lines.push('');
    for (const note of notes) lines.push(note);
  }
  return lines.join('\n');
}

// --- Utilidades del sistema -------------------------------------------------

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}: tiempo de espera agotado`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function readText(file, maxBytes = 0) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    if (maxBytes > 0 && text.length > maxBytes) return text.slice(0, maxBytes);
    return text;
  } catch {
    return null;
  }
}

function readTrim(file) {
  const text = readText(file, 64 * 1024);
  return text === null ? null : text.trim();
}

function runCommand(cmd, args = [], timeout = 3000) {
  try {
    const env = { ...process.env, LC_ALL: 'C', LANG: 'C' };
    return execFileSync(cmd, args, {
      encoding: 'utf8',
      timeout,
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
      maxBuffer: 1024 * 1024,
    }).trim();
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'EACCES')) return null;
    if (err && typeof err.stdout === 'string' && err.stdout.trim()) return err.stdout.trim();
    return null;
  }
}

function isExecutableFile(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return false;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findAppPathInNode() {
  const home = os.homedir();
  const candidates = [
    '/usr/bin/glassy-music-nankill',
    '/opt/YouTube Music/glassy-music-nankill',
    path.join(home, 'Applications', 'YouTube-Music.AppImage'),
    path.join(home, 'Applications', 'YouTube-Music-x86_64.AppImage'),
  ];
  for (const candidate of candidates) {
    if (isExecutableFile(candidate)) return candidate;
  }
  for (const [cmd, args] of [
    ['dpkg-query', ['-L', APP_PACKAGE]],
    ['rpm', ['-ql', APP_PACKAGE]],
  ]) {
    const out = runCommand(cmd, args, 3000);
    if (!out) continue;
    for (const line of out.split(/\r?\n/)) {
      if (line.endsWith('/glassy-music-nankill') && isExecutableFile(line)) return line;
    }
  }
  const desktop = readText(path.join(home, '.local/share/applications/youtube-music.desktop'));
  if (desktop) {
    const quoted = desktop.match(/^Exec="([^"]+)"/m);
    if (quoted && isExecutableFile(quoted[1])) return quoted[1];
    const plain = desktop.match(/^Exec=(.+?)(?:\s+%[fFuUdDnNickvm]|$)/m);
    if (plain && isExecutableFile(plain[1])) return plain[1];
  }
  return null;
}

function parseNodeArgs(argv) {
  const opts = { app: null, profileDir: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--app') {
      opts.app = argv[i + 1] ?? null;
      i += 1;
    } else if (arg.startsWith('--app=')) {
      opts.app = arg.slice('--app='.length);
    } else if (arg === '--profile-dir') {
      opts.profileDir = argv[i + 1] ?? null;
      i += 1;
    } else if (arg.startsWith('--profile-dir=')) {
      opts.profileDir = arg.slice('--profile-dir='.length);
    } else if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else {
      throw new Error(`Opción no reconocida: ${arg}`);
    }
  }
  return opts;
}

function nodeUsage() {
  return [
    'Uso: diagnostico-gpu-linux.mjs [--app RUTA] [--profile-dir DIR]',
    '',
    'Normalmente se invoca a través de diagnostico-gpu-linux.sh.',
  ].join('\n');
}

// --- Detección de entorno ---------------------------------------------------

function detectCompositor(env) {
  const desktop = String(env.XDG_CURRENT_DESKTOP ?? '').toLowerCase();
  const candidates = [];
  const add = (cmd, args = [], label = cmd) => candidates.push({ cmd, args, label });

  if (desktop.includes('gnome') || desktop.includes('unity')) add('gnome-shell', ['--version'], 'GNOME Shell');
  if (desktop.includes('kde') || desktop.includes('plasma')) {
    add('plasmashell', ['--version'], 'Plasma');
    add('kwin_wayland', ['--version'], 'KWin');
  }
  if (desktop.includes('hyprland')) add('hyprctl', ['version'], 'Hyprland');
  if (desktop.includes('sway')) add('sway', ['--version'], 'Sway');
  if (desktop.includes('cosmic')) add('cosmic-comp', ['--version'], 'COSMIC');
  if (desktop.includes('xfce')) add('xfwm4', ['--version'], 'Xfwm4');
  add('gnome-shell', ['--version'], 'GNOME Shell');
  add('plasmashell', ['--version'], 'Plasma');
  add('sway', ['--version'], 'Sway');
  add('hyprctl', ['version'], 'Hyprland');
  add('cosmic-comp', ['--version'], 'COSMIC');
  add('weston', ['--version'], 'Weston');
  add('mutter', ['--version'], 'Mutter');
  add('labwc', ['--version'], 'labwc');

  const seen = new Set();
  for (const candidate of candidates) {
    const id = `${candidate.cmd} ${candidate.args.join(' ')}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const out = runCommand(candidate.cmd, candidate.args, 2500);
    if (!out) continue;
    const first = out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && !/^usage:/i.test(line));
    if (!first) continue;
    return redact(`${candidate.label === candidate.cmd ? '' : `${candidate.label}: `}${first}`).slice(0, 140);
  }
  return null;
}

function detectDrmCards() {
  const cards = [];
  let entries = [];
  try {
    entries = fs.readdirSync('/sys/class/drm');
  } catch {
    return cards;
  }
  const names = entries
    .filter((name) => /^card\d+$/.test(name))
    .sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)));

  for (const name of names) {
    const dir = `/sys/class/drm/${name}`;
    let driver = null;
    try {
      driver = path.basename(fs.readlinkSync(path.join(dir, 'device/driver')));
    } catch {
      driver = null;
    }
    const uevent = readText(path.join(dir, 'device/uevent'));
    if (!driver && uevent) {
      const match = uevent.match(/^DRIVER=(.+)$/m);
      if (match) driver = match[1].trim();
    }
    let pci = null;
    if (uevent) {
      const match = uevent.match(/^PCI_SLOT_NAME=(.+)$/m);
      if (match) pci = match[1].trim();
    }
    if (!pci) {
      try {
        pci = path.basename(fs.realpathSync(path.join(dir, 'device')));
      } catch {
        pci = null;
      }
    }
    const busyPath = path.join(dir, 'device/gpu_busy_percent');
    let hasBusy = false;
    try {
      fs.accessSync(busyPath, fs.constants.R_OK);
      hasBusy = true;
    } catch {
      hasBusy = false;
    }
    cards.push({
      name,
      driver,
      vendor: readTrim(path.join(dir, 'device/vendor')),
      device: readTrim(path.join(dir, 'device/device')),
      pci,
      busyPath: hasBusy ? busyPath : null,
    });
  }
  return cards;
}

function detectLspciGpus() {
  const out = runCommand('lspci', ['-nnk'], 3000);
  if (!out) return null;
  const blocks = [];
  let current = null;
  for (const rawLine of out.split(/\r?\n/)) {
    if (!rawLine.trim()) continue;
    if (/^\S/.test(rawLine)) {
      if (/VGA compatible controller|3D controller|Display controller/i.test(rawLine)) {
        current = [rawLine.trim()];
        blocks.push(current);
      } else {
        current = null;
      }
    } else if (current && /Kernel driver in use:|Kernel modules:/.test(rawLine)) {
      current.push(rawLine.trim());
    }
  }
  if (blocks.length === 0) return null;
  return redact(blocks.map((block) => block.join(' · ')).join(' | ')).slice(0, 400);
}

function normalizePackageVersion(value) {
  if (!value) return null;
  let version = String(value).trim().replace(/^v/i, '');
  version = version.replace(/^\d+:/, '');
  version = version.replace(/-\d+$/, '');
  return version || null;
}

function readAsarVersion(asarPath) {
  let fd = null;
  try {
    fd = fs.openSync(asarPath, 'r');
    const head = Buffer.alloc(16);
    if (fs.readSync(fd, head, 0, 16, 0) < 16) return null;
    const headerPickleSize = head.readUInt32LE(4);
    const headerStringSize = head.readUInt32LE(12);
    if (!headerPickleSize || !headerStringSize || headerStringSize > 64 * 1024 * 1024) return null;
    const headerBuf = Buffer.alloc(headerStringSize);
    if (fs.readSync(fd, headerBuf, 0, headerStringSize, 16) < headerStringSize) return null;
    const header = JSON.parse(headerBuf.toString('utf8'));
    const entry = header?.files?.['package.json'];
    if (!entry || typeof entry.size !== 'number') return null;
    const offset = 8 + headerPickleSize + Number(entry.offset);
    if (!Number.isFinite(offset)) return null;
    const pkgBuf = Buffer.alloc(entry.size);
    if (fs.readSync(fd, pkgBuf, 0, entry.size, offset) < entry.size) return null;
    const pkg = JSON.parse(pkgBuf.toString('utf8'));
    return typeof pkg.version === 'string' ? pkg.version : null;
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // sin efecto
      }
    }
  }
}

function detectAppInfo(appPath) {
  let real = appPath;
  try {
    real = fs.realpathSync(appPath);
  } catch {
    real = appPath;
  }
  const base = path.basename(real);
  const isAppImage = /\.AppImage$/i.test(base) || /\.AppImage$/i.test(appPath);
  let kind = 'instalada';
  let version = null;

  if (isAppImage) {
    kind = 'AppImage';
    const dataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share');
    const versionFile = path.join(dataHome, 'youtube-music', 'appimage-version');
    const raw = readTrim(versionFile);
    if (raw) version = normalizePackageVersion(raw.split(/\r?\n/)[0]);
  } else {
    const dpkgVersion = runCommand('dpkg-query', ['-W', '-f=${Version}', APP_PACKAGE], 3000);
    if (dpkgVersion && !/no packages found/i.test(dpkgVersion)) {
      kind = 'deb';
      version = normalizePackageVersion(dpkgVersion);
    } else {
      const rpmVersion = runCommand('rpm', ['-q', '--qf', '%{VERSION}', APP_PACKAGE], 3000);
      if (rpmVersion && !/not installed/i.test(rpmVersion)) {
        kind = 'rpm';
        version = normalizePackageVersion(rpmVersion);
      }
    }
  }

  if (!version) version = readAsarVersion(path.join(path.dirname(real), 'resources', 'app.asar'));
  if (!version && !isAppImage) {
    const dataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share');
    const raw = readTrim(path.join(dataHome, 'youtube-music', 'appimage-version'));
    if (raw) version = normalizePackageVersion(raw.split(/\r?\n/)[0]);
  }
  if (!version) {
    const scriptDir = path.dirname(fileURLToPath(import.meta.url));
    const pkgText = readText(path.join(scriptDir, '..', 'package.json'));
    if (pkgText) {
      try {
        const pkg = JSON.parse(pkgText);
        if (typeof pkg.version === 'string') version = pkg.version;
      } catch {
        // sin efecto
      }
    }
  }

  return { kind, version: version || null, base };
}

function detectNvidia() {
  const out = runCommand('nvidia-smi', ['-L'], 3000);
  if (!out) return { available: false, count: 0 };
  const gpus = out
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^GPU\s+\d+:/i.test(line));
  if (gpus.length === 0) return { available: false, count: 0 };
  return { available: true, count: gpus.length };
}

function readUnixSocketPaths() {
  const map = new Map();
  const text = readText('/proc/net/unix');
  if (!text) return map;
  for (const line of text.split(/\r?\n/).slice(1)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 8) continue;
    const inode = parts[6];
    const socketPath = parts.slice(7).join(' ');
    if (inode && socketPath) map.set(inode, socketPath);
  }
  return map;
}

/** Decide si la app corre en Wayland nativo, XWayland o X11. */
function detectWindowingBackend(appPids, env) {
  const unixPaths = readUnixSocketPaths();
  let waylandSocket = null;
  let x11Socket = null;
  let mapsWayland = false;
  let mapsX11 = false;

  for (const pid of appPids) {
    let fds = [];
    try {
      fds = fs.readdirSync(`/proc/${pid}/fd`);
    } catch {
      fds = [];
    }
    for (const fd of fds) {
      let target;
      try {
        target = fs.readlinkSync(`/proc/${pid}/fd/${fd}`);
      } catch {
        continue;
      }
      const match = target.match(/^socket:\[(\d+)\]$/);
      if (!match) continue;
      const socketPath = unixPaths.get(match[1]) ?? '';
      if (/wayland/i.test(socketPath)) waylandSocket = socketPath;
      if (/X11/i.test(socketPath)) x11Socket = socketPath;
    }
    const maps = readText(`/proc/${pid}/maps`, 4 * 1024 * 1024);
    if (maps) {
      if (maps.includes('libwayland-client')) mapsWayland = true;
      if (maps.includes('libX11') || maps.includes('libxcb')) mapsX11 = true;
    }
  }

  const session = String(env.XDG_SESSION_TYPE ?? '').toLowerCase();
  const hasWaylandEnv = Boolean(env.WAYLAND_DISPLAY);

  if (waylandSocket) {
    const socketName = path.basename(waylandSocket) || 'wayland';
    return { label: 'Wayland nativo', detail: `socket ${socketName}` };
  }
  if (x11Socket) {
    return {
      label: session === 'wayland' || hasWaylandEnv ? 'XWayland' : 'X11',
      detail: 'socket X11',
    };
  }
  if (mapsWayland && hasWaylandEnv && session !== 'x11') {
    return { label: 'Wayland nativo (probable)', detail: 'libwayland-client cargada' };
  }
  if (mapsX11) {
    return {
      label: session === 'wayland' || hasWaylandEnv ? 'XWayland (probable)' : 'X11 (probable)',
      detail: 'libX11/libxcb cargada',
    };
  }
  return { label: 'n/d', detail: 'sin socket ni librerías de ventana detectables' };
}

// --- Procesos, DRM, CPU y GPU -----------------------------------------------

function listAllPids() {
  try {
    return fs
      .readdirSync('/proc')
      .filter((name) => /^\d+$/.test(name))
      .map((name) => Number(name));
  } catch {
    return [];
  }
}

function readProcStat(pid) {
  const text = readText(`/proc/${pid}/stat`, 16 * 1024);
  return text ? parseProcStat(text) : null;
}

function readCmdline(pid) {
  try {
    return fs
      .readFileSync(`/proc/${pid}/cmdline`)
      .toString('utf8')
      .split('\0')
      .filter(Boolean)
      .join(' ');
  } catch {
    return '';
  }
}

function collectAppPids(rootPid) {
  const all = listAllPids();
  const children = new Map();
  for (const pid of all) {
    const stat = readProcStat(pid);
    if (!stat || stat.ppid === null) continue;
    if (!children.has(stat.ppid)) children.set(stat.ppid, []);
    children.get(stat.ppid).push(pid);
  }
  const result = new Set();
  const queue = [rootPid];
  while (queue.length > 0) {
    const pid = queue.shift();
    if (result.has(pid)) continue;
    result.add(pid);
    for (const child of children.get(pid) ?? []) queue.push(child);
  }
  return [...result];
}

function classifyPids(pids) {
  const gpu = [];
  const renderer = [];
  for (const pid of pids) {
    const cmd = readCmdline(pid);
    if (/(?:^|\s)--type=gpu-process(?:\s|$)/.test(cmd)) gpu.push(pid);
    else if (/(?:^|\s)--type=renderer(?:\s|$)/.test(cmd)) renderer.push(pid);
  }
  return { gpu, renderer };
}

function collectDrmSnapshot(pids) {
  const items = [];
  for (const pid of pids) {
    let fds = [];
    try {
      fds = fs.readdirSync(`/proc/${pid}/fdinfo`);
    } catch {
      continue;
    }
    for (const fd of fds) {
      const text = readText(`/proc/${pid}/fdinfo/${fd}`, 256 * 1024);
      if (!text || !text.includes('drm-')) continue;
      items.push({ text, fallbackKey: `${pid}:${fd}` });
    }
  }
  return snapshotFromFdinfo(items);
}

function snapshotCpu(pids) {
  const ticks = new Map();
  for (const pid of pids) {
    const stat = readProcStat(pid);
    if (stat) ticks.set(pid, stat.utimeTicks + stat.stimeTicks);
  }
  return ticks;
}

function cpuPercent(startTicks, endTicks, pids, clkTck, windowSec) {
  if (!(windowSec > 0) || pids.length === 0) return null;
  let delta = 0;
  let matched = 0;
  for (const pid of pids) {
    if (!startTicks.has(pid) || !endTicks.has(pid)) continue;
    matched += 1;
    const deltaPid = endTicks.get(pid) - startTicks.get(pid);
    if (deltaPid > 0) delta += deltaPid;
  }
  if (matched === 0) return null;
  return (delta / clkTck / windowSec) * 100;
}

function getClockTicks() {
  const out = runCommand('getconf', ['CLK_TCK'], 2000);
  const value = out ? Number.parseInt(out, 10) : NaN;
  return Number.isFinite(value) && value > 0 ? value : 100;
}

function readGpuBusy(cards) {
  const values = [];
  for (const card of cards) {
    if (!card.busyPath) continue;
    const raw = readTrim(card.busyPath);
    if (raw === null) continue;
    const value = Number.parseInt(raw, 10);
    if (Number.isFinite(value)) values.push({ card: card.name, value });
  }
  return values;
}

function summarizeBusySamples(samplesByCard) {
  if (!samplesByCard || samplesByCard.size === 0) return null;
  const summary = [];
  for (const [card, values] of samplesByCard.entries()) {
    if (!values.length) continue;
    const sum = values.reduce((acc, value) => acc + value, 0);
    summary.push({
      card,
      avg: sum / values.length,
      min: Math.min(...values),
      max: Math.max(...values),
      samples: values.length,
    });
  }
  return summary.length > 0 ? summary : null;
}

async function measureGpuWindow({ rootPid, cards, clkTck, nvidiaInfo }) {
  const startPids = collectAppPids(rootPid);
  const classified = classifyPids(startPids);
  const drmStart = collectDrmSnapshot(startPids);
  const cpuStart = snapshotCpu(startPids);
  const busySamples = new Map();
  const sampleBusy = () => {
    for (const { card, value } of readGpuBusy(cards)) {
      if (!busySamples.has(card)) busySamples.set(card, []);
      busySamples.get(card).push(value);
    }
  };

  const startedAt = performance.now();
  sampleBusy();
  let nvidiaRows = null;
  let nvidiaTaken = false;
  let elapsed = 0;

  while (elapsed < MEASURE_MS) {
    const step = Math.min(500, MEASURE_MS - elapsed);
    await sleep(step);
    elapsed += step;
    sampleBusy();
    if (!nvidiaTaken && nvidiaInfo.available && elapsed >= MEASURE_MS / 2) {
      nvidiaTaken = true;
      const out = runCommand('nvidia-smi', ['pmon', '-c', '1'], 4000);
      if (out) nvidiaRows = parseNvidiaPmon(out);
    }
  }

  const windowSec = (performance.now() - startedAt) / 1000;
  const endPids = collectAppPids(rootPid);
  const drmEnd = collectDrmSnapshot(endPids);
  const cpuEnd = snapshotCpu(endPids);
  const drm = diffDrmSnapshots(drmStart, drmEnd);
  const cpuGpuPct = cpuPercent(cpuStart, cpuEnd, classified.gpu, clkTck, windowSec);
  const cpuRendererPct = cpuPercent(cpuStart, cpuEnd, classified.renderer, clkTck, windowSec);

  let nvidia = { available: nvidiaInfo.available, rows: null, summary: null };
  if (nvidiaInfo.available && Array.isArray(nvidiaRows)) {
    nvidia = {
      available: true,
      rows: nvidiaRows.length,
      summary: summarizeNvidiaPmon(nvidiaRows, new Set(endPids)),
    };
  }

  return {
    windowSec,
    drm,
    busy: summarizeBusySamples(busySamples),
    nvidia,
    cpuGpuPct,
    cpuRendererPct,
    gpuPidCount: classified.gpu.length,
    rendererPidCount: classified.renderer.length,
  };
}

// --- CDP --------------------------------------------------------------------

function decodeWsData(data) {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('utf8');
  return String(data);
}

class CdpConnection {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;
    ws.addEventListener('message', (event) => this.handleMessage(event));
    ws.addEventListener('close', () => this.handleClose());
    ws.addEventListener('error', () => {});
  }

  static async connect(url, timeoutMs = 10000) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          ws.close();
        } catch {
          // sin efecto
        }
        reject(new Error('tiempo de espera abriendo WebSocket CDP'));
      }, timeoutMs);
      ws.addEventListener('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener('error', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error('error abriendo WebSocket CDP'));
      });
      ws.addEventListener('close', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error('WebSocket CDP cerrado antes de abrir'));
      });
    });
    return new CdpConnection(ws);
  }

  handleMessage(event) {
    let message;
    try {
      message = JSON.parse(decodeWsData(event.data));
    } catch {
      return;
    }
    if (message.id && this.pending.has(message.id)) {
      const entry = this.pending.get(message.id);
      this.pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.error) entry.reject(new Error(message.error.message || `CDP error ${message.error.code}`));
      else entry.resolve(message.result);
    }
  }

  handleClose() {
    this.closed = true;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('CDP desconectado'));
    }
    this.pending.clear();
  }

  send(method, params = {}, timeoutMs = 8000) {
    if (this.closed) return Promise.reject(new Error('CDP desconectado'));
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method}: tiempo de espera agotado`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // sin efecto
    }
  }
}

async function httpGetJson(url, timeoutMs = 2000) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = address && typeof address === 'object' ? address.port : null;
      server.close((err) => {
        if (err) reject(err);
        else if (port) resolve(port);
        else reject(new Error('No se pudo reservar un puerto libre en 127.0.0.1.'));
      });
    });
  });
}

async function waitForDebugging(port, child, logPath) {
  const base = `http://127.0.0.1:${port}`;
  const started = Date.now();
  const deadline = started + STARTUP_TIMEOUT_MS;
  let lastError = null;

  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`La app terminó antes de abrir el puerto de depuración (código ${child.exitCode ?? child.signalCode}).${formatLogTail(logPath)}`);
    }
    try {
      const version = await httpGetJson(`${base}/json/version`, 1500);
      const list = await httpGetJson(`${base}/json/list`, 1500);
      const pages = Array.isArray(list) ? list.filter((target) => target.type === 'page') : [];
      const httpPages = pages.filter((target) => /^https?:/i.test(target.url ?? ''));
      const preferred = httpPages.find((target) => String(target.url).includes('music.youtube.com'));
      const fallback = Date.now() - started > 15000 ? httpPages[0] : null;
      const target = preferred || fallback;
      if (version && target && target.webSocketDebuggerUrl) {
        return { version, target };
      }
    } catch (err) {
      lastError = err;
    }
    await sleep(400);
  }
  throw new Error(
    `No se pudo conectar al puerto de depuración de la app en ${STARTUP_TIMEOUT_MS / 1000} s${lastError ? ` (${redact(lastError.message)})` : ''}.${formatLogTail(logPath)}`,
  );
}

function formatLogTail(logPath) {
  const text = readText(logPath, 256 * 1024);
  if (!text) return '';
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-6)
    .map((line) => redact(line).slice(0, 220));
  return lines.length ? `\nÚltimas líneas de la app:\n  ${lines.join('\n  ')}` : '';
}

async function evalPageState(cdp) {
  const expression = `(() => {
    const root = document.documentElement;
    let video = null;
    try {
      const videos = Array.from(document.querySelectorAll('video'));
      video = videos.find((v) => !v.paused) || videos.find((v) => v.currentTime > 0) || videos[0] || null;
    } catch {}
    return {
      visibility: typeof document.visibilityState === 'string' ? document.visibilityState : null,
      hasFocus: typeof document.hasFocus === 'function' ? Boolean(document.hasFocus()) : null,
      hostHidden: root ? root.hasAttribute('data-host-hidden') : null,
      detached: root ? root.getAttribute('data-video-surface-detached') : null,
      videoPresent: Boolean(video),
      videoPaused: video ? Boolean(video.paused) : null,
    };
  })()`;
  try {
    const response = await withTimeout(
      cdp.send('Runtime.evaluate', { expression, returnByValue: true, timeout: 2000 }, 4000),
      5000,
      'estado de página',
    );
    return response?.result?.value ?? null;
  } catch {
    return null;
  }
}

async function navigateToWatch(cdp) {
  let initialHref = '';
  try {
    const initial = await cdp.send(
      'Runtime.evaluate',
      { expression: 'String(location.href)', returnByValue: true },
      4000,
    );
    initialHref = String(initial?.result?.value ?? '');
  } catch {
    initialHref = '';
  }

  await cdp.send('Page.enable', {}, 5000).catch(() => {});
  const nav = await cdp.send('Page.navigate', { url: WATCH_URL }, 15000);
  if (nav && nav.errorText) throw new Error(`La página rechazó la navegación: ${nav.errorText}`);

  const deadline = Date.now() + 30000;
  let href = initialHref;
  let readyState = '';
  while (Date.now() < deadline) {
    try {
      const res = await cdp.send(
        'Runtime.evaluate',
        { expression: '({ href: String(location.href), readyState: String(document.readyState) })', returnByValue: true },
        4000,
      );
      const value = res?.result?.value;
      if (value) {
        href = String(value.href ?? '');
        readyState = String(value.readyState ?? '');
      }
    } catch {
      // seguimos intentando
    }
    if (readyState === 'complete' && href && href !== initialHref) break;
    await sleep(400);
  }
  // Deja que YouTube Music pinte la interfaz y el reproductor.
  await sleep(4000);

  let host = '';
  let hasWatch = false;
  try {
    const parsed = new URL(href);
    host = parsed.hostname;
    hasWatch = parsed.hostname === 'music.youtube.com' && parsed.pathname === '/watch';
  } catch {
    // sin efecto
  }
  return { href, host, hasWatch };
}

async function tryStartPlayback(cdp) {
  const playExpression = `(() => {
    const videos = Array.from(document.querySelectorAll('video'));
    const video = videos.find((v) => !v.paused) || videos[0] || null;
    if (!video) return { hasVideo: false, paused: null };
    if (!video.paused) return { hasVideo: true, paused: false };
    try {
      const promise = video.play();
      if (promise && typeof promise.catch === 'function') promise.catch(() => {});
    } catch {}
    return { hasVideo: true, paused: video.paused };
  })()`;
  try {
    await cdp.send(
      'Runtime.evaluate',
      { expression: playExpression, returnByValue: true, userGesture: true },
      5000,
    );
  } catch {
    // sin efecto
  }
  await sleep(1500);

  let paused = null;
  try {
    const res = await cdp.send(
      'Runtime.evaluate',
      {
        expression: `(() => { const videos = Array.from(document.querySelectorAll('video')); const v = videos.find((x) => !x.paused) || videos[0]; return v ? Boolean(v.paused) : null; })()`,
        returnByValue: true,
      },
      4000,
    );
    paused = res?.result?.value ?? null;
  } catch {
    paused = null;
  }

  if (paused === true) {
    try {
      await cdp.send(
        'Input.dispatchKeyEvent',
        {
          type: 'keyDown',
          key: ' ',
          code: 'Space',
          text: ' ',
          windowsVirtualKeyCode: 32,
          nativeVirtualKeyCode: 32,
        },
        4000,
      );
      await cdp.send(
        'Input.dispatchKeyEvent',
        { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 },
        4000,
      );
    } catch {
      // sin efecto
    }
    await sleep(1500);
  }
}

function measureRaf(cdp, durationMs, extraTimeoutMs) {
  const expression = `(() => {
    const durationMs = ${Number(durationMs)};
    return new Promise((resolve) => {
      const start = performance.now();
      let frames = 0;
      let done = false;
      let rafId = 0;
      let timer = 0;
      const finish = (reason) => {
        if (done) return;
        done = true;
        if (rafId) cancelAnimationFrame(rafId);
        if (timer) clearTimeout(timer);
        resolve({ frames, elapsedMs: performance.now() - start, reason });
      };
      const tick = () => {
        frames += 1;
        if (performance.now() - start >= durationMs) finish('raf');
        else rafId = requestAnimationFrame(tick);
      };
      timer = setTimeout(() => finish('timeout'), durationMs + 250);
      rafId = requestAnimationFrame(tick);
    });
  })()`;

  const nodeTimeout = durationMs + extraTimeoutMs + 3000;
  return (async () => {
    try {
      const response = await withTimeout(
        cdp.send(
          'Runtime.evaluate',
          { expression, awaitPromise: true, returnByValue: true, timeout: durationMs + extraTimeoutMs + 1500 },
          durationMs + extraTimeoutMs + 2000,
        ),
        nodeTimeout,
        'rAF',
      );
      const value = response?.result?.value;
      if (!value || typeof value.frames !== 'number' || !Number.isFinite(value.elapsedMs)) {
        return { fps: null, frames: null, elapsedSec: null, note: 'sin resultado de la página' };
      }
      const elapsedSec = Math.max(value.elapsedMs / 1000, 0.001);
      return {
        fps: value.frames / elapsedSec,
        frames: value.frames,
        elapsedSec,
        reason: value.reason ?? null,
      };
    } catch (err) {
      return { fps: null, frames: null, elapsedSec: null, note: redact(err?.message || 'tiempo de espera agotado') };
    }
  })();
}

// --- Prompts por terminal ---------------------------------------------------

async function createPrompter() {
  let input = process.stdin;
  let closeInput = () => {};

  if (!process.stdin.isTTY) {
    try {
      const ttyStream = fs.createReadStream('/dev/tty', { autoClose: true });
      await new Promise((resolve, reject) => {
        ttyStream.once('open', resolve);
        ttyStream.once('error', reject);
      });
      input = ttyStream;
      closeInput = () => ttyStream.destroy();
    } catch {
      throw new Error('Este diagnóstico necesita una terminal interactiva (TTY) para pedirte la acción de cada fase.');
    }
  }

  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  const queue = [];
  const waiters = [];
  let closed = false;

  rl.on('line', (line) => {
    if (waiters.length > 0) waiters.shift()(line);
    else queue.push(line);
  });
  rl.on('close', () => {
    closed = true;
    while (waiters.length > 0) waiters.shift()(null);
  });

  return {
    async waitLine() {
      if (queue.length > 0) return queue.shift();
      if (closed) return null;
      return new Promise((resolve) => waiters.push(resolve));
    },
    clearPending() {
      queue.length = 0;
    },
    close() {
      rl.close();
      closeInput();
    },
  };
}

async function askEnter(prompter, text, promptText = 'Pulsa Enter cuando esté listo… ') {
  prompter.clearPending();
  process.stdout.write(`\n${text}\n${promptText}`);
  const line = await prompter.waitLine();
  if (line === null) throw new Error('Se cerró la entrada antes de completar las fases.');
  process.stdout.write('\n');
}

async function actionCountdown(seconds, actionText) {
  process.stdout.write(`  Cuenta atrás de ${seconds} s: ${actionText}\n`);
  for (let remaining = seconds; remaining > 0; remaining -= 1) {
    process.stdout.write(`\r  Tiempo para la acción: ${remaining} s   `);
    await sleep(1000);
  }
  process.stdout.write('\r  Fin de la cuenta atrás; empezando a medir…            \n');
}

function ringBell() {
  // \a (BEL): avisa de que la medición de la fase ha terminado.
  process.stdout.write('\x07');
}

// --- Lanzamiento y apagado de la app ----------------------------------------

let activeChild = null;

function stopAppSync(child) {
  if (!child || !child.pid) return;
  const pid = child.pid;
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    // sin proceso en el grupo
  }
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    // ya terminó
  }
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1200);
  } catch {
    // sin efecto
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // ya terminó
  }
}

async function stopApp(child) {
  if (!child || !child.pid) return;
  const pid = child.pid;
  const groupExists = () => {
    try {
      process.kill(-pid, 0);
      return true;
    } catch (err) {
      return err.code !== 'ESRCH';
    }
  };
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    // sin proceso en el grupo
  }
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    // ya terminó
  }
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline && groupExists()) await sleep(150);
  if (groupExists()) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // ya terminó
    }
    await sleep(200);
  }
}

async function launchApp({ appPath, profileDir }) {
  const port = await getFreePort();
  const logPath = path.join(profileDir, 'app.log');
  const logFd = fs.openSync(logPath, 'w');
  const childEnv = { ...process.env };
  delete childEnv.ELECTRON_RUN_AS_NODE;

  const args = [
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${port}`,
    '--remote-debugging-address=127.0.0.1',
  ];

  let child;
  try {
    child = spawn(appPath, args, {
      env: childEnv,
      detached: true,
      stdio: ['ignore', logFd, logFd],
    });
    await new Promise((resolve, reject) => {
      const onSpawn = () => {
        child.removeListener('error', onError);
        resolve();
      };
      const onError = (err) => {
        child.removeListener('spawn', onSpawn);
        reject(err);
      };
      child.once('spawn', onSpawn);
      child.once('error', onError);
    });
  } finally {
    try {
      fs.closeSync(logFd);
    } catch {
      // sin efecto
    }
  }
  child.on('error', () => {});
  activeChild = child;
  return { child, port, logPath };
}

// --- Presentación por fase --------------------------------------------------

function fmtPct(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(1) : 'n/d';
}

function describeResult(result) {
  const state = result.pageState;
  const vis = state && typeof state.visibility === 'string' ? state.visibility : 'n/d';
  const focus = state && typeof state.hasFocus === 'boolean' ? (state.hasFocus ? 'sí' : 'no') : 'n/d';
  const hostHidden =
    state && typeof state.hostHidden === 'boolean' ? (state.hostHidden ? 'sí' : 'no') : 'n/d';
  let detached = 'n/d';
  if (state) {
    if (state.detached === 'true' || state.detached === '') detached = 'sí';
    else if (state.detached === null || state.detached === undefined || state.detached === 'false') detached = 'no';
    else detached = String(state.detached);
  }
  let videoPaused = 'n/d';
  if (state && state.videoPresent) videoPaused = state.videoPaused ? 'sí' : 'no';

  const enginesNs = result.gpu.drm.enginesNs;
  const engineEntries = Object.entries(enginesNs).sort((a, b) => b[1] - a[1]);
  const hasEngines = engineEntries.length > 0;
  const tableGpu = hasEngines ? formatEngines(enginesNs, result.gpu.windowSec, 3, 0) : 'n/d';

  const busy = result.gpu.busy;
  const tableBusy = busy
    ? busy.map((item) => `${item.card}=${item.avg.toFixed(1)}`).join(' ')
    : 'n/d';

  let nvidiaCell = 'n/d';
  let nvidiaZero = false;
  if (result.gpu.nvidia.available && result.gpu.nvidia.summary) {
    const summary = result.gpu.nvidia.summary;
    if (summary.matched === 0) {
      nvidiaCell = '0.0*';
      nvidiaZero = true;
    } else {
      nvidiaCell = summary.smPct.toFixed(1);
    }
  }

  const rafCell = result.raf.fps === null ? 'n/d' : result.raf.fps.toFixed(1);
  const rafDetail =
    result.raf.fps === null
      ? `n/d (${result.raf.note || 'sin respuesta'})`
      : `${result.raf.fps.toFixed(1)}/s (${result.raf.frames} fotogramas en ${result.raf.elapsedSec.toFixed(2)} s)`;

  const engineDetail = hasEngines
    ? engineEntries
        .map(([engine, ns]) => {
          const msPerSec = ns / 1e6 / result.gpu.windowSec;
          const busyPct = engineBusyPercent(ns, result.gpu.windowSec);
          return `${engine}=${msPerSec.toFixed(1)} ms/s (${fmtPct(busyPct)}%)`;
        })
        .join(' ')
    : 'n/d';
  const drmExtra =
    result.gpu.drm.matchedClients > 0
      ? ` [${result.gpu.drm.drivers.join(',') || 'driver n/d'}, ${result.gpu.drm.matchedClients} cliente(s)]`
      : ' [sin fdinfo DRM accesible de la app]';

  const busyDetail = busy
    ? busy
        .map(
          (item) =>
            `${item.card}=${item.avg.toFixed(1)}% (mín ${item.min}, máx ${item.max}, n=${item.samples})`,
        )
        .join(' ')
    : 'n/d';

  let nvidiaDetail = 'n/d (nvidia-smi no disponible)';
  if (result.gpu.nvidia.available) {
    const summary = result.gpu.nvidia.summary;
    if (!summary) {
      nvidiaDetail = 'n/d (nvidia-smi pmon sin salida válida)';
    } else if (summary.matched === 0) {
      nvidiaDetail = `0.0% sm, 0.0% mem (sin filas de la app; ${result.gpu.nvidia.rows} proceso(s) en pmon)`;
    } else {
      nvidiaDetail = `${summary.smPct.toFixed(1)}% sm, ${summary.memPct.toFixed(1)}% mem (${summary.matched} proceso(s) de la app)`;
    }
  }

  const row = {
    label: result.phase.label,
    raf: rafCell,
    vis,
    focus,
    hostHidden,
    detached,
    videoPaused,
    gpu: tableGpu,
    gpuBusy: tableBusy,
    nvidia: nvidiaCell,
    cpuGpu: fmtPct(result.gpu.cpuGpuPct),
    cpuRenderer: fmtPct(result.gpu.cpuRendererPct),
  };

  const detailLines = [
    `[Fase] ${result.phase.title}`,
    `  rAF/s: ${rafDetail} · vis=${vis} · foco=${focus} · data-host-hidden=${hostHidden} · data-video-surface-detached=${detached} · vídeo en pausa=${videoPaused}`,
    `  GPU app: ${engineDetail}${drmExtra} (ventana ${result.gpu.windowSec.toFixed(2)} s)`,
    `  gpu_busy_percent (global): ${busyDetail} · NVIDIA pmon: ${nvidiaDetail}`,
    `  CPU: GPU=${fmtPct(result.gpu.cpuGpuPct)}% (${result.gpu.gpuPidCount} proc) · renderer=${fmtPct(result.gpu.cpuRendererPct)}% (${result.gpu.rendererPidCount} proc)`,
  ];
  return { row, detailLines, nvidiaZero };
}

// --- main -------------------------------------------------------------------

function printHelp() {
  process.stdout.write(`${nodeUsage()}\n`);
}

async function main() {
  const argv = process.argv.slice(2);
  const opts = parseNodeArgs(argv);
  if (opts.help) {
    printHelp();
    return;
  }
  if (process.platform !== 'linux') {
    process.stderr.write(
      `Este diagnóstico solo funciona en Linux. Sistema detectado: ${process.platform}.\nEjecútalo en la máquina Linux donde tienes instalado YouTube Music.\n`,
    );
    process.exitCode = 1;
    return;
  }

  let appPath = opts.app;
  if (!appPath) {
    appPath = findAppPathInNode();
    if (!appPath) {
      throw new Error(
        'No se encontró YouTube Music instalado (.deb/.rpm de glassy-music-nankill ni AppImage en ~/Applications). Pasa la ruta con --app RUTA.',
      );
    }
  }
  if (!isExecutableFile(appPath)) throw new Error('La ruta de la app indicada con --app no es un ejecutable.');

  const ownProfile = !opts.profileDir;
  const profileDir = opts.profileDir || fs.mkdtempSync(path.join(os.tmpdir(), 'diagnostico-gpu-linux-'));
  if (!fs.existsSync(profileDir)) fs.mkdirSync(profileDir, { recursive: true });

  activeChild = null;
  process.once('SIGINT', () => {
    stopAppSync(activeChild);
    activeChild = null;
    process.exit(130);
  });
  process.once('SIGTERM', () => {
    stopAppSync(activeChild);
    activeChild = null;
    process.exit(143);
  });
  process.on('exit', () => {
    if (activeChild) stopAppSync(activeChild);
  });

  const env = { ...process.env };
  const cards = detectDrmCards();
  const nvidiaInfo = detectNvidia();
  const appInfo = detectAppInfo(appPath);
  const clkTck = getClockTicks();
  const compositor = detectCompositor(env);
  const lspci = detectLspciGpus();

  let child = null;
  let cdp = null;
  let prompter = null;
  let exitCode = 0;

  try {
    const launched = await launchApp({ appPath, profileDir });
    child = launched.child;
    const { port, logPath } = launched;
    const debugInfo = await waitForDebugging(port, child, logPath);
    const versionInfo = debugInfo.version ?? {};
    const chromeVersion = versionInfo.Browser || null;
    const ua = String(versionInfo['User-Agent'] ?? '');
    const electronMatch = ua.match(/Electron\/([\d.]+)/);
    const electronVersion = electronMatch ? electronMatch[1] : null;

    cdp = await CdpConnection.connect(debugInfo.target.webSocketDebuggerUrl, 10000);
    const navResult = await navigateToWatch(cdp);
    await tryStartPlayback(cdp);

    const appPidsForWindow = collectAppPids(child.pid);
    const backend = detectWindowingBackend(appPidsForWindow, env);
    const drivers = [...new Set(cards.map((card) => card.driver).filter(Boolean))];
    const driverLabel = drivers.length > 0 ? drivers.join(', ') : 'n/d';
    const cardLabel =
      cards.length > 0
        ? cards
            .map((card) => {
              const bits = [`driver=${card.driver ?? 'n/d'}`];
              if (card.vendor) bits.push(`vendor=${card.vendor}`);
              if (card.device) bits.push(`device=${card.device}`);
              if (card.pci) bits.push(`pci=${card.pci}`);
              return `${card.name}: ${bits.join(' ')}`;
            })
            .join(' | ')
        : 'n/d';

    const sessionValue = redact(env.XDG_SESSION_TYPE || 'n/d');
    const desktopValue = redact(env.XDG_CURRENT_DESKTOP || 'n/d');
    const waylandDisplay = redact(env.WAYLAND_DISPLAY || 'n/d');
    const xDisplay = redact(env.DISPLAY || 'n/d');
    const appVersion = appInfo.version ?? 'n/d';
    const chromiumLine = chromeVersion
      ? `${chromeVersion}${electronVersion ? ` · Electron/${electronVersion}` : ''}`
      : 'n/d';

    process.stdout.write('=== Entorno ===\n');
    process.stdout.write(
      `Sesión: XDG_SESSION_TYPE=${sessionValue} · XDG_CURRENT_DESKTOP=${desktopValue} · WAYLAND_DISPLAY=${waylandDisplay} · DISPLAY=${xDisplay}\n`,
    );
    process.stdout.write(`Compositor: ${compositor ?? 'n/d'}\n`);
    process.stdout.write(`GPU (sysfs): ${cardLabel}\n`);
    process.stdout.write(`GPU (lspci): ${lspci ?? 'n/d'}\n`);
    process.stdout.write(
      `NVIDIA: ${nvidiaInfo.available ? `${nvidiaInfo.count} GPU(s) con nvidia-smi (se usará pmon en cada fase)` : 'n/d'}\n`,
    );
    process.stdout.write(`App: ${appVersion} (${appInfo.kind}) · Chromium/Electron: ${chromiumLine}\n`);
    process.stdout.write(`Backend de ventana de la app: ${backend.label} (${backend.detail})\n`);
    process.stdout.write(`URL abierta por CDP: ${WATCH_URL}${navResult.hasWatch ? '' : ` (redirigida a ${navResult.host || 'otro destino'})`}\n`);
    process.stdout.write(
      `\nFases guiadas: en las fases 1, 5 y 6 primero pulsarás Enter y tendrás ${COUNTDOWN_S} s de cuenta atrás para hacer la acción; en las fases 2, 3 y 4 harás la acción y luego pulsarás Enter. Se miden ~10 s de GPU y ~10 s de rAF; un pitido avisará al terminar cada fase.\n`,
    );

    prompter = await createPrompter();
    const rows = [];
    let anyNvidiaZero = false;
    const envSummaryParts = [
      `Entorno: sesión=${sessionValue}`,
      `escritorio=${desktopValue}`,
      `app=${appVersion} (${appInfo.kind})`,
      `backend=${backend.label}`,
      `GPU=${driverLabel}${cards[0]?.pci ? ` (${cards[0].pci})` : ''}`,
      `compositor=${compositor ?? 'n/d'}`,
      `Chromium=${chromiumLine}`,
    ];
    const envSummaryLine = redact(envSummaryParts.join(' · '));

    for (let i = 0; i < PHASES.length; i += 1) {
      const phase = PHASES[i];
      if (phase.actionAfterEnter) {
        await askEnter(
          prompter,
          `[Fase ${i + 1}/${PHASES.length}] ${phase.title}\n  Primero pulsa Enter. Después, durante la cuenta atrás de ${COUNTDOWN_S} s, haz la acción: ${phase.action}`,
          `Pulsa Enter ahora para empezar la cuenta atrás de ${COUNTDOWN_S} s… `,
        );
        await actionCountdown(COUNTDOWN_S, phase.action);
      } else {
        await askEnter(
          prompter,
          `[Fase ${i + 1}/${PHASES.length}] ${phase.title}\n  ${phase.action}`,
        );
        process.stdout.write(`  Estabilizando ${(SETTLE_MS / 1000).toFixed(0)} s…\n`);
        await sleep(SETTLE_MS);
      }

      // Primero la GPU (sin tocar la página), después el rAF por CDP.
      const gpu = await measureGpuWindow({
        rootPid: child.pid,
        cards,
        clkTck,
        nvidiaInfo,
      });
      const raf = await measureRaf(cdp, MEASURE_MS, RAF_EXTRA_TIMEOUT_MS);
      const pageState = await evalPageState(cdp);
      const result = { phase, gpu, raf, pageState };
      const described = describeResult(result);
      if (described.nvidiaZero) anyNvidiaZero = true;
      rows.push(described.row);
      process.stdout.write(`${described.detailLines.join('\n')}\n`);
      ringBell();
    }

    const notes = [
      'Notas: GPU app = suma de drm-engine-* de los procesos de la app (ms de motor por segundo de ventana; 1000 = 100% de un motor, deduplicado por drm-client-id); gpu_busy% es el uso global del sistema (/sys/class/drm/*/device/gpu_busy_percent); NVIDIA sm% es la suma de nvidia-smi pmon de los PID de la app; CPU GPU%/rend% son del proceso GPU y de los renderer de la app.',
      'n/d = sin dato disponible. rAF/s solo se mide durante ~10 s por fase (no queda ningún bucle rAF permanente).',
    ];
    if (anyNvidiaZero) {
      notes.push('* nvidia-smi pmon respondió pero no listó procesos de la app (se muestra 0 por ausencia de filas).');
    }

    const block = formatTable(rows, envSummaryLine, notes);
    process.stdout.write(`\n=== Tabla para copiar y pegar ===\n${block}\n`);

    try {
      fs.writeFileSync(path.join(process.cwd(), OUTPUT_FILE), `${block}\n`, 'utf8');
      process.stdout.write(`\nGuardado en ./${OUTPUT_FILE} (sin datos personales).\n`);
    } catch (err) {
      process.stdout.write(`\nAviso: no se pudo guardar ./${OUTPUT_FILE} (${redact(err?.message || err)}).\n`);
    }
  } catch (err) {
    exitCode = 1;
    process.stdout.write(`\nError: ${redact(err?.message || err)}\n`);
  } finally {
    if (prompter) {
      try {
        prompter.close();
      } catch {
        // sin efecto
      }
    }
    if (cdp) cdp.close();
    if (child) {
      await stopApp(child);
      activeChild = null;
    }
    if (ownProfile) {
      try {
        fs.rmSync(profileDir, { recursive: true, force: true });
      } catch {
        // sin efecto
      }
    }
  }
  if (exitCode !== 0) process.exitCode = exitCode;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const modulePath = fileURLToPath(import.meta.url);
const isMain =
  invokedPath === path.resolve(modulePath) ||
  (() => {
    try {
      return fs.realpathSync(invokedPath) === fs.realpathSync(modulePath);
    } catch {
      return false;
    }
  })();

if (isMain) {
  main().catch((err) => {
    process.stderr.write(`Error: ${redact(err?.message || err)}\n`);
    process.exitCode = 1;
  });
}
