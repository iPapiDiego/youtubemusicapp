# PLAN — Rendimiento de Glassy Music en macOS (fase 1)

Planificador: Opus 5.5 (pipeline). Implementación: Sonnet alto. Pruebas: Command Code. Revisión visual: Terra alto (solo si algún cambio toca lo que se ve).
Base: `master` @ `f3b9855` (v4.4.0). No se comitea nada en esta fase sin el visto bueno de Diego.

## 0. Objetivo y límites

- Objetivo: una primera entrega pequeña, verificable en macOS, que (1) deje de abrir DevTools sola, (2) evite trabajo redundante mientras la ventana está oculta o minimizada sin romper PiP, pantalla completa de letras ni audio, y (3) reduzca RAM solo donde el motivo sea demostrable en el código.
- Se conserva la UI y la aceleración gráfica (no se toca `disableHardwareAcceleration`, ni los switches de `src/index.ts:118-174`). Apagar la GPU **no** es una solución aceptada.
- Los arreglos visuales se posponen. Linux va en otra fase (ver §8).
- No se promete ningún ahorro antes de medir. Todas las cifras del informe salen del A/B de §5.
- Fuera de alcance, sin tocar: perfil personal, login, extensiones ajenas (`extensions/nt`, `extensions/ydp`, `better-lyrics-glassy-dev`), `.commandcode/`, changelog, versiones y dependencias.

## 1. Lo que ya existe (no duplicar)

- **Señal única de visibilidad del host**: `src/providers/main-window-visibility.ts` escucha `show/restore/focus/minimize/hide` en el proceso principal y envía `video-surface:host-hidden` al renderer. `src/providers/video-surface-keeper-front.ts` la traduce al atributo `data-video-surface-detached` en `<html>`. Con `backgroundThrottling=false`, `document.hidden` y `visibilitychange` no son fiables, por eso existe esta vía. **Toda pausa nueva por "oculto" debe colgarse de esta señal (IPC o atributo); no se añaden listeners de `visibilitychange` ni nuevos canales IPC.**
- En macOS, cerrar la ventana ya llama a `hideMainWindow` (`src/index.ts:1082-1089`), así que "cerrar" = "oculto" y pasa por la misma señal.
- **Shaders (submódulo `extensions-src/shaders-glassy`, HEAD `eb70553`, publicado en `origin/master`)**: `kawarpManager.ts` ya observa `data-video-surface-detached` (MutationObserver) y para el bucle WebGL y el seguimiento de vídeo; además pausa por IntersectionObserver. Lo que **no** se pausa con esa señal: el bucle rAF de análisis de audio (`contents/lib/audioGraph.ts:231-239`), los `setInterval` de 100 ms de vigilancia de vídeo (`kawarpManager.ts:657`, `fullscreen/fullscreenShaders.ts:198`) y el sondeo de 5 s de `navigationManager.ts:210`.
- `performance-improvement` (plugin propio) ya tiene parches de renderer; no se mezcla con esta fase.

## 2. Diagnóstico de partida (auditoría previa + lectura de código)

1. **DevTools en vista previa**: `initTheme` (`src/index.ts:362-369`) llama a `openDevTools()` cuando `is.dev()`; `is.dev()` usa `electron-is-dev`, que es verdadero en cualquier app sin empaquetar (`pnpm start`, `pnpm dev` y también los tests de Playwright con `NODE_ENV=test`). Abre un webContents/proceso extra de DevTools y lo infla en las mediciones.
2. **`backgroundThrottling=false`** por defecto (`src/config/defaults.ts:115`, `src/index.ts:428`): necesario para el crossfade tipo 1, que avanza con temporizadores JS. Hace que el renderer siga a pleno ritmo de timers estando oculto. **No se cambia el valor por defecto en esta fase.**
3. **Crossfade tipo 2** (`src/plugins/crossfade/handoff.ts:408-469` y backend `index.ts:489-569`): descarga la pista completa (≤ 40 MiB, `MAX_AUDIO_BYTES`), la clona por IPC al renderer, **hace otra copia** con `bytes.slice()` antes de `decodeAudioData`, decodifica la pista entera a PCM float32 y se queda con 90 s de cola + 60 s de cabeza por pista, con caché LRU de 2 pistas.
   - Pico transitorio: bytes IPC + copia `slice` + PCM completo.
   - Persistente: cabeza+cola de hasta 2 pistas, incluida la pista saliente ya terminada hasta que la expulse la siguiente precarga.
