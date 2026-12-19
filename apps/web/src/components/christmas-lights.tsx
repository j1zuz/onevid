"use client";

import { useChristmasMode } from "@/components/christmas-mode";
import { cn } from "@workspace/ui/lib/utils";
import { usePathname } from "next/navigation";

function getLightsLayout(
  pathname: string
): { topClass: string; widthClass: string } | null {
  if (
    pathname === "/offline/play" ||
    pathname === "/watch" ||
    pathname.startsWith("/watch/") ||
    pathname === "/home/player" ||
    pathname.startsWith("/home/player/")
  ) {
    return null;
  }
  if (pathname === "/home/account") {
    return { topClass: "top-[60px]", widthClass: "max-w-2xl" };
  }
  if (pathname === "/home" || pathname.startsWith("/home/")) {
    return {
      // En móvil el header de /home ocupa dos filas (logo + pestañas).
      topClass: "top-[106px] sm:top-[60px]",
      widthClass: "max-w-7xl",
    };
  }
  if (pathname === "/docs" || pathname.startsWith("/docs/")) {
    return { topClass: "top-[60px]", widthClass: "max-w-5xl" };
  }
  if (pathname === "/login") {
    return { topClass: "top-0", widthClass: "max-w-md" };
  }
  if (pathname === "/offline") {
    return { topClass: "top-[60px]", widthClass: "max-w-2xl" };
  }
  return { topClass: "top-[60px]", widthClass: "max-w-6xl" };
}

/**
 * Guirnalda de luces navideñas fija en el borde superior. Es puramente
 * decorativa (no intercepta clics) y se limita al ancho del contenedor de la
 * página (entre sus dos bordes laterales), no a toda la pantalla.
 */
export function ChristmasLights() {
  const { enabled } = useChristmasMode();
  const pathname = usePathname();
  const layout = getLightsLayout(pathname ?? "/");
  if (!enabled || !layout) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none fixed inset-x-0 z-[60] mx-auto h-5 w-full select-none bg-top bg-repeat-x opacity-95 sm:h-12",
        layout.topClass,
        layout.widthClass
      )}
      data-christmas-lights
      style={{
        backgroundImage: "url(/christmas-lights.svg)",
        backgroundPosition: "top left",
        backgroundRepeat: "repeat-x",
        backgroundSize: "auto 100%",
      }}
    />
  );
}
