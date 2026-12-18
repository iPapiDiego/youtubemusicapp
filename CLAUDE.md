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
- Seguridad: navegación, IPC y permisos pasan por `src/security/` (`policy.ts`, `main-ipc.ts`, `renderer-bridge.ts`). Canales nuevos del renderer se añaden a la allowlist.
- Nunca leer ni pasar `.env`, claves, tokens ni el perfil real de Diego. Pruebas con Electron: perfil temporal, sin login, sin `--no-sandbox`/`--disable-gpu`/`--disable-web-security`.
