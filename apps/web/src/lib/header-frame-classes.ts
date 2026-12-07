/**
 * Remate inferior del header.
 *
 * Una sola línea continua: el borde inferior del header corre de lado a lado
 * y en sus dos puntas baja hasta encontrarse con los bordes laterales del
 * contenedor. La curva es parte del mismo borde (sin añadir otra línea) y usa
 * el color de borde del tema.
 *
 * Vive en un módulo sin `"use client"` para que también lo puedan importar
 * los skeletons de servidor (app/home/loading.tsx).
 */
export const HEADER_BOTTOM_CORNERS_CLASS =
  "before:pointer-events-none before:absolute before:-inset-x-px before:top-full before:h-6 before:rounded-t-[20px] before:border-border before:border-t-2 before:content-['']";

/**
 * Línea divisoria del header móvil (entre logo/controles y las pestañas):
 * misma forma que el remate inferior, con las puntas bajando hasta los bordes
 * laterales. En escritorio no se usa (`sm:before:hidden` en el nav).
 */
export const HEADER_MIDDLE_DIVIDER_CLASS =
  "before:pointer-events-none before:absolute before:-inset-x-px before:top-0 before:h-6 before:rounded-t-[20px] before:border-border before:border-t-2 before:content-['']";

/**
 * Remate superior del footer: espejo del header. La línea del footer sube en
 * las dos puntas hasta encontrarse con los bordes laterales del contenedor.
 */
export const FOOTER_TOP_CORNERS_CLASS =
  "before:pointer-events-none before:absolute before:-inset-x-px before:bottom-full before:h-6 before:rounded-b-[20px] before:border-border before:border-b-2 before:content-['']";
