/**
 * Decide si un `did-fail-load` debe sustituir la ventana por la pantalla de
 * error.
 */
export const shouldShowLoadError = (
  errorCode: number,
  validatedURL: string,
  isMainFrame: boolean,
): boolean =>
  isMainFrame &&
  // -3 is a false positive
  errorCode !== -3 &&
  // Workaround for #2435
  !URL.parse(validatedURL)?.hostname?.includes('doubleclick.net');