4. **Renderer ~575 MiB RSS** en 9 muestras de la vista previa (con picos). Es RSS de un proceso con memoria compartida: **no sirve como huella única ni se suma entre procesos**. Se usará `phys_footprint` por proceso (§5).

## 3. Cambios de la fase 1

### 3.1 Backend (proceso principal)

**B1. DevTools solo bajo demanda**
- Archivo: `src/index.ts` (`initTheme`), más un helper puro nuevo `src/utils/devtools.ts` (p. ej. `shouldAutoOpenDevTools(env)`).
- Comportamiento: no se abren solas en ningún modo. Solo se abren automáticamente si se define `GLASSY_OPEN_DEVTOOLS=1`. Siguen disponibles el menú "Toggle DevTools" (`src/menu.ts:850-865`) y los atajos de `electron-debug` (`showDevTools: false` ya está bien).
- Sin cambios en `splash.ts` (`devTools: is.dev()` solo permite abrirlas, no las abre).
- Documentar la variable en `dev.md` (una línea).

**B2. (Condicionada, solo si la medición la justifica) Throttling dinámico mientras está oculto**
- Idea: en `main-window-visibility.ts`, al pasar a oculto llamar `webContents.setBackgroundThrottling(true)` y al volver, `false`, **solo** si se cumplen todas estas condiciones: no hay ventana auxiliar (PiP `blyrics-pip` o letras en pantalla completa: `hasAuxiliaryWindow()`), el crossfade tipo 1 no está activo y el usuario no ha activado ya el throttling.
- Riesgos: el tipo 1, la captura de vídeo para PiP y que YTM reaccione a `document.hidden`. Por eso entra solo si el A/B (escenario S2) muestra CPU oculta relevante después de B1 y R1/R2, y pasa todas las regresiones de §4. Si no, se pasa a la fase 2. Opus decide tras ver los datos; Sonnet no la implementa por iniciativa propia.

### 3.2 UI / renderer

**R1. Quitar la copia redundante antes de `decodeAudioData`** (`src/plugins/crossfade/handoff.ts:427-429`)
- El `Uint8Array` que llega por IPC ya es una copia propia del renderer y no se reutiliza después. Se crea un helper puro (p. ej. `toDecodableBuffer(bytes)` en `src/plugins/crossfade/decode-buffer.ts`): si `byteOffset === 0` y `byteLength === buffer.byteLength`, devuelve `bytes.buffer` sin copiar; si no, hace `slice`.
- Efecto esperado: un tamaño de archivo menos en el pico transitorio de cada decodificación. La cifra se mide; no se promete.

**R2. Liberar antes los datos de audio que ya no se van a usar** (`handoff.ts`)
- Tras un relevo completado con normalidad, expulsar de `cache` la pista saliente (`from`) cuando sus nodos (`swapSource`) ya están parados. Hoy se queda viva hasta la siguiente precarga.
- Requisito previo: Sonnet documenta en el PR el ciclo de vida de `cache`, `swapSource` e `inSource` (líneas ~570-900 y 1015-1085) y demuestra que nada vuelve a leer `from` tras el relevo, también en el caso de volver atrás de pista. Si no se puede demostrar, R2 se descarta y se informa.
- **No** se cambian `TAIL_SECONDS`, `HEAD_SECONDS`, la frecuencia de muestreo ni el tamaño de la caché: cambiaría cómo suena el crossfade.

**R3. Trabajo del renderer propio mientras está oculto**
- Revisar los bucles propios que siguen vivos con la ventana oculta (`clock` 1 s, vigilantes de 2 s en `crossfade/audio-graph.ts:109` y `smooth-transitions/index.ts:1236`, `video-surface-keeper-front`). Solo se pausan los que sean puramente visuales y midan > 0 en S2, colgados de `data-video-surface-detached`. Los vigilantes de audio y crossfade **no** se tocan.
- Si el perfil de S2 no muestra coste atribuible a código del repo, R3 queda en "sin cambios" y se dice así.

### 3.3 Submódulo de shaders: sin cambios en la fase 1

