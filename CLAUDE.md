# Glassy Music — instrucciones para agentes

> Este archivo tiene un espejo idéntico: `CLAUDE.md` ↔ `AGENTS.md`. Si cambias uno, cambia el otro igual.

## Grafo de código (codebase-memory-mcp) — obligatorio
- Proyecto en el índice: `Users-diego-Documents-Testers-youtubemusicapp` (root = `/Users/diego/Documents/Testers/youtubemusicapp`).
- Al empezar: `list_projects` e `index_status`. Si no está indexado o está desactualizado: `index_repository` (modo full, `async: true`, y consulta con `status: true`).
- Para buscar archivos, leer código y entender estructura usa primero `search_graph`, `search_code`, `get_code_snippet`, `trace_path` y `get_architecture`. grep, sed y cat solo para literales, archivos que no son código o los huecos que reporte `check_index_coverage`.
- Antes de editar un símbolo: `trace_path(direction="both")`. Una vez por tarea: `check_index_coverage` sobre los archivos en los que te basas.
- Mantén el índice al día: tras cada cambio de código, commit, merge o cambio de rama, reindexa (`index_repository` async) o confirma con `index_status` que el vigilante lo refrescó. Antes de cada commit: `detect_changes()`.
- Si tu sesión no tiene el MCP, dilo en tu reporte y trabaja con lectura directa.

## Reglas del proyecto
- La UI no se cambia: Diego la quiere tal cual. Toda mejora debe verse idéntica (comparar con `.perf/visual-baseline/`). Excepciones aprobadas: carátula en vez de videoclip y fondo animado a partir de la carátula.
- No apagar la GPU ni los switches de aceleración de `src/index.ts`.
- Pruebas existentes intocables: no se modifican ni borran para que pasen; si una parece mal, se reporta.
- Comandos (pnpm no está en PATH: `npx --yes pnpm@12.29.0 <script>`): `build` (ejecuta `sync:extensions`), `typecheck`, `lint`, `test` (Playwright), E2E clave `playwright test tests/index.test.js`.
- OJO: `build` hace `git submodule update --init` y devuelve `extensions-src/*` al gitlink registrado. Antes de compilar con cambios en un submódulo, haz commit en su rama y commit del gitlink en la raíz.
- Submódulos: `extensions-src/shaders-glassy` (fondo Kawarp) y `extensions-src/better-lyrics-glassy-dev` (letras); se compilan a `extensions/bls` y `extensions/bl-dev`.
- `extensions/nt` (NonStop) es local y no se versiona: está ignorado en `.gitignore` y no se añade al repo.
- Señal única de ventana oculta: `src/providers/main-window-visibility.ts` → `data-video-surface-detached` en `<html>`. Toda pausa por «oculto» cuelga de ahí. El `<video>` lleva el audio: nunca se pausa, mutea ni vacía.
- Código remoto de YouTube (n y sig): nunca en el proceso principal; corre en la ventana aislada de `src/plugins/utils/main/decipher-window.ts` (sandbox, sin red, sesión en memoria, único sitio de `Platform.shim.eval`) y el PoToken en la ventana compartida de `src/plugins/crossfade/po-token.ts`.
- Seguridad: navegación, IPC y permisos pasan por `src/security/` (`policy.ts`, `main-ipc.ts`, `renderer-bridge.ts`). Canales nuevos del renderer se añaden a la allowlist.
- API local (`src/plugins/api-server`, apagada por defecto): `createOriginGuard` va antes que toda ruta, también `/ws`, `/doc` y `/swagger`; solo admite peticiones sin `Origin`, de este equipo, del mismo `Host` o listadas en `allowedOrigins` (solo en el archivo de configuración), y en loopback exige `Host` de loopback. Autorizar un cliente nuevo abre un único aviso a la vez, con 30 s de espera tras denegar.
- Nunca leer ni pasar `.env`, claves, tokens ni el perfil real de Diego. Pruebas con Electron: perfil temporal, sin login, sin `--no-sandbox`/`--disable-gpu`/`--disable-web-security`.

## Git
- Commits directos a `main` (raíz), `perf-render` (`extensions-src/shaders-glassy`) y `perf-lyrics` (`extensions-src/better-lyrics-glassy-dev`): sin ramas nuevas; las ramas ya integradas se borran.
- Push sin `--force`: primero el submódulo (`git -C extensions-src/<sub> push origin <rama>`) y después `git push origin main`. Si no es fast-forward, se para y se reporta.

