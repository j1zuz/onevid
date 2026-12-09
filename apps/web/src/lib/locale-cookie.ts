import type { SupportedLanguage } from "@/lib/languages";

export const NEXT_LOCALE_COOKIE = "NEXT_LOCALE";
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

/**
 * Persiste el idioma elegido en la cookie que leen los Server Components
 * (catálogo TMDB, textos del servidor). Va aparte del estado del provider de
 * i18n, que solo cambia el cliente.
 */
export function persistLocaleCookie(locale: SupportedLanguage): void {
  if (typeof document === "undefined") {
    return;
  }
  // biome-ignore lint/suspicious/noDocumentCookie: setting the locale cookie is intentional
  document.cookie = `${NEXT_LOCALE_COOKIE}=${locale}; path=/; max-age=${ONE_YEAR_SECONDS}; samesite=lax`;
}
