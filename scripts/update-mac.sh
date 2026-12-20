#!/usr/bin/env bash
set -euo pipefail

REPO="iPapiDiego/youtubemusicapp"
RELEASE_BASE="https://github.com/${REPO}/releases/latest/download"
API_LATEST="https://api.github.com/repos/${REPO}/releases/latest"
RAW_SCRIPT_URL="https://raw.githubusercontent.com/${REPO}/main/scripts/update-mac.sh"

APP_NAME="YouTube Music"
APPS_DIR="${YTM_APPS_DIR:-/Applications}"
APP_PATH="${APPS_DIR}/${APP_NAME}.app"
# Segundos que se espera a que la app se cierre tras pedírselo.
QUIT_WAIT="${YTM_QUIT_WAIT:-20}"

FORCE_REINSTALL=0
USE_SUDO=0
LATEST_VERSION=""
tmpdir=""
mountpoint=""
# Copia temporal junto al destino y app anterior apartada durante el cambio.
STAGED_APP=""
OLD_APP=""

log() {
  printf '%s\n' "$*"
}

die() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

usage() {
  cat <<'EOF'
Uso: update-mac.sh [--update] [--force]

Instala o actualiza YouTube Music en macOS (arm64 o x64) en /Applications.
Solo descarga si hay una versión más nueva que la instalada.

Opciones:
  --update     Actualiza a la última release (es lo mismo que ejecutarlo sin opciones).
  --force      Reinstala aunque ya tengas la última versión.
  -h, --help   Muestra esta ayuda.

Tras instalar queda el comando ~/.local/bin/youtube-music-update.
EOF
}

# Ejecuta un comando con sudo solo si /Applications no es escribible.
run_priv() {
  if [[ "${USE_SUDO}" -eq 1 ]]; then
    sudo "$@"
  else
    "$@"
  fi
}

# Limpieza al salir (también tras un fallo o Ctrl+C): desmonta el dmg, borra
# la copia a medias y, si el cambio se quedó a medias, devuelve la app anterior.
cleanup() {
  if [[ -n "${mountpoint}" ]]; then
    hdiutil detach "${mountpoint}" -quiet </dev/null >/dev/null 2>&1 ||
      hdiutil detach "${mountpoint}" -force -quiet </dev/null >/dev/null 2>&1 || true
  fi
  if [[ -n "${OLD_APP}" && -e "${OLD_APP}" && ! -e "${APP_PATH}" ]]; then
    run_priv mv "${OLD_APP}" "${APP_PATH}" || true
  fi
  if [[ -n "${STAGED_APP}" && -e "${STAGED_APP}" ]]; then
    run_priv rm -rf "${STAGED_APP}" || true
  fi
  if [[ -n "${OLD_APP}" && -e "${OLD_APP}" && -e "${APP_PATH}" ]]; then
    run_priv rm -rf "${OLD_APP}" || true
  fi
  if [[ -n "${tmpdir}" ]]; then
    rm -rf "${tmpdir}"
  fi
}

# --- Versiones -------------------------------------------------------------

# Quita la v inicial.
normalize_version() {
  printf '%s' "${1#v}"
}

# Versión de la última release (tag_name). Sin token; si falla, devuelve 1.
latest_release_version() {
  local json tag
  json="$(curl -fsSL --max-time 15 -H 'Accept: application/vnd.github+json' "${API_LATEST}" 2>/dev/null)" || return 1
  tag="$(printf '%s\n' "${json}" | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
  [[ -n "${tag}" ]] || return 1
  normalize_version "${tag}"
}

# Versión instalada (CFBundleShortVersionString); falla si no hay app.
installed_version() {
  local plist="${APP_PATH}/Contents/Info.plist" v=""
  [[ -f "${plist}" ]] || return 1
  if command -v defaults >/dev/null 2>&1; then
    v="$(defaults read "${APP_PATH}/Contents/Info" CFBundleShortVersionString 2>/dev/null)" || v=""
  fi
  if [[ -z "${v}" && -x /usr/libexec/PlistBuddy ]]; then
    v="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "${plist}" 2>/dev/null)" || v=""
  fi
  [[ -n "${v}" ]] || return 1
  normalize_version "${v}"
}

