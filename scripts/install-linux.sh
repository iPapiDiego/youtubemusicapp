#!/usr/bin/env bash
set -euo pipefail

REPO="iPapiDiego/youtubemusicapp"
RELEASE_BASE="https://github.com/${REPO}/releases/latest/download"
API_LATEST="https://api.github.com/repos/${REPO}/releases/latest"
RAW_SCRIPT_URL="https://raw.githubusercontent.com/${REPO}/main/scripts/install-linux.sh"
ICON_URL="https://raw.githubusercontent.com/${REPO}/main/assets/generated/icons/png/512x512.png"

DEB_NAME="YouTube-Music-amd64.deb"
RPM_NAME="YouTube-Music-x86_64.rpm"
APPIMAGE_NAME="YouTube-Music-x86_64.AppImage"

# Nombre del paquete que genera electron-builder (name de package.json);
# el segundo es un respaldo por si algún día se renombra.
PKG_NAMES=("glassy-music-nankill" "youtube-music")

FORCE_APPIMAGE=0
FORCE_REINSTALL=0
FETCHED_PATH=""
LATEST_VERSION=""
INSTALLED_KIND=""
INSTALLED_VERSION=""
tmpdir=""
# Archivo temporal junto al destino que se borra si el script termina antes del mv.
STAGED_FILE=""

log() {
  printf '%s\n' "$*"
}

die() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

usage() {
  cat <<'EOF'
Uso: install-linux.sh [--update] [--force] [--appimage]

Instala o actualiza YouTube Music en Linux (x86_64). Si ya está instalado,
usa el mismo formato (deb, rpm o AppImage) y solo descarga si hay una
versión más nueva.

Opciones:
  --update     Actualiza a la última release (es lo mismo que ejecutarlo sin opciones).
  --force      Reinstala aunque ya tengas la última versión.
  --appimage   Usa la AppImage en ~/Applications aunque haya un gestor de paquetes.
  -h, --help   Muestra esta ayuda.

Tras instalar queda el comando ~/.local/bin/youtube-music-update.
EOF
}

# Limpieza al salir (también tras un fallo o Ctrl+C): descargas y .new a medias.
cleanup() {
  if [[ -n "${STAGED_FILE}" ]]; then
    rm -f "${STAGED_FILE}"
  fi
  if [[ -n "${tmpdir}" ]]; then
    rm -rf "${tmpdir}"
  fi
}

# Ejecuta un comando con privilegios: directo si ya eres root, con sudo si no.
run_root() {
  if [[ "${EUID}" -eq 0 ]]; then
    "$@"
  elif command -v sudo >/dev/null 2>&1; then
    sudo "$@"
  else
    die "Se necesita sudo (o ejecutar como root) para usar el gestor de paquetes."
  fi
}

fetch() {
  local name="$1"
  local dest="${tmpdir}/${name}"
  log "Descargando ${name}…"
  if ! curl -fL --retry 3 --retry-delay 2 -o "${dest}" "${RELEASE_BASE}/${name}"; then
    die "No se pudo descargar ${RELEASE_BASE}/${name}"
  fi
  FETCHED_PATH="${dest}"
}

# --- Versiones -------------------------------------------------------------

# Quita la v inicial, la época («1:») y la revisión del paquete («-1»).
normalize_version() {
  local v="${1#v}"
  v="${v#*:}"
  if [[ "${v}" =~ ^(.*)-[0-9]+$ ]]; then
    v="${BASH_REMATCH[1]}"
  fi
  printf '%s' "${v}"
}

# Versión de la última release (tag_name). Sin token; si falla, devuelve 1.
latest_release_version() {
  local json tag
  json="$(curl -fsSL --max-time 15 -H 'Accept: application/vnd.github+json' "${API_LATEST}" 2>/dev/null)" || return 1
  tag="$(printf '%s\n' "${json}" | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
  [[ -n "${tag}" ]] || return 1
  normalize_version "${tag}"
}

# Éxito si la versión instalada es igual o mayor que la última.
is_up_to_date() {
  local installed latest highest
  installed="$(normalize_version "$1")"
  latest="$(normalize_version "$2")"
  [[ -n "${installed}" && -n "${latest}" ]] || return 1
  [[ "${installed}" == "${latest}" ]] && return 0
  highest="$(printf '%s\n%s\n' "${installed}" "${latest}" | sort -V | tail -n 1)"
  [[ "${highest}" == "${installed}" ]]
}

# --- Detección de cómo está instalado -------------------------------------

deb_installed_version() {
  command -v dpkg >/dev/null 2>&1 || return 1
  local pkg out
  for pkg in "${PKG_NAMES[@]}"; do
    out="$(dpkg -s "${pkg}" 2>/dev/null)" || continue
    if grep -q '^Status: install ok installed$' <<<"${out}"; then
      sed -n 's/^Version: //p' <<<"${out}" | head -n 1
      return 0
    fi
  done
  return 1
}

