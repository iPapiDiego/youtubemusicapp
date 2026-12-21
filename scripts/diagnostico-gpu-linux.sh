#!/usr/bin/env bash
# Diagnóstico de GPU en Linux para Glassy Music (YouTube Music).
# Lanza la app con un perfil temporal y mide GPU/rAF en seis fases guiadas.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MJS="${SCRIPT_DIR}/diagnostico-gpu-linux.mjs"
APP_OVERRIDE=""
PROFILE_DIR=""
CHILD_PID=""
RUNTIME_KIND=""
APP=""

log() {
  printf '%s\n' "$*"
}

die() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

usage() {
  cat <<'EOF'
Uso: diagnostico-gpu-linux.sh [--app RUTA]

Mide el uso de GPU y el ritmo de rAF de YouTube Music en Linux en seis fases
(visible, terminal enfocada, minimizada, minimizada desde el sistema, tapada
por pantalla completa y restaurada) y guarda la tabla en
./diagnostico-gpu-linux.txt. No necesita sudo ni instala nada.

Opciones:
  --app RUTA   Ejecutable de la app. Si no se indica, se busca la instalación
               .deb/.rpm del paquete glassy-music-nankill o la AppImage en
               ~/Applications.
  -h, --help   Muestra esta ayuda.
EOF
}

cleanup() {
  local status=$?
  trap - EXIT INT TERM
  if [[ -n "${CHILD_PID}" ]] && kill -0 "${CHILD_PID}" 2>/dev/null; then
    kill -TERM "${CHILD_PID}" 2>/dev/null || true
    wait "${CHILD_PID}" 2>/dev/null || true
  fi
  if [[ -n "${PROFILE_DIR}" && -d "${PROFILE_DIR}" ]]; then
    rm -rf -- "${PROFILE_DIR}"
  fi
  exit "${status}"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Resuelve una ruta o un nombre de comando a una ruta absoluta ejecutable.
resolve_app_path() {
  local value="$1"
  local dir base
  if [[ "${value}" == */* ]]; then
    [[ -e "${value}" ]] || return 1
    dir="$(cd "$(dirname "${value}")" && pwd)" || return 1
    base="$(basename "${value}")"
    printf '%s/%s' "${dir}" "${base}"
    return 0
  fi
  command -v "${value}" 2>/dev/null || return 1
}

# Busca el ejecutable instalado: .deb/.rpm de glassy-music-nankill o AppImage.
find_app() {
  local candidate
  local files
  local line

  # electron-builder instala el paquete en /opt/YouTube Music y deja un
  # enlace /usr/bin/glassy-music-nankill (ver electron-builder.yml).
  for candidate in "/usr/bin/glassy-music-nankill" "/opt/YouTube Music/glassy-music-nankill"; do
    if [[ -x "${candidate}" && ! -d "${candidate}" ]]; then
      printf '%s' "${candidate}"
      return 0
    fi
  done

  if command -v glassy-music-nankill >/dev/null 2>&1; then
    command -v glassy-music-nankill
    return 0
  fi

  if command -v dpkg-query >/dev/null 2>&1; then
    files="$(dpkg-query -L glassy-music-nankill 2>/dev/null || true)"
    while IFS= read -r line; do
      if [[ -n "${line}" && -x "${line}" && ! -d "${line}" ]]; then
        case "${line}" in
          */glassy-music-nankill)
            printf '%s' "${line}"
            return 0
            ;;
        esac
      fi
    done <<<"${files}"
  fi

  if command -v rpm >/dev/null 2>&1; then
    files="$(rpm -ql glassy-music-nankill 2>/dev/null || true)"
    while IFS= read -r line; do
      if [[ -n "${line}" && -x "${line}" && ! -d "${line}" ]]; then
        case "${line}" in
          */glassy-music-nankill)
            printf '%s' "${line}"
            return 0
            ;;
        esac
      fi
    done <<<"${files}"
  fi

  # AppImage: install-linux.sh la deja como ~/Applications/YouTube-Music.AppImage.
  for candidate in "${HOME}/Applications/YouTube-Music.AppImage" "${HOME}/Applications/YouTube-Music-x86_64.AppImage"; do
    if [[ -x "${candidate}" && ! -d "${candidate}" ]]; then
      printf '%s' "${candidate}"
      return 0
    fi
  done

  # Entrada .desktop generada por install-linux.sh (último recurso).
  local desktop="${HOME}/.local/share/applications/youtube-music.desktop"
  if [[ -f "${desktop}" ]]; then
    local exec_line
    exec_line="$(sed -n 's/^Exec=//p' "${desktop}" | head -n 1)"
    exec_line="${exec_line#\"}"
    exec_line="${exec_line%%\"*}"
    if [[ -n "${exec_line}" && -x "${exec_line}" && ! -d "${exec_line}" ]]; then
      printf '%s' "${exec_line}"
      return 0
    fi
  fi

  return 1
}

# Devuelve el PID de una instancia abierta de la app (sin tocar procesos ajenos).
# Mira /proc/<pid>/exe (ruta real igual a la app o basename glassy-music-nankill)
# y, para AppImage, la variable APPIMAGE de /proc/<pid>/environ. No compara texto
# de cmdline: el propio script, sus subshells, un editor o un tail llevan la ruta
# en argv y darían falsos positivos.
find_running_instance() {
  local app="$1"
  local app_real
  local base
  local proc_dir
  local pid
  local exe
  local exe_base
  local envs
  local line
  local image
  local image_real
  local self_pid="${BASHPID:-$$}"

  app_real="${app}"
  if command -v readlink >/dev/null 2>&1; then
    app_real="$(readlink -f "${app}" 2>/dev/null || printf '%s' "${app}")"
  fi
  base="$(basename "${app}")"

  for proc_dir in /proc/[0-9]*; do
    [[ -d "${proc_dir}" ]] || continue
    pid="${proc_dir#/proc/}"
    # Excluye el propio script, la subshell que ejecuta la función y su padre.
    [[ "${pid}" == "$$" || "${pid}" == "${self_pid}" || "${pid}" == "${PPID:-0}" ]] && continue
    exe="$(readlink "${proc_dir}/exe" 2>/dev/null || true)"
    exe="${exe%" (deleted)"}"
    if [[ -n "${exe}" ]]; then
      exe_base="$(basename "${exe}")"
      if [[ "${exe}" == "${app_real}" || "${exe}" == "${app}" || "${exe_base}" == "glassy-music-nankill" ]]; then
        printf '%s' "${pid}"
        return 0
      fi
    fi
    if [[ "${base}" == *.AppImage || "${app_real}" == *.AppImage ]]; then
      envs="$(tr '\0' '\n' <"${proc_dir}/environ" 2>/dev/null || true)"
      while IFS= read -r line; do
        case "${line}" in
          APPIMAGE=*)
            image="${line#APPIMAGE=}"
            [[ -n "${image}" ]] || continue
            image_real="${image}"
            if command -v readlink >/dev/null 2>&1; then
              image_real="$(readlink -f "${image}" 2>/dev/null || printf '%s' "${image}")"
            fi
            if [[ "${image}" == "${app}" || "${image}" == "${app_real}" || "${image_real}" == "${app_real}" ]]; then
              printf '%s' "${pid}"
              return 0
            fi
            ;;
        esac
      done <<<"${envs}"
    fi
  done
  return 1
}

