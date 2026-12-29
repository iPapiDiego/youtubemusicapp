#!/usr/bin/env bash
# Prueba de humo de los paquetes de Linux recién creados en ./pack (solo para CI:
# instala el deb y cambia un sysctl de AppArmor del runner).
# Uso: ci-smoke-linux.sh [dir-de-paquetes]. Logs en $SMOKE_LOG_DIR.
set -euo pipefail

if [ "${GITHUB_ACTIONS:-}" != true ]; then
  echo "Este script instala paquetes y toca sysctl: solo se ejecuta en GitHub Actions." >&2
  exit 1
fi

# Una sola sesión X y D-Bus para todo: la app y sus segundos lanzamientos.
if [ -z "${SMOKE_IN_SESSION:-}" ]; then
  export SMOKE_IN_SESSION=1
  exec dbus-run-session -- xvfb-run -a bash "$0" "$@"
fi

SCRIPTS=$(cd "$(dirname "$0")" && pwd)
PACK=$(cd "${1:-pack}" && pwd)
LOGS=${SMOKE_LOG_DIR:-$(mktemp -d)}
WORK=$(mktemp -d)
BIN_NAME=glassy-music-nankill
PORT=9333
RESTRICT=/proc/sys/kernel/apparmor_restrict_unprivileged_userns
mkdir -p "$LOGS"
export ELECTRON_ENABLE_LOGGING=1

cleanup() {
  pkill -KILL -f -- "--user-data-dir=$WORK/" 2>/dev/null || true
}
trap cleanup EXIT

