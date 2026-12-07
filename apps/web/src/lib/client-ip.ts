/**
 * IP del cliente tal como la ven Cloudflare o el proxy: la primera entrada de
 * `x-forwarded-for` (cadena cliente, proxy1, proxy2…) o `cf-connecting-ip`.
 *
 * Se usa para limitar las rutas públicas de solo lectura (catálogo de TMDB)
 * cuando no hay sesión: sin cuenta no hay `userId` con el que contar.
 */
export function clientIp(request: Request): string {
  const raw =
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for") ??
    "";
  return raw.split(",")[0]?.trim() || "unknown";
}
