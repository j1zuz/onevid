import type { ReactNode } from "react";

/**
 * Layout pass-through de /home.
 *
 * Mantiene persistente el segmento /home al navegar a sus rutas hijas
 * (/home/detail, /home/player): el detalle conserva su propio skeleton y el
 * reproductor muestra directamente su pantalla de carga sin un fallback extra.
 */
export default function HomeLayout({ children }: { children: ReactNode }) {
  return children;
}
