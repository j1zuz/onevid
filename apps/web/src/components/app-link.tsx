"use client";

import { TransitionLink } from "glimm/next";
import { useRouter } from "next/navigation";
import {
  type ComponentProps,
  type FocusEvent,
  type PointerEvent,
  useCallback,
  useRef,
} from "react";

type TransitionLinkProps = ComponentProps<typeof TransitionLink>;

/**
 * Enlace de navegación con prefetch bajo intención.
 *
 * `TransitionLink` (Next `<Link>`) prefetchea por defecto todos los enlaces
 * visibles en cuanto entran en el viewport. En /home eso dispara una decena de
 * peticiones RSC (pestañas, hero, filas, "Ver todo") y decenas de chunks en la
 * carga inicial, compitiendo con el hero y la hidratación. Aquí desactivamos
 * ese prefetch automático y solo lo pedimos cuando el usuario muestra intención
 * real (hover con puntero, foco de teclado o pointerdown en táctil).
 */
export function AppLink({
  href,
  prefetch = false,
  onPointerEnter,
  onFocus,
  onPointerDown,
  ...props
}: TransitionLinkProps) {
  const router = useRouter();
  const requested = useRef(false);

  const prefetchOnIntent = useCallback(() => {
    if (prefetch === true || requested.current || typeof href !== "string") {
      return;
    }
    requested.current = true;
    try {
      const url = new URL(href, window.location.href);
      if (url.origin !== window.location.origin) {
        return;
      }
      if (
        url.pathname === window.location.pathname &&
        url.search === window.location.search
      ) {
        return;
      }
      router.prefetch(href);
    } catch {
      /* href inválido: Next lo manejará al hacer click */
    }
  }, [href, prefetch, router]);

  return (
    <TransitionLink
      href={href}
      prefetch={prefetch}
      onPointerEnter={(event: PointerEvent<HTMLAnchorElement>) => {
        prefetchOnIntent();
        onPointerEnter?.(event);
      }}
      onFocus={(event: FocusEvent<HTMLAnchorElement>) => {
        prefetchOnIntent();
        onFocus?.(event);
      }}
      onPointerDown={(event: PointerEvent<HTMLAnchorElement>) => {
        prefetchOnIntent();
        onPointerDown?.(event);
      }}
      {...props}
    />
  );
}