## Plataformas y empaquetado
- Objetivo: macOS (arm64 y x64) y Linux (x64). Windows queda aplazado.
- CI (`.github/workflows/build.yml`): en `main` (push y `workflow_dispatch`) hace typecheck, build y empaquetado con `electron-builder -p never` (macOS: dmg x64/arm64; Ubuntu: AppImage, deb, rpm y tar.gz x64) y sube artefactos de `./pack`; no publica releases. En push de tag `v*` el job `release` publica una GitHub Release (no draft) con `gh release create` y `contents: write`.
- Nombres fijos de las releases (`electron-builder.yml`, `artifactName` por target): `YouTube-Music-arm64.dmg`, `YouTube-Music-x64.dmg`, `YouTube-Music-amd64.deb`, `YouTube-Music-x86_64.rpm`, `YouTube-Music-x86_64.AppImage`, `YouTube-Music-linux-x64.tar.gz`, más `latest-mac.yml` y `latest-linux.yml` para electron-updater.
- Script de instalación Linux: `scripts/install-linux.sh` (x86_64; `--appimage` fuerza AppImage; `apt` → .deb, `dnf`/`zypper` → .rpm, resto → AppImage en `~/Applications` con entrada `.desktop`); descarga de `releases/latest/download/<nombre fijo>` y usa `sudo` solo para el gestor de paquetes. Si ya está instalado, reutiliza el mismo formato (`dpkg -s`/`rpm -q` del paquete `glassy-music-nankill`, o la AppImage) y compara con `tag_name` de la API de releases (si la API falla, reinstala); `--update` (alias, también sin opciones) y `--force`. En AppImage guarda la versión en `~/.local/share/youtube-music/appimage-version` y reemplaza con `mv` atómico. Deja `~/.local/bin/youtube-music-update` (one-liner con `--update`).
- Enlaces `youtubemusic://` (`src/providers/protocol-link.ts`, `protocols` en `electron-builder.yml`): macOS por `open-url`, Linux por `argv`/`second-instance`; se entregan al estar listo el reproductor y solo aceptan los comandos de `getSongControls`.
- `install-linux.sh` verifica el sha512 del deb, rpm o AppImage contra `latest-linux.yml` antes de instalar (si no coincide, falla) y registra el esquema de la AppImage con `xdg-mime`.
- Script de actualización macOS: `scripts/update-mac.sh` (arm64 → `YouTube-Music-arm64.dmg`, x64 → `YouTube-Music-x64.dmg`); compara `CFBundleShortVersionString` de `/Applications/YouTube Music.app` con `tag_name` de la API de releases (si la API falla, reinstala), cierra la app con `osascript` (espera hasta 20 s), monta el dmg con `hdiutil attach -nobrowse -readonly`, copia con `ditto` a una ruta temporal y la cambia por la anterior, y quita la cuarentena (la app no está firmada); `sudo` solo si `/Applications` no es escribible; `--update` y `--force`. Deja `~/.local/bin/youtube-music-update` (one-liner a `update-mac.sh`). En Linux, `--force` reinstala la misma versión (`apt-get install --reinstall`, `dnf reinstall`, `zypper install --force`).
- Auto-actualizador (`src/updater/`): `publish` apunta a `iPapiDiego/youtubemusicapp`; sin diálogos nativos: si hay versión nueva, el menú muestra «Acerca de • Actualización disponible» y la ventana About tiene un botón (Buscar actualizaciones → Actualizar a X → progreso → Reiniciar para instalar; Reintentar si falla) y el interruptor «Actualización automática» (`options.autoInstallUpdates`, apagado por defecto). Al arrancar busca en silencio salvo con `options.autoUpdates = false`; al abrir About siempre busca. Automática: descarga sola e instala al cerrar sin reabrir (en deb/rpm descarga pero nunca instala al cerrar, pide contraseña). macOS verifica el sha512 y restaura la app anterior si falla el cambio. Si la instalación no se puede reemplazar (tar.gz, `/Applications` no escribible, ejecutada desde el dmg o con App Translocation), el botón abre la release. Solo la ventana About usa los canales `updater:*`. Las novedades salen de `changelog.json` de este repo.
- Scripts de `package.json`: `dist:mac` (dmg x64), `dist:mac:arm64` (dmg arm64), `dist:linux` (AppImage, deb, rpm y tar.gz), `dist:linux:deb-arm64` y `dist:linux:rpm-arm64`.
- `appId` no se toca (`glassy-music-nankill`). `StartupWMClass` es `glassymusic.nankill`, igual que `app.setName` y el switch `--class` de Linux en `src/index.ts` y `desktopName` en `package.json`.

