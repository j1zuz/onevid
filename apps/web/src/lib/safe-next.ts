/**
 * Ruta interna a la que volver después del login (`?next=`).
 *
 * Solo acepta paths del mismo origen: rechaza caracteres de control (los
 * navegadores eliminan tabs/saltos de línea al parsear URLs y `/\t/host`
 * acabaría siendo `//host`), `//host`, barras invertidas y `/login` (bucle de
 * redirección). Cualquier otra cosa vuelve al inicio.
 */
const CALLBACK_PARSER_ORIGIN = "https://onevid.invalid";
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f-\u009f]/;

export function safeNextPath(next: string | undefined): string {
  if (
    !next ||
    !next.startsWith("/") ||
    next.startsWith("//") ||
    next.includes("\\") ||
    CONTROL_CHARACTER_PATTERN.test(next)
  ) {
    return "/home";
  }
  try {
    const url = new URL(next, CALLBACK_PARSER_ORIGIN);
    if (url.origin !== CALLBACK_PARSER_ORIGIN) {
      return "/home";
    }
    const target = `${url.pathname}${url.search}${url.hash}`;
    if (
      !target.startsWith("/") ||
      target.startsWith("//") ||
      target.startsWith("/login")
    ) {
      return "/home";
    }
    return target;
  } catch {
    return "/home";
  }
}
