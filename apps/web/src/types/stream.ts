export type StreamType = "movie" | "series";

/**
 * Escalón de resolución deducido del texto del addon. Ver `parseQualityTier`
 * en `lib/stream-quality.ts`: los addons no publican la calidad en un campo
 * propio, así que se normaliza a estos valores para ordenar y filtrar.
 */
export type QualityTier =
  | "2160"
  | "1440"
  | "1080"
  | "720"
  | "480"
  | "unknown";

export interface StreamSource {
  behaviors?: string[];
  /**
   * La fuente arranca sin descargar (ya está en el debrid). Solo lo saben los
   * addons Onevid; ausente significa "no verificado".
   */
  cached?: boolean;
  description?: string;
  /**
   * Id que el addon puso en el stream. Solo llega si el addon Onevid declara
   * `events`: el reproductor lo devuelve en `POST /api/stream/events`.
   */
  eventId?: string;
  extra?: Record<string, unknown>;
  /**
   * Nombre real del archivo cuando la `url` no lo dice (p. ej. nuestro endpoint
   * de debrid, que termina en `/resolve` sin extensión). Lo usa el reproductor
   * para decidir entre `<video>` nativo y transcodificar: sin extensión
   * cualquier fuente se mandaba a MediaBunny aunque fuera mp4/H.264.
   */
  fileName?: string;
  /**
   * Cabeceras que el reproductor debe enviar al pedir el vídeo, con el nombre
   * en minúsculas. Solo la recibe un cliente que declaró `playbackHeaders` en
   * la petición: el navegador no puede enviarlas.
   */
  headers?: Record<string, string>;
  /** El addon Stremio marcó la fuente como no reproducible en navegador. */
  notWebReady?: boolean;
  name?: string;
  /** Calidad deducida del texto del addon; la resuelve el servidor. */
  quality?: QualityTier;
  title: string;
  url: string;
  [key: string]: unknown;
}

export interface AddonStreamResponse {
  streams?: StreamSource[];
}

export interface StreamWithAddon extends StreamSource {
  addonId: string;
  addonName: string;
  sourceIndex: number;
}

export interface AggregatedStreamResponse {
  addonErrors: Array<{
    addonId: string;
    addonName: string;
    error: string;
  }>;
  sources: StreamWithAddon[];
  totalAddonsTried: number;
}

export interface SourceCompatibility {
  audioCodec: "compatible" | "incompatible" | "unknown";
  audioIssues: string[];
  videoCodec: "compatible" | "incompatible" | "unknown";
  videoIssues: string[];
}

export type MimeType =
  | "application/x-mpegURL"
  | "application/dash+xml"
  | "video/webm"
  | "video/mp4";
