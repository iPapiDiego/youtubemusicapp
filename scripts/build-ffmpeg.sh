#!/usr/bin/env bash
# FFmpeg mínimo para la música local: solo audio, LGPL v2.1+, sin red, sin
# bibliotecas externas. Proceso aparte, nunca enlazado con la app.
#
# Uso: build-ffmpeg.sh <mac|linux> <arm64|x64>...
# Deja vendor/ffmpeg/<mac|linux>-<arch>/ con el binario, la licencia y BUILD.txt.
# FFMPEG_TARBALL=<ruta> usa unas fuentes ya descargadas (se verifican igual).
set -euo pipefail

FFMPEG_VERSION=9.1
FFMPEG_URL="https://ffmpeg.org/releases/ffmpeg-${FFMPEG_VERSION}.tar.xz"
# PENDIENTE: poner el sha256 de las fuentes tras comprobar su firma (.asc).
# Candidato según la fórmula de Homebrew, sin verificar contra una descarga:
# 1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433
FFMPEG_SHA256=''

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT="$ROOT/vendor/ffmpeg"

[ $# -ge 2 ] || { echo "uso: $0 <mac|linux> <arm64|x64>..." >&2; exit 2; }
OS=$1
shift
[ "$OS" = mac ] || [ "$OS" = linux ] || { echo "sistema no admitido: $OS" >&2; exit 2; }

sha256() {
  if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1
}

DECODERS=wmav1,wmav2,wmapro,wmalossless,wmavoice,alac,ape,mp3float
DECODERS+=,pcm_s8,pcm_u8,pcm_s16be,pcm_s16le,pcm_s24be,pcm_s24le,pcm_s32be,pcm_s32le
DECODERS+=,pcm_f32be,pcm_f32le,pcm_f64be,pcm_f64le,pcm_alaw,pcm_mulaw
DECODERS+=,adpcm_ima_qt,adpcm_ima_wav,adpcm_ms

CONFIGURE=(
  --disable-everything --disable-autodetect --disable-network --disable-doc
  --disable-debug --disable-ffplay --disable-ffprobe --disable-avdevice
  --enable-protocol=fd,pipe
  --enable-demuxer=asf,aiff,ape,mov
  "--enable-decoder=$DECODERS"
  --enable-encoder=pcm_s16le,pcm_s24le
  --enable-muxer=wav
  --enable-filter=aformat,anull,aresample,atrim
)

# Lo ya compilado con esta misma receta se reutiliza (caché de CI).
RECIPE=$(sha256 "$ROOT/scripts/build-ffmpeg.sh")
pending=()
for arch in "$@"; do
  [ "$arch" = arm64 ] || [ "$arch" = x64 ] || { echo "arquitectura no admitida: $arch" >&2; exit 2; }
  target="$OUT/$OS-$arch"
  if [ -x "$target/ffmpeg" ] && grep -qx "receta: $RECIPE" "$target/BUILD.txt" 2>/dev/null; then
    node "$ROOT/tooling/check-ffmpeg.mjs" "$target/ffmpeg" "$OS" "$arch"
  else
    pending+=("$arch")
  fi
done
[ ${#pending[@]} -gt 0 ] || exit 0

[ -n "$FFMPEG_SHA256" ] || {
  echo "Falta FFMPEG_SHA256 en scripts/build-ffmpeg.sh: no se compila nada sin verificar las fuentes." >&2
  exit 1
}

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir "$WORK/download" "$WORK/src"
tarball=${FFMPEG_TARBALL:-}
if [ -z "$tarball" ]; then
  tarball="$WORK/download/ffmpeg-$FFMPEG_VERSION.tar.xz"
  curl --fail --location --proto '=https' --retry 3 --output "$tarball" "$FFMPEG_URL"
fi
[ "$(sha256 "$tarball")" = "$FFMPEG_SHA256" ] || { echo "sha256 de las fuentes no coincide" >&2; exit 1; }
tar -xJf "$tarball" -C "$WORK/src"
SOURCE="$WORK/src/ffmpeg-$FFMPEG_VERSION"

for arch in "${pending[@]}"; do
  flags=("${CONFIGURE[@]}")
  if [ "$OS" = mac ]; then
    cpu=$arch
    [ "$arch" != x64 ] || cpu=x86_64
    flags+=(
      "--cc=clang -arch $cpu"
      "--extra-cflags=-mmacosx-version-min=12.0"
      "--extra-ldflags=-mmacosx-version-min=12.0"
      --target-os=darwin
    )
    if [ "$arch" = x64 ]; then
      flags+=(--arch=x86_64 --disable-x86asm)
      [ "$(uname -m)" = x86_64 ] || flags+=(--enable-cross-compile)
    fi
  else
    [ "$arch" = x64 ] && [ "$(uname -m)" = x86_64 ] || { echo "Linux: solo x64 en x64" >&2; exit 1; }
    # Estático: vale en cualquier distribución, sin depender de su glibc.
    flags+=(--extra-ldflags=-static --pkg-config-flags=--static --disable-x86asm)
  fi

  build="$WORK/build-$arch"
  mkdir "$build"
  (
    cd "$build"
    "$SOURCE/configure" "${flags[@]}"
    make -j"$(getconf _NPROCESSORS_ONLN)" ffmpeg
  )
  target="$OUT/$OS-$arch"
  rm -rf "$target"
  mkdir -p "$target"
  cp "$build/ffmpeg" "$target/ffmpeg"
  strip "$target/ffmpeg"
  # En Apple Silicon un binario tocado por strip necesita su firma local.
  [ "$OS" != mac ] || codesign --force --sign - "$target/ffmpeg"
  chmod 755 "$target/ffmpeg"
  cp "$SOURCE/COPYING.LGPLv2.1" "$SOURCE/LICENSE.md" "$target/"
  {
    echo "FFmpeg $FFMPEG_VERSION, LGPL v2.1 o posterior, sin modificaciones."
    echo "fuentes: $FFMPEG_URL"
    echo "sha256: $FFMPEG_SHA256"
    echo "receta: $RECIPE"
    printf 'configure:'
    printf ' %q' "${flags[@]}"
    echo
  } >"$target/BUILD.txt"
  node "$ROOT/tooling/check-ffmpeg.mjs" "$target/ffmpeg" "$OS" "$arch"
done
