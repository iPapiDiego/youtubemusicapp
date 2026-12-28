/**
 * Deja una URL de proxy apta para el log: sin usuario ni contraseña. Si no se
 * puede analizar con seguridad, no devuelve nada del valor.
 */
export const redactProxyUrl = (value: string): string => {
  const url = URL.parse(value.trim());
  // Sin host, o con una '@' fuera de la autoridad, las credenciales pueden
  // haber quedado en otra parte de la URL.
  if (!url?.host || `${url.pathname}${url.search}${url.hash}`.includes('@')) {
    return '<oculto>';
  }
  return `${url.protocol}//${url.host}`;
};