has_browser_node_apis() {
  local binary="$1"
  local kind="$2"
  local out=""
  if [[ "${kind}" == "electron" ]]; then
    out="$(ELECTRON_RUN_AS_NODE=1 "${binary}" -e 'process.stdout.write((typeof WebSocket==="function"&&typeof fetch==="function"&&!!process.versions.node)?"ok":"no")' 2>/dev/null || true)"
  else
    out="$("${binary}" -e 'process.stdout.write((typeof WebSocket==="function"&&typeof fetch==="function")?"ok":"no")' 2>/dev/null || true)"
  fi
  [[ "${out}" == "ok" ]]
}

main() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --app)
        if [[ $# -lt 2 ]]; then
          die "Falta la ruta después de --app."
        fi
        APP_OVERRIDE="$2"
        shift 2
        ;;
      --app=*)
        APP_OVERRIDE="${1#--app=}"
        shift
        ;;
      -h | --help)
        usage
        exit 0
        ;;
      *)
        printf 'Opción no reconocida: %s\n\n' "$1" >&2
        usage >&2
        exit 2
        ;;
    esac
  done

  local os_name
  os_name="$(uname -s 2>/dev/null || printf 'desconocido')"
  if [[ "${os_name}" != "Linux" ]]; then
    printf 'Este diagnóstico solo funciona en Linux. Sistema detectado: %s.\n' "${os_name}" >&2
    printf 'Ejecútalo en la máquina Linux donde tienes instalado YouTube Music.\n' >&2
    exit 1
  fi

  [[ -f "${MJS}" ]] || die "No se encontró diagnostico-gpu-linux.mjs junto a este script."

  if [[ -n "${APP_OVERRIDE}" ]]; then
    APP="$(resolve_app_path "${APP_OVERRIDE}")" || die "No existe el ejecutable indicado con --app."
    [[ -x "${APP}" && ! -d "${APP}" ]] || die "La ruta indicada con --app no es un ejecutable."
  else
    APP="$(find_app)" || die "No se encontró YouTube Music instalado (.deb/.rpm de glassy-music-nankill ni AppImage en ~/Applications). Pasa la ruta con --app RUTA."
    [[ -x "${APP}" ]] || die "La app encontrada no es ejecutable."
  fi

  local running_pid
  if running_pid="$(find_running_instance "${APP}")"; then
    log "Hay una instancia de YouTube Music abierta (PID ${running_pid})."
    log "Ciérrala del todo y vuelve a ejecutar este diagnóstico; no se cierran procesos automáticamente."
    exit 1
  fi

  # Preferimos el binario de la app como Node (Electron 45 trae WebSocket y fetch).
  if has_browser_node_apis "${APP}" "electron"; then
    RUNTIME_KIND="electron"
  elif command -v node >/dev/null 2>&1 && has_browser_node_apis "$(command -v node)" "node"; then
    RUNTIME_KIND="node"
  else
    die "No se pudo usar el binario de la app como Node (ELECTRON_RUN_AS_NODE=1) ni hay un node del sistema con WebSocket y fetch globales (Node 22 o superior)."
  fi

  PROFILE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/diagnostico-gpu-linux.XXXXXX")"

  local runtime_label="node del sistema"
  if [[ "${RUNTIME_KIND}" == "electron" ]]; then
    runtime_label="Node de Electron"
  fi
  log "App: $(basename "${APP}") (${runtime_label})"
  log "Lanzando la app con perfil temporal y puerto de depuración local en 127.0.0.1…"
  log ""

  local status=0
  if [[ "${RUNTIME_KIND}" == "electron" ]]; then
    ELECTRON_RUN_AS_NODE=1 "${APP}" "${MJS}" --app "${APP}" --profile-dir "${PROFILE_DIR}" &
  else
    node "${MJS}" --app "${APP}" --profile-dir "${PROFILE_DIR}" &
  fi
  CHILD_PID=$!
  wait "${CHILD_PID}" || status=$?
  CHILD_PID=""
  exit "${status}"
}

main "$@"
