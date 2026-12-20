/*
 * Script de mundo principal que poda los anuncios de las respuestas JSON de
 * YouTube Music (see #1478).
 *
 * El podado vive dentro del propio script: antes se exponía con
 * `contextBridge.exposeInMainWorld('_pruner', …)` y cada `JSON.parse` y cada
 * `Response.json()` de la página copiaba el JSON entero entre mundos (dos
 * veces). Aquí se muta el objeto en el sitio, sin cruzar el bridge.
 */

/** Claves que se borran en la raíz y dentro de `playerResponse` / `ytInitialPlayerResponse`. */
export const PRUNED_KEYS = ['playerAds', 'adPlacements', 'adSlots'] as const;

/** Contenedores anidados en los que también se borran `PRUNED_KEYS`. */
export const PRUNED_NESTED_CONTAINERS = [
  'playerResponse',
  'ytInitialPlayerResponse',
] as const;

export const PRUNER_SCRIPT = `(() => {
  const prune = (o) => {
    if (o === null || typeof o !== 'object') return o;
    delete o.playerAds;
    delete o.adPlacements;
    delete o.adSlots;
    if (o.playerResponse) {
      delete o.playerResponse.playerAds;
      delete o.playerResponse.adPlacements;
      delete o.playerResponse.adSlots;
    }
    if (o.ytInitialPlayerResponse) {
      delete o.ytInitialPlayerResponse.playerAds;
      delete o.ytInitialPlayerResponse.adPlacements;
      delete o.ytInitialPlayerResponse.adSlots;
    }
    return o;
  };
  JSON.parse = new Proxy(JSON.parse, {
    apply() {
      return prune(Reflect.apply(...arguments));
    },
  });
  Response.prototype.json = new Proxy(Response.prototype.json, {
    apply() {
      return Reflect.apply(...arguments).then((o) => prune(o));
    },
  });
})(); 0`;
