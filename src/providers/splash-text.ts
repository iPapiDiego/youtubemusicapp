// Textos del splash que se muestran antes de cargar i18n. Copia de `splash` en
// en.json y es.json (una prueba comprueba que coincidan).
const EARLY = {
  en: { starting: 'Starting…', loadingLanguage: 'Loading language…' },
  es: { starting: 'Iniciando…', loadingLanguage: 'Cargando idioma…' },
};

export const earlySplashText = (language: string) =>
  language === 'es' ? EARLY.es : EARLY.en;