rpm_installed_version() {
  command -v rpm >/dev/null 2>&1 || return 1
  local pkg out
  for pkg in "${PKG_NAMES[@]}"; do
    if out="$(rpm -q --qf '%{VERSION}\n' "${pkg}" 2>/dev/null)"; then
      printf '%s\n' "${out}" | head -n 1
      return 0
    fi
  done
  return 1
}

appimage_path() {
  printf '%s' "${HOME}/Applications/YouTube-Music.AppImage"
}

appimage_version_file() {
  printf '%s' "${XDG_DATA_HOME:-${HOME}/.local/share}/youtube-music/appimage-version"
}

# Rellena INSTALLED_KIND (deb, rpm, appimage o vacío) e INSTALLED_VERSION.
# Un paquete del sistema tiene prioridad sobre la AppImage.
detect_installed() {
  local v vfile
  INSTALLED_KIND=""
  INSTALLED_VERSION=""
  if v="$(deb_installed_version)"; then
    INSTALLED_KIND="deb"
    INSTALLED_VERSION="${v}"
  elif v="$(rpm_installed_version)"; then
    INSTALLED_KIND="rpm"
    INSTALLED_VERSION="${v}"
  elif [[ -f "$(appimage_path)" ]]; then
    INSTALLED_KIND="appimage"
    vfile="$(appimage_version_file)"
    if [[ -f "${vfile}" ]]; then
      INSTALLED_VERSION="$(head -n 1 "${vfile}")"
    fi
  fi
}

# --- Instalación -----------------------------------------------------------

install_appimage() {
  local apps_dir="${HOME}/Applications"
  local appimage_dest="${apps_dir}/YouTube-Music.AppImage"
  local staged="${apps_dir}/.YouTube-Music.AppImage.new.$$"
  local icon_dir="${HOME}/.local/share/icons/hicolor/512x512/apps"
  local icon_path="${icon_dir}/youtube-music.png"
  local desktop_dir="${HOME}/.local/share/applications"
  local desktop_file="${desktop_dir}/youtube-music.desktop"
  local vfile
  local icon_entry

  fetch "${APPIMAGE_NAME}"

  mkdir -p "${apps_dir}" "${icon_dir}" "${desktop_dir}"
  # Reemplazo atómico: se copia junto al destino y se renombra encima.
  STAGED_FILE="${staged}"
  cp "${FETCHED_PATH}" "${staged}"
  chmod +x "${staged}"
  mv -f "${staged}" "${appimage_dest}"
  STAGED_FILE=""

  vfile="$(appimage_version_file)"
  mkdir -p "$(dirname "${vfile}")"
  if [[ -n "${LATEST_VERSION}" ]]; then
    printf '%s\n' "${LATEST_VERSION}" >"${vfile}"
  else
    rm -f "${vfile}"
  fi

  if curl -fsSL --retry 3 -o "${icon_path}" "${ICON_URL}"; then
    icon_entry="Icon=${icon_path}"
  else
    icon_entry="Icon=youtube-music"
  fi

  cat >"${desktop_file}" <<EOF
[Desktop Entry]
Type=Application
Name=YouTube Music
Comment=YouTube Music para escritorio
Exec="${appimage_dest}" %U
${icon_entry}
Terminal=false
Categories=AudioVideo;Audio;Player;
StartupWMClass=glassymusic.nankill
EOF

  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "${desktop_dir}" >/dev/null 2>&1 || true
  fi

  log "YouTube Music instalado en ${appimage_dest}"
  log "Entrada de menú creada en ${desktop_file}"
  log "Si la AppImage no arranca en tu distribución, instala libfuse2 o ejecútala con --appimage-extract-and-run."
}

# Deja ~/.local/bin/youtube-music-update y avisa si no está en el PATH.
install_update_command() {
  local bin_dir="${HOME}/.local/bin"
  local cmd_path="${bin_dir}/youtube-music-update"
  local staged="${bin_dir}/.youtube-music-update.new.$$"

  mkdir -p "${bin_dir}"
  STAGED_FILE="${staged}"
  cat >"${staged}" <<EOF
#!/usr/bin/env bash
# Generado por install-linux.sh: actualiza YouTube Music a la última release.
curl -fsSL ${RAW_SCRIPT_URL} | bash -s -- --update "\$@"
EOF
  chmod +x "${staged}"
  mv -f "${staged}" "${cmd_path}"
  STAGED_FILE=""

  log "Para actualizar más adelante: youtube-music-update"
  case ":${PATH}:" in
    *":${bin_dir}:"*) ;;
    *)
      log "Aviso: ${bin_dir} no está en tu PATH. Añade esto a ~/.bashrc o ~/.zshrc:"
      log "  export PATH=\"\$HOME/.local/bin:\$PATH\""
      log "O ejecuta el comando con su ruta completa: ${cmd_path}"
      ;;
  esac
}