fail() {
  echo "::error::$*" >&2
  local log
  for log in "$LOGS"/*.log; do
    [ -f "$log" ] || continue
    echo "----- $(basename "$log") (últimas 40 líneas) -----" >&2
    tail -n 40 "$log" >&2
  done
  exit 1
}

# Procesos principales (sin --type=) que usan ese perfil.
main_pids() {
  local pid
  for pid in $(pgrep -f -- "--user-data-dir=$1" || true); do
    [ "$(basename "$(readlink "/proc/$pid/exe" 2>/dev/null || true)")" = "$BIN_NAME" ] || continue
    tr '\0' '\n' <"/proc/$pid/cmdline" | grep -q '^--type=' && continue
    echo "$pid"
  done
}

cat >"$WORK/probe.mjs" <<'EOF'
// Sale con 0 si la ventana principal existe y su renderer responde. Vale la
// página de error de la app: un fallo de red no es un fallo del paquete.
const port = process.argv[2];
const wanted =
  /^https:\/\/((music|consent)\.youtube\.com|(accounts|consent|www)\.google\.com)\/|^file:.*\/error\.html$/;
const fail = (message) => {
  console.error(message);
  process.exit(1);
};
setTimeout(() => fail('el renderer no responde'), 8000);
const targets = await fetch(`http://127.0.0.1:${port}/json/list`)
  .then((response) => response.json())
  .catch((error) => fail(`sin puerto de depuración: ${error.message}`));
const page = targets.find((t) => t.type === 'page' && wanted.test(t.url));
if (!page) fail(`sin ventana principal: ${targets.map((t) => t.url).join(' ')}`);
const socket = new WebSocket(page.webSocketDebuggerUrl);
socket.onerror = () => fail('no se pudo conectar con la ventana');
socket.onopen = () =>
  socket.send(
    JSON.stringify({
      id: 1,
      method: 'Runtime.evaluate',
      params: { expression: '6 * 7', returnByValue: true },
    }),
  );
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (message.id !== 1) return;
  if (message.result?.result?.value !== 42) fail(`respuesta rara: ${data}`);
  console.log(`ventana principal: ${new URL(page.url).host || 'error.html'}`);
  process.exit(0);
};
EOF

check_log() {
  local bad='FATAL:|Received signal [0-9]+|Segmentation fault|Trace/breakpoint trap|render-process-gone|A JavaScript error occurred in the main process|Uncaught Exception|No usable sandbox|SUID sandbox helper'
  if grep -Eq "$bad" "$1"; then
    grep -En "$bad" "$1" | head -n 20 >&2
    fail "crash o fallo de sandbox en $(basename "$1")"
  fi
}

# start <nombre> <binario> <segundos vivo> [enlace]
start() {
  local name=$1 bin=$2 seconds=$3
  shift 3
  PROFILE="$WORK/$name"
  LOG="$LOGS/$name.log"
  "$bin" --user-data-dir="$PROFILE" --remote-debugging-port="$PORT" "$@" >"$LOG" 2>&1 &
  APP=$!

  local begin=$SECONDS found=0
  while [ $((SECONDS - begin)) -lt 30 ]; do
    kill -0 "$APP" 2>/dev/null || { check_log "$LOG"; fail "$name: la app se cerró al arrancar"; }
    if node "$WORK/probe.mjs" "$PORT" >"$WORK/probe.txt" 2>&1; then
      found=1
      break
    fi
    sleep 2
  done
  [ "$found" = 1 ] || { check_log "$LOG"; fail "$name: $(cat "$WORK/probe.txt")"; }

  while [ $((SECONDS - begin)) -lt "$seconds" ]; do sleep 1; done
  alive "$name"
  local pid
  for pid in $(main_pids "$PROFILE"); do
    if tr '\0' '\n' <"/proc/$pid/cmdline" | grep -qx -- '--no-sandbox'; then
      fail "$name: la app se ha arrancado con --no-sandbox"
    fi
  done
  echo "OK $name: viva ${seconds}s, $(cat "$WORK/probe.txt")"
}

alive() {
  kill -0 "$APP" 2>/dev/null && [ -n "$(main_pids "$PROFILE")" ] ||
    { check_log "$LOG"; fail "$1: la app ha muerto"; }
  node "$WORK/probe.mjs" "$PORT" >"$WORK/probe.txt" 2>&1 ||
    { check_log "$LOG"; fail "$1: $(cat "$WORK/probe.txt")"; }
  check_log "$LOG"
}

stop() {
  local i
  # shellcheck disable=SC2046
  kill $(main_pids "$PROFILE") 2>/dev/null || true
  for i in $(seq 1 20); do
    [ -z "$(main_pids "$PROFILE")" ] && break
    sleep 0.5
  done
  pkill -KILL -f -- "--user-data-dir=$PROFILE" 2>/dev/null || true
  wait "$APP" 2>/dev/null || true
}

# second <nombre> <binario> <enlace>: el segundo proceso sale y el primero sigue.
second() {
  local name=$1 bin=$2 link=$3 code=0
  timeout 25 "$bin" --user-data-dir="$PROFILE" "$link" >"$LOGS/$name.log" 2>&1 || code=$?
  [ "$code" = 0 ] || fail "$name: el segundo lanzamiento terminó con código $code (124 = no salió)"
  check_log "$LOGS/$name.log"
  sleep 3
  alive "$name"
  echo "OK $name: el segundo proceso salió y el primero sigue vivo"
}

# Una carpeta de música ya elegida: al arrancar, el worker la tiene que escanear.
seed_music() {
  local profile=$1 music=$WORK/musica
  mkdir -p "$profile" "$music"
  node "$WORK/wav.mjs" "$music/humo.wav"
  printf '{"version":1,"folders":[{"id":"humo000000000000000000","path":"%s"}]}' "$music" \
    >"$profile/local-music-folders.json"
}

cat >"$WORK/wav.mjs" <<'EOF'
import { writeFileSync } from 'node:fs';
const wav = Buffer.alloc(44 + 800);
wav.write('RIFF', 0);
wav.writeUInt32LE(wav.length - 8, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24);
wav.writeUInt32LE(16000, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(800, 40);
writeFileSync(process.argv[2], wav);
EOF

# check_ffmpeg <formato> <carpeta resources>: arranca, decodifica y es LGPL.
check_ffmpeg() {
  node "$SCRIPTS/../tooling/check-ffmpeg.mjs" "$2/ffmpeg/ffmpeg" linux x64 ||
    fail "$1: el FFmpeg del paquete no pasa la comprobación"
}

exercise() {
  local format=$1 bin=$2
  seed_music "$WORK/$format-limpio"
  start "$format-limpio" "$bin" 30
  grep -q '"humo"' "$PROFILE/local-music-index.json" 2>/dev/null ||
    fail "$format: el worker de escaneo de música local no arrancó"
  echo "OK $format: el escaneo de música local funciona"
  stop
  start "$format-enlace" "$bin" 15 'youtubemusic://pause'
  second "$format-segundo" "$bin" 'youtubemusic://pause'
  second "$format-mal-codificado" "$bin" 'youtubemusic://%E0%A4%A'
  stop
}

check_desktop() {
  grep -Eq '^MimeType=(.*;)?x-scheme-handler/youtubemusic(;|$)' "$1" ||
    fail "$2: la entrada .desktop no declara x-scheme-handler/youtubemusic"
  grep -qx 'StartupWMClass=glassymusic.nankill' "$1" ||
    fail "$2: StartupWMClass no es glassymusic.nankill"
  if grep -q -- '--no-sandbox' "$1"; then
    fail "$2: la entrada .desktop lanza con --no-sandbox"
  fi
}

# Como en un Ubuntu 24.04 de serie, aunque el runner lo traiga levantado.
if [ -f "$RESTRICT" ]; then
  echo "apparmor_restrict_unprivileged_userns del runner: $(cat "$RESTRICT")"
  sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=1
fi

echo '== deb =='
deb="$PACK/YouTube-Music-amd64.deb"
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y "$deb" >"$LOGS/apt.log" 2>&1 ||
  fail 'apt-get install del deb ha fallado'
desktop=$(dpkg -L "$BIN_NAME" | grep '^/usr/share/applications/.*\.desktop$')
check_desktop "$desktop" deb
installed=$(dpkg -L "$BIN_NAME" | grep "/$BIN_NAME$" | grep '^/opt/')
check_ffmpeg deb "$(dirname "$installed")/resources"
exercise deb "$installed"

echo '== AppImage =='
appimage="$PACK/YouTube-Music-x86_64.AppImage"
chmod +x "$appimage"
# Sin user namespaces el AppRun añade --no-sandbox por su cuenta: se levanta la
# restricción solo en el runner para probarla con sandbox.
if ! userns=$(unshare -Ur true 2>&1); then
  echo "::warning::En un Ubuntu 24.04+ de serie la AppImage arranca SIN sandbox (su AppRun añade --no-sandbox). Error: $userns"
  sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
fi
(cd "$WORK" && "$appimage" --appimage-extract 'resources/ffmpeg/*' >/dev/null)
check_ffmpeg appimage "$WORK/squashfs-root/resources"
exercise appimage "$appimage"

echo '== tar.gz =='
mkdir "$WORK/targz"
tar -xzf "$PACK/YouTube-Music-linux-x64.tar.gz" -C "$WORK/targz"
packed=$(find "$WORK/targz" -type d -path '*/resources/ffmpeg' -print -quit)
[ -n "$packed" ] || fail 'tar.gz: falta resources/ffmpeg'
check_ffmpeg tar.gz "$(dirname "$packed")"

echo '== rpm =='
rpm="$PACK/YouTube-Music-x86_64.rpm"
list=$(rpm -qlp "$rpm")
grep -qx "/opt/YouTube Music/$BIN_NAME" <<<"$list" || fail 'rpm: falta el binario'
entry=$(grep '^/usr/share/applications/.*\.desktop$' <<<"$list") || fail 'rpm: falta la entrada .desktop'
mkdir "$WORK/rpm"
rpm2cpio "$rpm" | (cd "$WORK/rpm" && cpio -idm --quiet)
[ -x "$WORK/rpm/opt/YouTube Music/$BIN_NAME" ] || fail 'rpm: el binario no es ejecutable'
check_desktop "$WORK/rpm$entry" rpm
check_ffmpeg rpm "$WORK/rpm/opt/YouTube Music/resources"
echo 'OK rpm: binario y .desktop con MimeType'
