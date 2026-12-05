/**
 * Avisos de reproducción para un addon Onevid que declara eventos: `started`
 * cuando la fuente da imagen y `failed` cuando el reproductor la abandona. El
 * aviso va al servidor de Onevid, que lo pasa al addon sin datos del usuario.
 *
 * Solo una fuente con `eventId` genera avisos. Igual que las cabeceras, se
 * guarda por URL: el reproductor identifica una fuente por su URL.
 */
import { apiFetch } from './api';

export interface PlaybackEventSource {
  addonId: string;
  /** `id` que el addon puso en el stream. */
  eventId: string;
}

/** Motivos de `failed` que este reproductor sabe distinguir. */
export type PlaybackFailureReason = 'TIMEOUT' | 'UNKNOWN';

// Mismo tope que el registro de cabeceras: el `Map` vive toda la sesión.
const MAX_ENTRIES = 300;
const registry = new Map<string, PlaybackEventSource>();

/** Guarda el destino de los avisos de las fuentes que acaban de llegar. */
export function registerPlaybackEventSources(
  sources: readonly { url: string; addonId?: unknown; eventId?: unknown }[],
): void {
  for (const source of sources) {
    const { addonId, eventId } = source;
    // La misma URL puede llegar después sin `eventId`: ya no hay avisos.
    registry.delete(source.url);
    if (typeof addonId !== 'string' || !addonId) continue;
    if (typeof eventId !== 'string' || !eventId) continue;
    registry.set(source.url, { addonId, eventId });
    if (registry.size > MAX_ENTRIES) {
      const oldest = registry.keys().next().value;
      if (oldest !== undefined) registry.delete(oldest);
    }
  }
}

/** Destino de los avisos de una fuente, por su URL cruda. */
export function playbackEventSourceFor(
  rawUrl: string,
): PlaybackEventSource | undefined {
  return registry.get(rawUrl);
}

/** Envía un aviso. No espera la respuesta y nunca lanza. */
export function reportPlaybackEvent(
  source: PlaybackEventSource | undefined,
  type: 'started' | 'failed',
  reason?: PlaybackFailureReason,
): void {
  if (!source) return;
  apiFetch('/api/stream/events', {
    method: 'POST',
    body: JSON.stringify({
      addonId: source.addonId,
      events: [
        {
          type,
          streamId: source.eventId,
          ...(type === 'failed' && { reason: reason ?? 'UNKNOWN' }),
        },
      ],
    }),
  }).catch(() => {
    // Un aviso perdido no cambia nada para el usuario.
  });
}