# Elige el formato: AppImage forzada > el mismo con el que ya está instalado >
# gestor de paquetes disponible > AppImage. Escribe apt, dnf, zypper o appimage.
choose_manager() {
  if [[ "${FORCE_APPIMAGE}" -eq 1 ]]; then
    printf 'appimage'
    return
  fi
  case "${INSTALLED_KIND}" in
    appimage)
      printf 'appimage'
      return
      ;;
    deb)
      if command -v apt-get >/dev/null 2>&1; then
        printf 'apt'
        return
      fi
      ;;
    rpm)
      if command -v dnf >/dev/null 2>&1; then
        printf 'dnf'
        return
      elif command -v zypper >/dev/null 2>&1; then
        printf 'zypper'
        return
      fi
      ;;
  esac
  if command -v apt-get >/dev/null 2>&1; then
    printf 'apt'
  elif command -v dnf >/dev/null 2>&1; then
    printf 'dnf'
  elif command -v zypper >/dev/null 2>&1; then
    printf 'zypper'
  else
    printf 'appimage'
  fi
}

manager_kind() {
  case "$1" in
    apt) printf 'deb' ;;
    dnf | zypper) printf 'rpm' ;;
    *) printf 'appimage' ;;
  esac
}

main() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --appimage)
        FORCE_APPIMAGE=1
        shift
        ;;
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

  local arch
  arch="$(uname -m)"
  case "${arch}" in
    x86_64 | amd64) ;;
    *)
      die "Arquitectura no soportada: ${arch}. Por ahora solo hay paquetes para x86_64 (amd64)."
      ;;
  esac

  command -v curl >/dev/null 2>&1 || die "Se necesita curl para descargar YouTube Music."

  tmpdir="$(mktemp -d)"
  trap cleanup EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  detect_installed
  local manager kind current=""
  manager="$(choose_manager)"
  kind="$(manager_kind "${manager}")"

  if [[ "${INSTALLED_KIND}" == "rpm" && "${manager}" == "appimage" && "${FORCE_APPIMAGE}" -eq 0 ]]; then
    die "Tienes el .rpm instalado pero no hay dnf ni zypper para actualizarlo. Usa --appimage para cambiar a la AppImage."
  fi

  if [[ "${INSTALLED_KIND}" == "${kind}" ]]; then
    current="${INSTALLED_VERSION}"
    log "Instalado: YouTube Music ${current:-(versión desconocida)} (${kind})."
  elif [[ -n "${INSTALLED_KIND}" ]]; then
    log "Instalado en formato ${INSTALLED_KIND}; se instalará en formato ${kind}."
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

  case "${manager}" in
    apt)
      fetch "${DEB_NAME}"
      if [[ "${FORCE_REINSTALL}" -eq 1 ]]; then
        log "Reinstalando ${DEB_NAME} con apt (se pedirá sudo)…"
        run_root apt-get install -y --reinstall "${FETCHED_PATH}"
      else
        log "Instalando ${DEB_NAME} con apt (se pedirá sudo)…"
        run_root apt-get install -y "${FETCHED_PATH}"
      fi
      log "YouTube Music instalado. Búscalo como «YouTube Music» en el menú de aplicaciones."
      ;;
    dnf)
      fetch "${RPM_NAME}"
      # dnf reinstall solo funciona si el paquete ya está instalado.
      if [[ "${FORCE_REINSTALL}" -eq 1 && "${INSTALLED_KIND}" == "rpm" ]]; then
        log "Reinstalando ${RPM_NAME} con dnf (se pedirá sudo)…"
        run_root dnf reinstall -y "${FETCHED_PATH}"
      else
        log "Instalando ${RPM_NAME} con dnf (se pedirá sudo)…"
        run_root dnf install -y "${FETCHED_PATH}"
      fi
      log "YouTube Music instalado. Búscalo como «YouTube Music» en el menú de aplicaciones."
      ;;
    zypper)
      fetch "${RPM_NAME}"
      if [[ "${FORCE_REINSTALL}" -eq 1 ]]; then
        log "Reinstalando ${RPM_NAME} con zypper (se pedirá sudo)…"
        run_root zypper --non-interactive install --force "${FETCHED_PATH}"
      else
        log "Instalando ${RPM_NAME} con zypper (se pedirá sudo)…"
        run_root zypper --non-interactive install "${FETCHED_PATH}"
      fi
      log "YouTube Music instalado. Búscalo como «YouTube Music» en el menú de aplicaciones."
      ;;
    *)
      if [[ "${FORCE_APPIMAGE}" -eq 1 ]]; then
        log "Instalando la AppImage en ~/Applications…"
      elif [[ "${INSTALLED_KIND}" == "appimage" ]]; then
        log "Actualizando la AppImage en ~/Applications…"
      else
        log "No se detectó apt, dnf ni zypper; se instalará la AppImage en ~/Applications…"
      fi
      install_appimage
      ;;
  esac

  install_update_command
}

# YTM_LIB_ONLY=1 permite cargar las funciones sin ejecutar nada (pruebas).
if [[ -z "${YTM_LIB_ONLY:-}" ]]; then
  main "$@"
fi