# Éxito si la versión instalada es igual o mayor que la última.
# Compara campo a campo (4.10.0 > 4.9.0) sin depender de sort -V.
is_up_to_date() {
  local installed latest
  local -a a b
  local i x y n
  installed="$(normalize_version "$1")"
  latest="$(normalize_version "$2")"
  [[ -n "${installed}" && -n "${latest}" ]] || return 1
  IFS='.' read -r -a a <<<"${installed}"
  IFS='.' read -r -a b <<<"${latest}"
  n=${#a[@]}
  if [[ ${#b[@]} -gt ${n} ]]; then
    n=${#b[@]}
  fi
  for ((i = 0; i < n; i++)); do
    x="${a[i]:-0}"
    y="${b[i]:-0}"
    x="${x%%[!0-9]*}"
    y="${y%%[!0-9]*}"
    x=$((10#${x:-0}))
    y=$((10#${y:-0}))
    if ((x > y)); then
      return 0
    elif ((x < y)); then
      return 1
    fi
  done
  return 0
}

# --- Arquitectura y app abierta -------------------------------------------

# Escribe arm64 o x64. Una terminal bajo Rosetta cuenta como Apple Silicon.
detect_arch() {
  local m translated=""
  m="$(uname -m)"
  case "${m}" in
    arm64) printf 'arm64' ;;
    x86_64)
      translated="$(sysctl -in sysctl.proc_translated 2>/dev/null || true)"
      if [[ "${translated}" == "1" ]]; then
        printf 'arm64'
      else
        printf 'x64'
      fi
      ;;
    *) return 1 ;;
  esac
}

app_running() {
  pgrep -f "${APP_PATH}/Contents/" >/dev/null 2>&1
}

# Si la app está abierta, le pide que se cierre y espera hasta QUIT_WAIT s.
quit_app_if_running() {
  local waited=0
  app_running || return 0
  log "${APP_NAME} está abierta; se le pide que se cierre…"
  osascript -e "quit app \"${APP_NAME}\"" </dev/null >/dev/null 2>&1 || true
  while app_running; do
    if [[ "${waited}" -ge "${QUIT_WAIT}" ]]; then
      die "${APP_NAME} sigue abierta tras ${QUIT_WAIT} s. Ciérrala (⌘Q) y vuelve a ejecutar el comando."
    fi
    sleep 1
    waited=$((waited + 1))
  done
}

# --- Instalación -----------------------------------------------------------

install_app() {
  local arch="$1"
  local name="YouTube-Music-${arch}.dmg"
  local dmg="${tmpdir}/${name}"
  local src="" candidate

  log "Descargando ${name}…"
  if ! curl -fL --retry 3 --retry-delay 2 -o "${dmg}" "${RELEASE_BASE}/${name}"; then
    die "No se pudo descargar ${RELEASE_BASE}/${name}"
  fi

  mountpoint="${tmpdir}/mnt"
  mkdir -p "${mountpoint}"
  log "Montando ${name}…"
  if ! hdiutil attach -nobrowse -readonly -mountpoint "${mountpoint}" "${dmg}" </dev/null >/dev/null; then
    mountpoint=""
    die "No se pudo montar ${name}."
  fi

  if [[ -d "${mountpoint}/${APP_NAME}.app" ]]; then
    src="${mountpoint}/${APP_NAME}.app"
  else
    for candidate in "${mountpoint}"/*.app; do
      if [[ -d "${candidate}" ]]; then
        src="${candidate}"
        break
      fi
    done
  fi
  [[ -n "${src}" ]] || die "No se encontró ninguna app dentro de ${name}."

  [[ -d "${APPS_DIR}" ]] || die "No existe ${APPS_DIR}."
  if [[ -w "${APPS_DIR}" ]]; then
    USE_SUDO=0
  else
    USE_SUDO=1
    log "${APPS_DIR} no es escribible con tu usuario; se usará sudo solo para copiar la app."
    command -v sudo >/dev/null 2>&1 || die "Se necesita sudo para escribir en ${APPS_DIR}."
  fi

  # Se copia junto al destino y luego se cambia por la app anterior: un
  # directorio no se puede reemplazar con un solo mv, así que la anterior se
  # aparta un instante (y se restaura si el cambio falla).
  STAGED_APP="${APPS_DIR}/.${APP_NAME}.app.new.$$"
  OLD_APP="${APPS_DIR}/.${APP_NAME}.app.old.$$"
  log "Copiando la app a ${APPS_DIR}…"
  run_priv rm -rf "${STAGED_APP}"
  run_priv ditto "${src}" "${STAGED_APP}"

  if [[ -e "${APP_PATH}" ]]; then
    run_priv mv "${APP_PATH}" "${OLD_APP}"
  fi
  if ! run_priv mv "${STAGED_APP}" "${APP_PATH}"; then
    die "No se pudo colocar la app nueva en ${APP_PATH}; se restaura la anterior."
  fi
  STAGED_APP=""
  if [[ -e "${OLD_APP}" ]]; then
    run_priv rm -rf "${OLD_APP}"
  fi
  OLD_APP=""

  hdiutil detach "${mountpoint}" -quiet </dev/null >/dev/null 2>&1 || true
  mountpoint=""

  # La app no está firmada: se quita la cuarentena para que abra sin avisos.
  run_priv xattr -dr com.apple.quarantine "${APP_PATH}" 2>/dev/null || true

  log "${APP_NAME} instalado en ${APP_PATH}"
}

# Deja ~/.local/bin/youtube-music-update y avisa si no está en el PATH.
install_update_command() {
  local bin_dir="${HOME}/.local/bin"
  local cmd_path="${bin_dir}/youtube-music-update"
  local staged="${bin_dir}/.youtube-music-update.new.$$"

  mkdir -p "${bin_dir}"
  cat >"${staged}" <<EOF
#!/usr/bin/env bash
# Generado por update-mac.sh: actualiza YouTube Music a la última release.
curl -fsSL ${RAW_SCRIPT_URL} | bash -s -- "\$@"
EOF
  chmod +x "${staged}"
  mv -f "${staged}" "${cmd_path}"

  log "Para actualizar más adelante: youtube-music-update"
  case ":${PATH}:" in
    *":${bin_dir}:"*) ;;
    *)
      log "Aviso: ${bin_dir} no está en tu PATH. Añade esto a ~/.zshrc:"
      log "  export PATH=\"\$HOME/.local/bin:\$PATH\""
      log "O ejecuta el comando con su ruta completa: ${cmd_path}"
      ;;
  esac
}

main() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --update)
        shift
        ;;
      --force)
        FORCE_REINSTALL=1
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

  [[ "$(uname -s)" == "Darwin" ]] || die "Este script es solo para macOS. En Linux usa install-linux.sh."

  local arch
  arch="$(detect_arch)" || die "Arquitectura no soportada: $(uname -m)."

  command -v curl >/dev/null 2>&1 || die "Se necesita curl para descargar YouTube Music."
  command -v hdiutil >/dev/null 2>&1 || die "No se encontró hdiutil."
  command -v ditto >/dev/null 2>&1 || die "No se encontró ditto."

  tmpdir="$(mktemp -d)"
  trap cleanup EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  local current=""
  if current="$(installed_version)"; then
    log "Instalado: ${APP_NAME} ${current} (${arch})."
  else
    current=""
    log "${APP_NAME} no está instalado en ${APP_PATH}; se instalará."
  fi

  if LATEST_VERSION="$(latest_release_version)"; then
    log "Última release: ${LATEST_VERSION}."
    if [[ -n "${current}" && "${FORCE_REINSTALL}" -eq 0 ]] && is_up_to_date "${current}" "${LATEST_VERSION}"; then
      log "Ya tienes la última versión (${current}). Usa --force para reinstalar igualmente."
      install_update_command
      exit 0
    fi
  else
    LATEST_VERSION=""
    log "No se pudo consultar la última versión; se continúa con la instalación."
  fi

  quit_app_if_running
  install_app "${arch}"
  install_update_command
  log "Ábrela de nuevo desde Launchpad o /Applications. La primera vez, si macOS la bloquea: clic derecho → Abrir."
}

# YTM_LIB_ONLY=1 permite cargar las funciones sin ejecutar nada (pruebas).
if [[ -z "${YTM_LIB_ONLY:-}" ]]; then
  main "$@"
fi
