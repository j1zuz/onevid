import type { SupportedLanguage } from "@/lib/languages";

type Messages = Record<string, string>;

// Cada idioma se separa en su propio chunk: el layout manda el idioma activo
// ya resuelto desde el servidor y el resto solo se descarga al cambiarlo.
const loaders: Record<
  SupportedLanguage,
  () => Promise<{ default: Messages }>
> = {
  "es-419": () => import("../../locales/es-419/translation.json"),
  "es-ES": () => import("../../locales/es-ES/translation.json"),
  "en-US": () => import("../../locales/en-US/translation.json"),
  "fr-FR": () => import("../../locales/fr-FR/translation.json"),
  "de-DE": () => import("../../locales/de-DE/translation.json"),
  "hi-IN": () => import("../../locales/hi-IN/translation.json"),
  "id-ID": () => import("../../locales/id-ID/translation.json"),
  "it-IT": () => import("../../locales/it-IT/translation.json"),
  "ja-JP": () => import("../../locales/ja-JP/translation.json"),
  "ko-KR": () => import("../../locales/ko-KR/translation.json"),
  "pt-BR": () => import("../../locales/pt-BR/translation.json"),
  "nl-NL": () => import("../../locales/nl-NL/translation.json"),
  "ru-RU": () => import("../../locales/ru-RU/translation.json"),
  "tr-TR": () => import("../../locales/tr-TR/translation.json"),
};

const cache = new Map<SupportedLanguage, Messages>();

export async function loadLocaleMessages(
  locale: SupportedLanguage
): Promise<Messages> {
  const cached = cache.get(locale);
  if (cached) {
    return cached;
  }
  const defaultLoader = loaders["es-419"];
  const [current, fallback] = await Promise.all([
    loaders[locale](),
    locale === "es-419" ? Promise.resolve({ default: {} as Messages }) : defaultLoader(),
  ]);
  const merged = {
    ...(fallback.default ?? {}),
    ...(current.default ?? {}),
  };
  cache.set(locale, merged);
  return merged;
}