## Caché y fondo
- Plugin `src/plugins/page-cache`: solo cachea `POST /youtubei/v1/browse` sin `continuation`, por cuenta (`DATASYNC_ID`), 1 GB con LRU, 30 días desde el último uso, con purga gradual en reposo y stale-while-revalidate; cuerpos de petición gzip/deflate. Audio nunca se cachea.
- Opción `options.diskCacheSizeMB`: 512–10240 MB, defecto 1024; aplica al reiniciar (`--disk-cache-size`).
- Fondo Kawarp: un Kawarp por vista (`player`, `homepage`, `search`); las vistas inactivas se PAUSAN, no se destruyen. `data-bls-browse-kawarp` en `<html>` lleva los tokens de las vistas activas. `isPlaying` usa el medio activo conectado. Debounce de 60 ms para canción y 300 ms para navegación; al abrir o cerrar el reproductor la actualización es inmediata. El fundido de 1500 ms es parte del aspecto: no se quita.

## Música local y FFmpeg propio
- Plugin `src/plugins/local-music` (activado por defecto): página y barra dentro de la ventana principal, con `<audio>` propio; al reproducir lo local se pausa YouTube con la pausa normal y viceversa. No mutea ni vacía el `<video>`.
- Audio y carátulas van por el esquema `glassy-local` (`track/<id>`, `cover/<id>`). El renderer solo recibe ids opacos aleatorios, nunca rutas; el proceso principal los resuelve dentro de las carpetas elegidas (solo lectura, sin seguir enlaces). Los canales `local-music:*` van en la allowlist.
- Ningún título, artista, ruta ni carátula local sale a internet, con dos excepciones: (1) Discord recibe título, artista y álbum mientras su opción `showLocalTags` esté activa (encendida por defecto); (2) con `showLocalTags` y `showLocalCover` (encendida por defecto), solo título y artista van a Apple (iTunes Search API) para buscar la carátula (`src/plugins/discord/cover-search.ts`: caché con hashes, coincidencia estricta). Letras, Last.fm, historial y API local no reciben nada.
- Listas por carpeta: cada carpeta es una lista con su portada (`lists.ts`, `nesting.ts`, canal `local-music:lists`).
- WMA, ALAC, AIFF y APE: FFmpeg propio mínimo, solo audio, LGPL v2.1+ y sin red, en proceso aparte (`decoder.ts`: entrada y salida por descriptor, WAV temporal acotado que se borra).
- `scripts/build-ffmpeg.sh <mac|linux> <arm64|x64>...` verifica el sha256 de las fuentes oficiales y deja binario, licencia y `BUILD.txt` en `vendor/ffmpeg/<os>-<arch>` (ignorado por git). `FFMPEG_TARBALL` usa fuentes ya descargadas. Al cambiar de versión se comprueba la firma `.asc` antes de cambiar el sha256.
- `tooling/check-ffmpeg.mjs` (arquitectura, sin GPL/nonfree, decodificadores, protocolos) corre al compilar y en `afterPack`: macOS y Linux x64 no se empaquetan sin él. Linux arm64 sale sin FFmpeg.
- Empaquetada, la app solo usa su FFmpeg (`Resources/ffmpeg`); `GLASSY_FFMPEG_PATH` vale solo en desarrollo.

## Pruebas y perfiles
- Los tests de los submódulos se corren dentro de cada submódulo (`npm test` y `npx tsc --noEmit` en `extensions-src/shaders-glassy`; `npm run typecheck` en `better-lyrics-glassy-dev`); el runner raíz los ignora (`testIgnore: extensions-src/**`). El harness de medición está en `.perf/` (ignorado por git). NonStop (`extensions/nt`) no está en CI.
- Perfil de pruebas con cuenta: `~/Documents/Testers/glassy-perfil-pruebas`, solo con OK de Diego y en solo lectura (sin likes, playlists ni suscripciones); nunca leer ni guardar cookies, tokens ni cuerpos de respuesta. El perfil diario de Diego nunca.
