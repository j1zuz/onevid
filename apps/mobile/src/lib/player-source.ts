/**
 * Fuentes internas pendientes para el reproductor.
 *
 * Las URLs internas (`/api/...`, `file://`, `content://`) no pueden viajar como
 * parámetros de ruta: un deep link externo `onevid://player?url=...` puede
 * escribir esos mismos parámetros y `from=app` es falsificable. En su lugar,
 * las pantallas de la propia app guardan aquí la URL y pasan al player una
 * clave aleatoria de un solo uso (`sourceKey`). Si la clave no está en este
 * mapa en memoria, el player solo acepta URLs http(s) externas.
 */

const pendingSources = new Map<string, string>();
const MAX_PENDING_SOURCES = 20;

function randomToken(): string {
  // No necesita ser criptográfico: la clave nunca autoriza por sí sola, solo
  // enlaza una navegación interna ya iniciada por la app con su URL guardada
  // en memoria. Aun así se usa un valor difícil de adivinar y de un solo uso.
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export function createInternalPlayerSource(url: string): string {
  const token = randomToken();
  pendingSources.set(token, url);
  while (pendingSources.size > MAX_PENDING_SOURCES) {
    const oldest = pendingSources.keys().next().value;
    if (oldest === undefined) break;
    pendingSources.delete(oldest);
  }
  return token;
}

/** Lee la URL sin consumirla (seguro con doble render de StrictMode). */
export function peekInternalPlayerSource(
  token: string | undefined,
): string | null {
  return token ? (pendingSources.get(token) ?? null) : null;
}

/** La invalida tras montar el player: la clave es de un solo uso. */
export function consumeInternalPlayerSource(token: string | undefined): void {
  if (token) pendingSources.delete(token);
}
