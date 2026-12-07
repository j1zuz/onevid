/**
 * Ruta interna a la que volver después del login (`?next=`).
 *
 * Solo acepta paths del mismo origen: rechaza `//host` (protocol-relative),
 * barras invertidas (algunos navegadores las normalizan a `/`) y `/login`
 * (bucle de redirección). Cualquier otra cosa vuelve al inicio.
 */
export function safeNextPath(next: string | undefined): string {
  if (
    next?.startsWith("/") &&
    !next.startsWith("//") &&
    !next.startsWith("/login") &&
    !next.includes("\\")
  ) {
    return next;
  }
  return "/home";
}
