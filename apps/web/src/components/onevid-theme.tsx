"use client";

import {
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  DEFAULT_ONEVID_THEME,
  isOneVidTheme,
  ONEVID_AMBIENT_STORAGE_KEY,
  ONEVID_THEME_STORAGE_KEY,
  type OneVidTheme,
} from "@/lib/onevid-theme";

interface OneVidThemeContextValue {
  theme: OneVidTheme;
  setTheme: (theme: OneVidTheme) => void;
  /** URL de la imagen ambiental que se desenfoca detrás (hero/detalle). */
  ambientImage: string | null;
  setAmbientImage: (src: string | null) => void;
}

const OneVidThemeContext = createContext<OneVidThemeContextValue | null>(null);

function applyThemeAttribute(theme: OneVidTheme) {
  if (typeof document === "undefined") {
    return;
  }
  document.documentElement.dataset.onevidTheme = theme;
}

export function OneVidThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<OneVidTheme>(DEFAULT_ONEVID_THEME);
  const [ambientImage, setAmbientImageState] = useState<string | null>(null);
  const ambientRef = useRef<string | null>(null);

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(ONEVID_THEME_STORAGE_KEY);
    } catch {
      /* almacenamiento bloqueado */
    }
    const next = isOneVidTheme(stored)
      ? stored
      : DEFAULT_ONEVID_THEME;
    setThemeState(next);
    applyThemeAttribute(next);

    try {
      const savedAmbient = sessionStorage.getItem(ONEVID_AMBIENT_STORAGE_KEY);
      if (savedAmbient) {
        ambientRef.current = savedAmbient;
        setAmbientImageState(savedAmbient);
      }
    } catch {
      /* almacenamiento bloqueado */
    }

    const onStorage = (event: StorageEvent) => {
      if (event.key !== ONEVID_THEME_STORAGE_KEY) {
        return;
      }
      const value = isOneVidTheme(event.newValue)
        ? event.newValue
        : DEFAULT_ONEVID_THEME;
      setThemeState(value);
      applyThemeAttribute(value);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setTheme = useCallback((next: OneVidTheme) => {
    setThemeState(next);
    applyThemeAttribute(next);
    try {
      localStorage.setItem(ONEVID_THEME_STORAGE_KEY, next);
    } catch {
      /* almacenamiento bloqueado */
    }
  }, []);

  const setAmbientImage = useCallback((src: string | null) => {
    if (ambientRef.current === src) {
      return;
    }
    ambientRef.current = src;
    setAmbientImageState(src);
    try {
      if (src) {
        sessionStorage.setItem(ONEVID_AMBIENT_STORAGE_KEY, src);
      } else {
        sessionStorage.removeItem(ONEVID_AMBIENT_STORAGE_KEY);
      }
    } catch {
      /* almacenamiento bloqueado */
    }
  }, []);

  const value = useMemo(
    () => ({ theme, setTheme, ambientImage, setAmbientImage }),
    [theme, setTheme, ambientImage, setAmbientImage]
  );

  return (
    <OneVidThemeContext.Provider value={value}>
      <OneVidThemeBackdrop />
      {children}
    </OneVidThemeContext.Provider>
  );
}

export function useOneVidTheme(): OneVidThemeContextValue {
  const context = useContext(OneVidThemeContext);
  if (!context) {
    throw new Error(
      "useOneVidTheme must be used inside <OneVidThemeProvider>"
    );
  }
  return context;
}

/**
 * Registra la imagen que debe desenfocarse de fondo (el backdrop del hero o
 * del detalle). No limpia al desmontar: al pasar a Configuración u otra vista
 * se conserva el último arte en la misma pestaña.
 */
export function useSetAmbientImage(src: string | null | undefined) {
  const context = useContext(OneVidThemeContext);
  const setAmbientImage = context?.setAmbientImage;
  useEffect(() => {
    if (!src || !setAmbientImage) {
      return;
    }
    setAmbientImage(src);
  }, [src, setAmbientImage]);
}

function findScrollParent(element: HTMLElement): HTMLElement | Window {
  let node = element.parentElement;
  while (node) {
    const overflowY = getComputedStyle(node).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") {
      return node;
    }
    node = node.parentElement;
  }
  return window;
}

/**
 * Recorta el backdrop ambiental a la zona del hero: mide hasta dónde llega el
 * hero (incluyendo el header que está encima) y desplaza el backdrop con el
 * scroll para que el blur se vaya con el hero. Debajo del hero queda el color
 * normal de fondo (--background). Solo activo en el tema "blur".
 */
export function useAmbientHeroRegion(
  heroRef: RefObject<HTMLElement | null>,
  enabled: boolean
) {
  const context = useContext(OneVidThemeContext);
  const theme = context?.theme;

  useEffect(() => {
    const root = document.documentElement;
    const hero = heroRef.current;
    if (theme !== "blur" || !enabled || !hero) {
      root.style.removeProperty("--onevid-ambient-height");
      root.style.removeProperty("--onevid-ambient-scroll");
      return;
    }

    const scrollParent = findScrollParent(hero);
    const main = hero.closest("main") ?? document.body;

    const update = () => {
      const scrollTop =
        scrollParent === window
          ? window.scrollY
          : (scrollParent as HTMLElement).scrollTop;
      const heroRect = hero.getBoundingClientRect();
      const mainRect = main.getBoundingClientRect();
      // +scrollTop mantiene la altura estable aunque el hero ya se haya
      // desplazado hacia arriba dentro de su contenedor con scroll.
      const height = Math.max(
        0,
        Math.round(heroRect.bottom - mainRect.top + scrollTop)
      );
      root.style.setProperty("--onevid-ambient-height", `${height}px`);
      root.style.setProperty("--onevid-ambient-scroll", `${scrollTop}px`);
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(hero);
    observer.observe(main);
    window.addEventListener("resize", update);
    if (scrollParent === window) {
      window.addEventListener("scroll", update, { passive: true });
    } else {
      (scrollParent as HTMLElement).addEventListener("scroll", update, {
        passive: true,
      });
    }

    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      if (scrollParent === window) {
        window.removeEventListener("scroll", update);
      } else {
        (scrollParent as HTMLElement).removeEventListener("scroll", update);
      }
      root.style.removeProperty("--onevid-ambient-height");
      root.style.removeProperty("--onevid-ambient-scroll");
    };
  }, [theme, enabled, heroRef]);
}

/**
 * Capa fija detrás del contenido. Solo se muestra con data-onevid-theme="blur"
 * y únicamente en la franja superior que ocupa el hero (ver
 * useAmbientHeroRegion): el resto de la página usa el fondo normal.
 */
export function OneVidThemeBackdrop() {
  const { ambientImage } = useOneVidTheme();

  return (
    <div
      aria-hidden="true"
      className="onevid-theme-backdrop pointer-events-none fixed inset-0 -z-10 overflow-hidden"
      data-onevid-theme-backdrop
    >
      {ambientImage ? (
        <div
          className="absolute -inset-16 bg-cover bg-center opacity-90 brightness-110 blur-3xl saturate-150"
          style={{ backgroundImage: `url(${JSON.stringify(ambientImage)})` }}
        />
      ) : (
        <div className="onevid-theme-backdrop-fallback absolute -inset-16 opacity-90 brightness-110 blur-3xl saturate-150" />
      )}
    </div>
  );
}