- No se mueve el gitlink, no se parchea `extensions/bls` (está generado e ignorado) y no se añaden `patches/` grandes.
- Límite: el análisis de audio por rAF, los intervalos de 100 ms y el sondeo de 5 s del submódulo siguen igual. El bucle WebGL ya se pausa con la señal del host.
- **Fase 2 propuesta**: un PR en el repo `shaders-glassy` que haga que `audioGraph`, `startVideoWatcher` y `navigationManager` escuchen el mismo `data-video-surface-detached`, excepto PiP, que conserva su bucle. Una vez publicado, subir el gitlink a ese commit. Solo con el OK de Diego.

## 4. Archivos previstos (fase 1)

- `src/index.ts`: B1.
- `src/utils/devtools.ts` (nuevo) y `src/utils/devtools.test.ts` (nuevo): B1.
- `src/plugins/crossfade/handoff.ts`: R1 y R2.
- `src/plugins/crossfade/decode-buffer.ts` (nuevo) y `decode-buffer.test.ts` (nuevo): R1.
- `tests/index.test.js`: comprobar que no se abren DevTools.
- `dev.md`: una línea sobre `GLASSY_OPEN_DEVTOOLS`.
- Condicionados: `src/providers/main-window-visibility.ts` (B2) y los archivos de plugins de R3, solo si los datos lo justifican.
- Mediciones: scripts y resultados en `.perf/` (ya está en `.gitignore`), nunca dentro de `src/`.

## 5. Medición A/B reproducible (macOS)

- **A** = build de `f3b9855` medida antes de tocar código. **B** = misma build con los cambios. Ambas con `pnpm build && pnpm start` (misma vista previa sin empaquetar). En A, anotar que DevTools está abierto, porque forma parte de lo que se mide.
- **Perfil aislado**: `--user-data-dir` en un directorio temporal de `.perf/`, como `tests/index.test.js`. No se toca el perfil personal ni se inicia sesión. La configuración de la escena (plugins, crossfade tipo 2 en S4) se escribe en ese `config.json` temporal.
- **Sin flags inseguros**: nada de `--no-sandbox`, `--disable-gpu`, `--disable-web-security` ni `sudo powermetrics` en las mediciones de rendimiento. Los flags de los tests de Playwright no se usan aquí.
- **Escena fija**: misma pista pública (`watch?v=<id>` anotado en el informe), página del reproductor con letras y shader visibles, mismo tamaño de ventana, mismo volumen y la máquina en reposo y enchufada. 60 s de calentamiento y luego 10 muestras cada 6 s. Cada escenario se repite 3 veces y se informa la mediana y el rango.
- **Escenarios**: S1 visible reproduciendo · S2 minimizada 2 min reproduciendo · S3 oculta con Cmd+W reproduciendo · S4 transición de crossfade tipo 2 (pico durante la decodificación) · S5 PiP abierto con la ventana principal minimizada (solo regresión) · S6 arranque en frío.
- **Métricas por proceso** (no se suman): se identifica el tipo con `ps -o pid,command` (`--type=renderer|gpu-process|utility`, DevTools aparte) y se mide `footprint -p <pid>` (phys_footprint), `ps -o %cpu,rss` y `top -l`. El RSS solo sirve de referencia. En S6: tiempo hasta `did-finish-load` y hasta que se ve el reproductor.
- **Salida**: `.perf/ab-YYYYMMDD.md` con una fila por escenario, proceso y build, y una conclusión que solo afirma lo que la mediana sostiene.

## 6. Verificación obligatoria

- `pnpm lint`, `pnpm format:check`, `pnpm typecheck` y `pnpm build`. Antes de empezar se guarda el resultado de cada uno en la base; solo cuentan como fallos los errores nuevos.
- Unitarios: `pnpm playwright test src/utils/devtools.test.ts src/plugins/crossfade/decode-buffer.test.ts`.
- Playwright E2E: `pnpm test`. El test de PiP sigue pasando y se añade la comprobación `webContents.isDevToolsOpened() === false` en los dos entornos.
- **Regresiones de audio** (manual en macOS, Command Code las guía): reproducir/pausar/saltar con la ventana visible, minimizada y oculta; crossfade tipo 1 y tipo 2 completos con la ventana minimizada; volver atrás justo después de un relevo de tipo 2 (para R2); controles multimedia del sistema; sin cortes ni silencios.
- **Regresiones visuales**: el shader se pausa al minimizar y vuelve al restaurar; PiP sigue animando con la principal minimizada; las letras a pantalla completa funcionan; no aparece ninguna ventana de DevTools. Terra alto revisa con capturas antes/después solo si B2 o R3 cambian algo visible.
- **Arranque**: S6 no empeora más allá del rango de ruido medido en A.

