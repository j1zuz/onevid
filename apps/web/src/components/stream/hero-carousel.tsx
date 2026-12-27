"use client";

import { cn } from "@workspace/ui/lib/utils";
import { AppLink } from "@/components/app-link";
import { PlayIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSetAmbientImage } from "@/components/onevid-theme";
import { useTranslation } from "@/lib/onevid-i18n-context";
import { getTmdbLogo } from "@/lib/tmdb-logo-client";
import { tmdbImage, type MediaMeta } from "@/lib/tmdb";

const AUTOPLAY_MS = 5000;
// Backdrop a resolución original (2560x1440): se cachea en el proxy/edge y el
// Service Worker, así que se ve nítido a pantalla completa sin capa extra.
const HERO_IMAGE_SIZE = "original" as const;

/**
 * Hero destacado arriba de /home, igual en espíritu al carrusel de la app
 * móvil (apps/mobile/src/components/home/hero-carousel.tsx): mismo origen de
 * datos (trending película/serie intercalados) y misma idea de logo del
 * título sobre el backdrop. Sin animación de fundido entre diapositivas por
 * ahora (corte directo) para no depender de que una animación JS termine de
 * aplicarse para que la imagen sea visible.
 */
export function HeroCarousel({ items }: { items: MediaMeta[] }) {
  const { t: rawT } = useTranslation();
  const t = (key: string) => rawT(key as never);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  // Pausa temporal tras tocar/enfocar: evita que el carrusel cambie de slide
  // justo entre pointerdown y click (perdiendo el toque) y da tiempo a que el
  // router haga la navegación sin reemplazar el DOM bajo el dedo.
  const [interactionPaused, setInteractionPaused] = useState(false);
  const interactionPausedRef = useRef(false);
  const interactionTimerRef = useRef<number | null>(null);
  const heroImgRef = useRef<HTMLImageElement | null>(null);
  const [logoByKey, setLogoByKey] = useState<Record<string, string | null>>(
    {}
  );

  const active = items[index];
  const activeKey = active ? `${active.type}:${active.id}` : null;
  // El tema Blur desenfoca el arte del slide activo detrás de toda la app.
  useSetAmbientImage(
    active
      ? tmdbImage(active.background ?? active.poster, HERO_IMAGE_SIZE)
      : null
  );

  const pauseAfterInteraction = () => {
    // Ref síncrono: aunque el timer del carrusel ya esté en la cola, no avanza
    // el slide entre pointerdown y click.
    interactionPausedRef.current = true;
    setInteractionPaused(true);
    if (interactionTimerRef.current !== null) {
      window.clearTimeout(interactionTimerRef.current);
    }
    interactionTimerRef.current = window.setTimeout(() => {
      interactionPausedRef.current = false;
      setInteractionPaused(false);
      interactionTimerRef.current = null;
    }, AUTOPLAY_MS);
  };

  useEffect(
    () => () => {
      if (interactionTimerRef.current !== null) {
        window.clearTimeout(interactionTimerRef.current);
      }
    },
    []
  );

  useEffect(() => {
    if (paused || interactionPaused || items.length <= 1) {
      return;
    }
    const id = setInterval(() => {
      if (interactionPausedRef.current) {
        return;
      }
      setIndex((i) => (i + 1) % items.length);
    }, AUTOPLAY_MS);
    return () => clearInterval(id);
  }, [paused, interactionPaused, items.length]);

  // Precarga el backdrop/póster del siguiente slide en tiempo idle para que el
  // cambio de slide no deje el hero en blanco esperando a TMDB.
  useEffect(() => {
    if (!active || items.length <= 1 || typeof window === "undefined") {
      return;
    }
    const next = items[(index + 1) % items.length];
    if (!next) {
      return;
    }
    const timer = window.setTimeout(() => {
      const candidates = [
        tmdbImage(next.background ?? next.poster, HERO_IMAGE_SIZE),
        tmdbImage(next.poster ?? next.background, "w780"),
      ];
      for (const src of candidates) {
        if (!src) {
          continue;
        }
        const preload = new Image();
        preload.decoding = "async";
        preload.src = src;
      }
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [active, index, items]);

  // Al cambiar de slide se limpia el flag de fallback de la imagen anterior.
  useEffect(() => {
    const img = heroImgRef.current;
    if (img) {
      delete img.dataset.fallback;
    }
  }, [activeKey]);

  // Logo tipográfico del título activo (si TMDB tiene uno), pedido bajo
  // demanda y cacheado por slide para no repetir el fetch al volver a pasar
  // por la misma diapositiva.
  useEffect(() => {
    if (!(active && activeKey) || activeKey in logoByKey) {
      return;
    }
    let cancelled = false;
    getTmdbLogo(active.type, active.id)
      .then((data) => {
        if (!cancelled) {
          setLogoByKey((prev) => ({ ...prev, [activeKey]: data }));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLogoByKey((prev) => ({ ...prev, [activeKey]: null }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [active, activeKey, logoByKey]);

  if (!active) {
    return null;
  }

  const activeLogo = activeKey ? logoByKey[activeKey] : null;
  const art = tmdbImage(active.background ?? active.poster, HERO_IMAGE_SIZE);
  // En móvil el hero pasa a formato póster vertical (más alto que ancho) usando
  // el póster en vez del backdrop, que recortado a 16:9 se veía diminuto.
  // 4:5 es vertical pero sin llegar a la altura completa de un póster 2:3.
  const posterArt = tmdbImage(
    active.poster ?? active.background,
    "w780" as const
  );

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hover only pauses the carousel; all navigation stays keyboard accessible.
    <section
      // min-h además de aspect-ratio: red de seguridad para que la sección
      // nunca quede en 0 de alto si el aspect-ratio no llega a calcularse
      // dentro del contenedor flex-col que la envuelve. En móvil no hay
      // aspect-ratio en la sección: el alto lo marca el póster.
      className="onevid-hero relative mb-2 w-full overflow-hidden rounded-(--radius) border border-border/70 bg-muted/40"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onPointerDown={pauseAfterInteraction}
      onFocus={pauseAfterInteraction}
    >
      <AppLink
        className="group relative block aspect-4/5 w-full md:aspect-21/9 md:min-h-96"
        data-dpad-focusable
        data-dpad-no-hover
        href={`/home/detail/${active.type}/${encodeURIComponent(active.id)}`}
      >
        <div className="absolute inset-0">
          {/* Sin motion/react para esto: la imagen siempre visible de
              entrada (opacity-100 fijo), sin depender de que una animación
              JS termine de aplicarse para que se vea algo. El `key` sigue
              forzando un elemento nuevo por diapositiva. Al usar <picture>
              el navegador descarga solo la variante que toca: póster en
              móvil y backdrop en escritorio. */}
          <picture>
            <source media="(max-width: 767px)" srcSet={posterArt} />
            <img
              alt={active.name}
              // object-top en vez de center: los backdrops de TMDB suelen tener
              // la cara/sujeto principal arriba, y con "center" el recorte a
              // 16:9/21:9 se la comía por igual arriba y abajo. En móvil el
              // póster ya viene encuadrado, así que se centra.
              className="absolute inset-0 h-full w-full object-cover object-center transition-[filter] duration-200 group-hover:brightness-125 md:object-top"
              // El backdrop del hero es el elemento LCP de /home: se descarga con
              // prioridad alta para que gane la carrera a las carátulas (lazy) y
              // demás recursos.
              decoding="async"
              fetchPriority="high"
              // Sin `key`: cambiar `src` en el mismo <img> mantiene el DOM
              // estable (el toque no se pierde si el carrusel avanza) y el
              // navegador conserva el fotograma anterior hasta cargar el nuevo.
              loading="eager"
              onError={(event) => {
                const img = event.currentTarget;
                if (posterArt && img.dataset.fallback !== "1") {
                  img.dataset.fallback = "1";
                  img.src = posterArt;
                }
              }}
              ref={heroImgRef}
              src={art}
            />
          </picture>

          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 bg-linear-to-t from-background via-background/10 to-transparent"
          />

          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center gap-3 p-5 pb-8 text-center md:items-start md:p-10 md:text-left">
            {/* En móvil solo queda el póster y el botón: el logo y la sinopsis
                se ocultan para no duplicar el arte del póster. */}
            <div className="hidden flex-col items-center gap-3 md:flex md:items-start">
              {activeLogo ? (
                // biome-ignore lint/performance/noImgElement: external CDN logo
                <img
                  alt={active.name}
                  className="max-h-14 max-w-64 object-contain drop-shadow-lg md:max-h-24 md:max-w-96"
                  src={activeLogo}
                />
              ) : (
                <h2 className="max-w-lg font-bold text-white text-xl drop-shadow-lg md:text-4xl">
                  {active.name}
                </h2>
              )}
              {active.description && (
                <p className="line-clamp-2 max-w-lg text-sm text-white/90 drop-shadow-lg md:line-clamp-3 md:text-base">
                  {active.description}
                </p>
              )}
            </div>
            <span className="btn-primary pointer-events-auto inline-flex items-center gap-1.5 rounded-4xl px-4 py-2 font-medium text-sm">
              <PlayIcon className="size-4 fill-current" />
              {t("Reproducir")}
            </span>
          </div>
        </div>
      </AppLink>

      {items.length > 1 && (
        <div className="absolute inset-x-0 bottom-3 z-10 flex justify-center gap-1.5">
          {items.map((item, i) => (
            <button
              aria-label={item.name}
              className={cn(
                "h-1.5 rounded-full transition-all",
                i === index ? "w-6 bg-primary" : "w-1.5 bg-white/40"
              )}
              data-dpad-focusable
              key={`${item.type}-${item.id}`}
              onClick={() => setIndex(i)}
              type="button"
            />
          ))}
        </div>
      )}
    </section>
  );
}
