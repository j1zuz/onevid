"use client";

import type { TFunction } from "i18next";
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { translateMessage } from "@/lib/i18n-utils";
import { loadLocaleMessages } from "@/lib/locale-messages";
import { DEFAULT_LANGUAGE, type SupportedLanguage } from "@/lib/languages";

interface OnevidI18nContextValue {
  language: SupportedLanguage;
  setLanguage: (lang: SupportedLanguage) => Promise<void>;
  t: TFunction;
}

const OnevidI18nContext = createContext<OnevidI18nContextValue | null>(null);

type Messages = Record<string, string>;

function makeSyncT(messages: Messages): TFunction {
  return ((key: string, opts?: unknown) =>
    translateMessage(messages, messages, key, opts)) as unknown as TFunction;
}

interface OnevidI18nProviderProps {
  children: ReactNode;
  initialLocale?: SupportedLanguage;
  /**
   * Diccionario del idioma activo, resuelto en el servidor (layout). Evita
   * mandar los 14 idiomas completos al cliente y cargar i18next en la carga
   * inicial; los demás idiomas se piden bajo demanda al cambiarlos.
   */
  initialMessages?: Messages;
}

export function OnevidI18nProvider({
  children,
  initialLocale = DEFAULT_LANGUAGE,
  initialMessages,
}: OnevidI18nProviderProps) {
  const [language, setLanguageState] = useState<SupportedLanguage>(initialLocale);
  const [messages, setMessages] = useState<Messages>(initialMessages ?? {});

  // El servidor puede re-renderizar tras un cambio de idioma (router.refresh):
  // adopta el nuevo diccionario solo cuando cambia el prop `initialLocale`
  // (no cuando `setLanguage` local ya avanzó antes del refresh).
  const previousInitialLocale = useRef(initialLocale);
  useEffect(() => {
    if (previousInitialLocale.current === initialLocale) {
      return;
    }
    previousInitialLocale.current = initialLocale;
    if (initialMessages) {
      setMessages(initialMessages);
      setLanguageState(initialLocale);
    }
  }, [initialLocale, initialMessages]);

  const setLanguage = useCallback(async (lang: SupportedLanguage) => {
    const nextMessages = await loadLocaleMessages(lang);
    setMessages(nextMessages);
    setLanguageState(lang);
  }, []);

  const t = useMemo(() => makeSyncT(messages), [messages]);

  useEffect(() => {
    if (initialMessages) {
      return;
    }
    let cancelled = false;
    loadLocaleMessages(initialLocale)
      .then((loaded) => {
        if (!cancelled) {
          setMessages(loaded);
        }
      })
      .catch(() => {
        /* sin diccionario: las claves se muestran tal cual */
      });
    return () => {
      cancelled = true;
    };
  }, [initialLocale, initialMessages]);

  const value = useMemo(
    () => ({ t, language, setLanguage }),
    [t, language, setLanguage]
  );

  return (
    <OnevidI18nContext.Provider value={value}>
      {children}
    </OnevidI18nContext.Provider>
  );
}

export function useTranslation(): OnevidI18nContextValue {
  const ctx = use(OnevidI18nContext);
  if (!ctx) {
    throw new Error("useTranslation must be used inside <OnevidI18nProvider>");
  }
  return ctx;
}
