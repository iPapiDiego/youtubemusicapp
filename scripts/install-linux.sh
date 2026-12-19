#!/usr/bin/env bash
set -euo pipefail

REPO="iPapiDiego/youtubemusicapp"
RELEASE_BASE="https://github.com/${REPO}/releases/latest/download"
ICON_URL="https://raw.githubusercontent.com/${REPO}/main/assets/generated/icons/png/512x512.png"

DEB_NAME="YouTube-Music-amd64.deb"
RPM_NAME="YouTube-Music-x86_64.rpm"
APPIMAGE_NAME="YouTube-Music-x86_64.AppImage"

FORCE_APPIMAGE=0
FETCHED_PATH=""

log() {
  printf '%s\n' "$*"
}

die() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

usage() {
  cat <<'EOF'
Uso: install-linux.sh [--appimage]

Instala YouTube Music en Linux (x86_64).

Opciones:
  --appimage   Instala la AppImage en ~/Applications aunque haya un gestor de paquetes.
  -h, --help   Muestra esta ayuda.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --appimage)
      FORCE_APPIMAGE=1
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

arch="$(uname -m)"
case "${arch}" in
  x86_64 | amd64) ;;
  *)
    die "Arquitectura no soportada: ${arch}. Por ahora solo hay paquetes para x86_64 (amd64)."
    ;;
esac

command -v curl >/dev/null 2>&1 || die "Se necesita curl para descargar YouTube Music."

tmpdir="$(mktemp -d)"
cleanup() {
  rm -rf "${tmpdir}"
}
trap cleanup EXIT

fetch() {
  local name="$1"
  local dest="${tmpdir}/${name}"
  log "Descargando ${name}…"
  if ! curl -fL --retry 3 --retry-delay 2 -o "${dest}" "${RELEASE_BASE}/${name}"; then
    die "No se pudo descargar ${RELEASE_BASE}/${name}"
  fi
  FETCHED_PATH="${dest}"
}

install_appimage() {
  local apps_dir="${HOME}/Applications"
  local appimage_path="${apps_dir}/YouTube-Music.AppImage"
  local icon_dir="${HOME}/.local/share/icons/hicolor/512x512/apps"
  local icon_path="${icon_dir}/youtube-music.png"
  local desktop_dir="${HOME}/.local/share/applications"
  local desktop_file="${desktop_dir}/youtube-music.desktop"
  local icon_entry

  fetch "${APPIMAGE_NAME}"

  mkdir -p "${apps_dir}" "${icon_dir}" "${desktop_dir}"
  cp "${FETCHED_PATH}" "${appimage_path}"
  chmod +x "${appimage_path}"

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
Exec="${appimage_path}" %U
${icon_entry}
Terminal=false
Categories=AudioVideo;Audio;Player;
StartupWMClass=glassymusic.nankill
EOF

  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "${desktop_dir}" >/dev/null 2>&1 || true
  fi

  log "YouTube Music instalado en ${appimage_path}"
  log "Entrada de menú creada en ${desktop_file}"
  log "Si la AppImage no arranca en tu distribución, instala libfuse2 o ejecútala con --appimage-extract-and-run."
}

manager=""
if [[ "${FORCE_APPIMAGE}" -eq 0 ]]; then
  if command -v apt-get >/dev/null 2>&1; then
    manager="apt"
  elif command -v dnf >/dev/null 2>&1; then
    manager="dnf"
  elif command -v zypper >/dev/null 2>&1; then
    manager="zypper"
  fi
fi

case "${manager}" in
  apt)
    fetch "${DEB_NAME}"
    log "Instalando ${DEB_NAME} con apt (se pedirá sudo)…"
    sudo apt-get install -y "${FETCHED_PATH}"
    log "YouTube Music instalado. Búscalo como «YouTube Music» en el menú de aplicaciones."
    ;;
  dnf)
    fetch "${RPM_NAME}"
    log "Instalando ${RPM_NAME} con dnf (se pedirá sudo)…"
    sudo dnf install -y "${FETCHED_PATH}"
    log "YouTube Music instalado. Búscalo como «YouTube Music» en el menú de aplicaciones."
    ;;
  zypper)
    fetch "${RPM_NAME}"
    log "Instalando ${RPM_NAME} con zypper (se pedirá sudo)…"
    sudo zypper --non-interactive install "${FETCHED_PATH}"
    log "YouTube Music instalado. Búscalo como «YouTube Music» en el menú de aplicaciones."
    ;;
  *)
    if [[ "${FORCE_APPIMAGE}" -eq 1 ]]; then
      log "Instalando la AppImage en ~/Applications…"
    else
      log "No se detectó apt, dnf ni zypper; se instalará la AppImage en ~/Applications…"
    fi
    install_appimage
    ;;
esac