## 7. Criterios de aceptación

- DevTools no se abre en `pnpm start`, `pnpm dev` ni en los tests, y se abre con el menú, el atajo o `GLASSY_OPEN_DEVTOOLS=1`.
- R1 implementado con unitario. R2 implementado con la prueba de ciclo de vida, o descartado con motivo.
- El A/B de §5 está completo para A y B. Cualquier mejora o empeoramiento se informa con cifras por proceso; si no hay ahorro medible, se dice.
- Lint, formato, tipos y build sin errores nuevos; unitarios y E2E en verde; la lista de regresiones de §6 está revisada.
- `git status`: solo cambian los archivos de §4. El gitlink del submódulo, `extensions/` y `.commandcode/` quedan intactos. Sin commits.

## 8. Fases posteriores

- **Fase 2 (macOS)**: el PR de shaders de §3.3; B2 si quedó pendiente; evaluar un modo "solo audio" estando oculto sin PiP (hoy YTM sigue decodificando vídeo); revisar `TAIL_SECONDS`/`HEAD_SECONDS` con pruebas de escucha.
- **Fase 3 (Linux)**: repetir el A/B en X11 y Wayland. Tener cuidado con la sonda de 1 px de `video-surface-keeper-front` (Wayland) y con `enable-transparent-visuals`.
- **Rust**: solo si el perfil muestra un punto caliente limitado por CPU, en JS propio, aislable tras una frontera estrecha (p. ej. procesado de PCM). La decodificación ya es nativa de Chromium y los bucles actuales son pequeños, así que **hoy no hay un candidato**; se reevalúa con los datos del A/B.

## 9. Riesgos

- El crossfade tipo 1 depende de timers sin throttling: por eso B2 queda condicionada y el valor por defecto no cambia.
- R2 puede romper "volver atrás" o un relevo abortado: por eso exige la prueba de ciclo de vida.
- El ruido de medición en macOS (Spotlight, térmica): de ahí las 3 repeticiones, la mediana y la máquina en reposo.

## 10. Progreso de la fase 1 (Sonnet alto, macOS)

- **B1 hecho**: `src/index.ts` (`initTheme`) solo abre DevTools con `GLASSY_OPEN_DEVTOOLS=1`; sin helper aparte (una comparación de `process.env` y la prueba E2E bastan). Menú y atajos intactos. Línea añadida en `dev.md`. `tests/index.test.js` comprueba `isDevToolsOpened()` en `test` y `production` (cerradas) y con `GLASSY_OPEN_DEVTOOLS=1` (abiertas). Contra el `dist` anterior las dos primeras fallaban, así que la prueba detecta el defecto.
- **R1 hecho**: `src/plugins/crossfade/decode-buffer.ts` (`toDecodableBuffer`) y `decode-buffer.test.ts` (8 casos: vista completa sin copia; vista parcial, con offset o más corta que su buffer se copia solo su rango; SharedArrayBuffer; buffer ya separado; vacío). `handoff.ts` lo usa en lugar de `bytes.slice().buffer`. El canal `audio-data` solo lo consume `handoff.ts`, y `bytes` no se vuelve a leer tras `decodeAudioData`. El ahorro no está medido.
- **R2 descartado**: no se puede demostrar paridad. Tras `ensureCurrent(newVideoId)` en cada cambio de pista, volver atrás lee `from` de la caché (`decode` → acierto sin descarga) y también `hasCopy`/`cachedDuration`. Expulsarla obliga a descargar y decodificar de nuevo hasta 40 MiB en ese caso, y con cola de una sola pista (`from === to`) se expulsaría la pista en curso. El ahorro habría sido solo hasta la siguiente precarga (≤ 45 s antes del final).
- **B2 y R3**: sin iniciar (dependen de datos del A/B de §5, que no se ha ejecutado).
- Verificación: ver el informe del worker. Sin commits.
