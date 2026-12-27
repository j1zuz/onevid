/** Claves y tipos compartidos del tema visual de Onevid (web). */

export const ONEVID_THEME_STORAGE_KEY = "onevid-theme";
export const ONEVID_AMBIENT_STORAGE_KEY = "onevid-ambient-image";

export type OneVidTheme = "default" | "blur";

export const DEFAULT_ONEVID_THEME: OneVidTheme = "default";

export function isOneVidTheme(value: unknown): value is OneVidTheme {
  return value === "default" || value === "blur";
}
