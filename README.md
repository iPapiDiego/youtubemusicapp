# YouTube Music

Cliente de escritorio de YouTube Music para macOS y Linux, con el tema Glassy, fondo animado a partir de la carátula, letras sincronizadas, caché de páginas y mejoras de rendimiento y seguridad. Es un fork personal de [pear-desktop](https://github.com/pear-devs/pear-desktop), basado en [glassy-music-nankill](https://github.com/NanKillBro/glassy-music-nankill).

> **Aviso:** proyecto no oficial, sin relación con Google ni con YouTube. «YouTube Music» y el logo son marcas de Google; aquí se usan solo para uso personal. Más abajo está el [aviso legal completo](#aviso-legal).

![Captura](web/new.webp "Captura")

## Instalación

Los archivos están en [Releases](https://github.com/iPapiDiego/youtubemusicapp/releases/latest).

### macOS

Descarga el instalador según tu Mac:

- Apple Silicon: [`YouTube-Music-arm64.dmg`](https://github.com/iPapiDiego/youtubemusicapp/releases/latest/download/YouTube-Music-arm64.dmg)
- Intel: [`YouTube-Music-x64.dmg`](https://github.com/iPapiDiego/youtubemusicapp/releases/latest/download/YouTube-Music-x64.dmg)

La app **no está firmada**: la primera vez ábrela con clic derecho → **Abrir**; si macOS la bloquea, ve a **Ajustes del Sistema → Privacidad y seguridad → Abrir igualmente**.

También puedes instalarla (o actualizarla) con un solo comando, que elige el dmg de tu Mac:

```bash
curl -fsSL https://raw.githubusercontent.com/iPapiDiego/youtubemusicapp/main/scripts/update-mac.sh | bash
```

### Linux (x86_64)

Un solo comando detecta `apt`, `dnf` o `zypper` e instala el `.deb`, el `.rpm` o la AppImage:

```bash
curl -fsSL https://raw.githubusercontent.com/iPapiDiego/youtubemusicapp/main/scripts/install-linux.sh | bash
```

Con `--appimage` fuerza la AppImage en `~/Applications` (con entrada `.desktop`):

```bash
curl -fsSL https://raw.githubusercontent.com/iPapiDiego/youtubemusicapp/main/scripts/install-linux.sh | bash -s -- --appimage
```

Para el `.deb` y el `.rpm` se pide `sudo` solo para el gestor de paquetes. Instalación manual desde Releases:

- Debian, Ubuntu, Mint, Pop: [`YouTube-Music-amd64.deb`](https://github.com/iPapiDiego/youtubemusicapp/releases/latest/download/YouTube-Music-amd64.deb) → `sudo apt install ./YouTube-Music-amd64.deb`
- Fedora, openSUSE: [`YouTube-Music-x86_64.rpm`](https://github.com/iPapiDiego/youtubemusicapp/releases/latest/download/YouTube-Music-x86_64.rpm) → `sudo dnf install ./YouTube-Music-x86_64.rpm` (o `sudo zypper install ./YouTube-Music-x86_64.rpm`)
- AppImage: [`YouTube-Music-x86_64.AppImage`](https://github.com/iPapiDiego/youtubemusicapp/releases/latest/download/YouTube-Music-x86_64.AppImage); dale permiso de ejecución (`chmod +x`) y ábrela. Si no arranca, instala `libfuse2` o ejecútala con `--appimage-extract-and-run`.
- Otros: [`YouTube-Music-linux-x64.tar.gz`](https://github.com/iPapiDiego/youtubemusicapp/releases/latest/download/YouTube-Music-linux-x64.tar.gz)

## Actualizar

Los dos scripts comparan la versión instalada con la última release y solo descargan si hay una más nueva. Si ya tienes la última, lo dicen y no hacen nada; `--force` reinstala igualmente.

Ambos dejan el comando `youtube-music-update` en `~/.local/bin` (si esa carpeta no está en tu `PATH`, te avisan de cómo añadirla):

```bash
youtube-music-update            # actualiza si hay versión nueva
youtube-music-update --force    # reinstala aunque ya tengas la última
```

- **macOS** ([`scripts/update-mac.sh`](scripts/update-mac.sh)): lee la versión de `/Applications/YouTube Music.app`, cierra la app si está abierta, monta el dmg, copia la nueva, quita la cuarentena y pide `sudo` solo si `/Applications` no es escribible.
- **Linux** ([`scripts/install-linux.sh`](scripts/install-linux.sh)): detecta cómo instalaste la app (`.deb`, `.rpm` o AppImage) y **conserva ese formato**. La AppImage se reemplaza sin privilegios.

Sin el comando (por ejemplo, si instalaste antes de que existiera), el one-liner con `--update` hace lo mismo y además lo crea:

```bash
# macOS
curl -fsSL https://raw.githubusercontent.com/iPapiDiego/youtubemusicapp/main/scripts/update-mac.sh | bash -s -- --update
# Linux
curl -fsSL https://raw.githubusercontent.com/iPapiDiego/youtubemusicapp/main/scripts/install-linux.sh | bash -s -- --update
```

También puedes actualizar desde la propia app: cuando hay una versión nueva, el menú muestra «Acerca de • Actualización disponible» y la ventana Acerca de tiene un botón para descargarla e instalarla. El interruptor «Actualización automática» (apagado por defecto) la descarga sola y la instala al cerrar la app; con `.deb` y `.rpm` nunca instala al cerrar porque pide contraseña. Si la instalación no se puede reemplazar (`tar.gz`, `/Applications` sin permiso de escritura o la app abierta desde el dmg), el botón abre la página de la release.

## Qué trae

- **Tema Glassy:** el aspecto de glassy-music-nankill; la interfaz se conserva tal cual, con las dos únicas excepciones de los dos puntos siguientes.
- **Carátula en vez de videoclip:** la app reproduce el audio y muestra la carátula; no carga el vídeo.
- **Fondo animado desde la carátula:** presente en el reproductor, el inicio y la búsqueda, con fundido entre canciones y sin pantallazos negros al cambiar de vista. Se pausa cuando la ventana está oculta, sin cortar el audio.
- **Letras:** letras sincronizadas con [Better Lyrics](https://github.com/better-lyrics/better-lyrics) adaptado, con precarga y conexión anticipada a la API de letras.
- **Caché de páginas:** Inicio, Explorar y playlists se abren al instante con revalidación en segundo plano (por cuenta, hasta 100 MB, 7 días). El audio nunca se cachea. El tamaño de la caché HTTP es configurable de 512 MB a 10 GB (1 GB por defecto) y se aplica al reiniciar.
- **Arranque en pausa:** al abrir la app, la primera canción queda en pausa (`options.startPaused`, activa por defecto; ponla a `false` en el archivo de configuración para desactivarla).
- **Ventana sin negro al abrir:** se muestra cuando YouTube Music ya montó su interfaz.
- **Rendimiento:** la carga de plugins del proceso principal es bajo demanda, el crossfade programa sus rampas en el reloj de audio, el bloqueador de anuncios solo carga Ghostery en el modo con listas, y los vigilantes y animaciones se frenan con la ventana oculta u ociosa.
- **Seguridad:** navegación, IPC y permisos pasan por `src/security/`; los servidores locales de los plugins escuchan solo en `127.0.0.1`; DevTools solo se abren con `GLASSY_OPEN_DEVTOOLS=1`.
- **Plugins:** los de pear-desktop (bloqueo de anuncios, SponsorBlock, crossfade, MPRIS, Discord y otros), con el menú de la app para activarlos.

## Plataformas

- macOS: arm64 y x64 (dmg).
- Linux: x64 (AppImage, deb, rpm y tar.gz).
- Windows: aplazado; no hay instaladores ni se prueba.

La integración continua ([`.github/workflows/build.yml`](.github/workflows/build.yml)) compila y empaqueta cada push a `main` y, al subir un tag `v*`, publica la release.

## Compilar

Requisitos: Git, Node.js 22 o superior y pnpm 12 o superior. Si no tienes pnpm, sirve `npx pnpm@12.29.0 <script>`.

```bash
git clone --recurse-submodules https://github.com/iPapiDiego/youtubemusicapp.git
cd youtubemusicapp
npx pnpm@12.29.0 install --frozen-lockfile
npx pnpm@12.29.0 build
```

`build` ejecuta antes `sync:extensions`, que compila los submódulos de `extensions-src/` (`shaders-glassy` → `extensions/bls`, `better-lyrics-glassy-dev` → `extensions/bl-dev`) y hace `git submodule update --init`: si cambias un submódulo, haz commit en su rama y commit del gitlink en la raíz antes de compilar, o se devuelve al estado registrado.

Para arrancar en desarrollo: `dev` (o `start` para la vista previa del build). Comprobaciones: `typecheck`, `lint`, `format:check` y `test` (Playwright).

Para empaquetar, con [electron-builder](https://github.com/electron-userland/electron-builder) (el resultado queda en `pack/`):

| Script | Resultado |
|---|---|
| `dist:mac` | macOS x64 (dmg) |
| `dist:mac:arm64` | macOS arm64 (dmg) |
| `dist:linux` | Linux x64 (AppImage, deb, rpm y tar.gz) |
| `dist:linux:deb-arm64` | Linux arm64 (deb) |
| `dist:linux:rpm-arm64` | Linux arm64 (rpm) |

Para desarrollar plugins, mira la [guía de desarrollo](dev.md) (en inglés). También hay un [devcontainer](.devcontainer) para compilar sin instalar nada en el sistema.

La extensión NonStop (`extensions/nt`) es local y no se versiona ni se distribuye: sin ella, el plugin NonStop simplemente no se carga y el resto de la app no se ve afectado.

## Preguntas frecuentes

**¿Por qué no aparece el menú?** Si la opción *Hide Menu* está activa, pulsa <kbd>Alt</kbd> para mostrarlo (o <kbd>`</kbd> si usas el plugin in-app-menu).

**¿Por qué la ventana no baja de 1280x720?** La app no está pensada para pantallas pequeñas. Se puede quitar en **Options → Advanced options → Disable Minimum Window Size**, aunque una ventana muy pequeña puede romper el diseño.

**¿Por qué la carátula sale en baja calidad o no aparece nada en MPRIS (Linux)?** Activa el plugin **Shortcuts (& MPRIS)**.

**¿Y el rendimiento?** El fondo animado, las letras y los efectos son pesados. En equipos antiguos o de gama baja puede ir justo; en Apple Silicon va bien. En Linux se recomienda una CPU de al menos 4 núcleos y una GPU decente (Intel UHD/Iris Xe o dedicada) para 1080p a 60 fps.

## Aviso legal

Este proyecto no está afiliado, patrocinado ni respaldado por Google LLC, YouTube ni sus filiales. «Google» y «YouTube Music», así como sus nombres, marcas, emblemas e imágenes, pertenecen a sus respectivos propietarios y se usan solo para identificar y hacer referencia, sin implicar relación alguna con ellos.

El software se ofrece «tal cual», sin garantía de ningún tipo, y se usa bajo la responsabilidad de cada persona (ver la sección 15 de la [licencia](LICENSE)).

## Licencia

- **GPL-3.0**: texto completo en [`LICENSE`](LICENSE). Obra original © [nankill](https://github.com/NanKillBro/glassy-music-nankill); modificaciones de 2026 por Diego AP ([iPapiDiego](https://github.com/iPapiDiego)).
- Basado en [pear-desktop](https://github.com/pear-devs/pear-desktop) (MIT © th-ch / pear-devs).
- Los avisos de copyright, los cambios respecto a glassy-music-nankill y las licencias de los submódulos y extensiones incluidas están en [`NOTICE`](NOTICE).

## Créditos

Este proyecto existe gracias al trabajo de la comunidad de código abierto. Gracias a los creadores y colaboradores originales de:

### Proyectos base

- **[Pear Desktop](https://github.com/pear-devs/pear-desktop)**: la aplicación base sobre la que se construye este fork.
- **[glassy-music-nankill](https://github.com/NanKillBro/glassy-music-nankill)** de [NanKillBro](https://github.com/NanKillBro): el fork de Pear Desktop con el tema Glassy del que parte este proyecto.
- **[shaders-glassy](https://github.com/NanKillBro/shaders-glassy)** y **[better-lyrics-glassy](https://github.com/NanKillBro/better-lyrics-glassy)** de NanKillBro: las adaptaciones de los shaders y las letras que se usan como submódulos; este repositorio usa los forks [iPapiDiego/shaders-glassy](https://github.com/iPapiDiego/shaders-glassy) y [iPapiDiego/better-lyrics-glassy](https://github.com/iPapiDiego/better-lyrics-glassy).
- **[Better Lyrics](https://github.com/better-lyrics/better-lyrics)**: las letras mejoradas.
- **[Better Lyrics Shader](https://github.com/better-lyrics/shaders)**: los efectos visuales y los shaders del fondo.
- **[NonStop+](https://chromewebstore.google.com/detail/youtube-nonstop-ch%E1%BA%B7n-t%E1%BB%B1-%C4%91/fboblaiflnpfojmmnenhacobmckefmlh)**: la lógica para saltarse el aviso «Vídeo en pausa».
- **[YouTubeDiscordPresence](https://github.com/XFG16/YouTubeDiscordPresence)**: la extensión de presencia en Discord (MIT).

### Inspiración del tema

Gracias a quienes inspiraron el **«Merge Theme»**:

- **[chengggit](https://github.com/chengggit)**: el *Dynamic Background* ([YouTube-Music-Dynamic-Theme](https://github.com/chengggit/YouTube-Music-Dynamic-Theme)).
- **zobiron**: el concepto *Big Blurry Slow Lyrics for TV*.
- **SKMJi**: el diseño *Luxurious Glass*.
- **[tposejank](https://github.com/tposejank)**: el estilo de letras del [tema Apple Music para Better Lyrics](https://github.com/tposejank/blyrics-am-theme).
- **[WolfTheE](https://github.com/WolfTheE)**: el tema [Better-YTM](https://github.com/WolfTheE/better-ytm).
