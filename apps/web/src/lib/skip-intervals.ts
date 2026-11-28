/**
 * Modelo común de segmentos saltables (intro, recap, outro, créditos…).
 *
 * IntroDB devuelve `intro/recap/outro/post_credits`; AniSkip y Anime-Skip usan
 * `op/ed`; los capítulos MKV/MP4 usan `intro/outro/recap`. Aquí se normaliza
 * todo a un único tipo para que la UI no sepa de dónde salió el dato.
 *
 * Este módulo lo comparten el servidor (normalización de IntroDB) y el cliente
 * (visibilidad del botón), así que no debe importar nada de React ni de Node.
 */

export type SkipIntervalType =
  | "intro"
  | "op"
  | "mixed-op"
  | "recap"
  | "outro"
  | "ed"
  | "mixed-ed"
  | "credits"
  | "movie-credits"
  | "post-credits";

export type SkipProvider =
  | "introdb"
  | "aniskip"
  | "animeskip"
  | "chapters"
  | "heuristic";

export interface SkipInterval {
  /** Inicio del segmento, en milisegundos desde el principio del vídeo. */
  startMs: number;
  /** Fin del segmento, en milisegundos. */
  endMs: number;
  type: SkipIntervalType;
  provider: SkipProvider;
  confidence?: number;
  submissionCount?: number;
}

/** Tipos que muestran botón en esta fase (intro). */
export const SKIP_BUTTON_TYPES: ReadonlySet<SkipIntervalType> = new Set([
  "intro",
  "op",
  "mixed-op",
]);

const OUTRO_TYPES: ReadonlySet<SkipIntervalType> = new Set([
  "outro",
  "ed",
  "mixed-ed",
  "credits",
  "movie-credits",
]);

export function intervalKey(
  interval: SkipInterval | null | undefined
): string {
  return interval
    ? `${interval.type}:${interval.startMs}:${interval.endMs}`
    : "";
}

export function isSkipButtonType(interval: SkipInterval): boolean {
  return SKIP_BUTTON_TYPES.has(interval.type);
}

/**
 * Devuelve el segmento activo para la posición actual, o `null`.
 *
 * Se ignoran los `post-credits` (no se saltan solos) y se deja medio segundo
 * de margen al final para que el botón no parpadee justo en el borde.
 */
export function findActiveSkipInterval(
  intervals: readonly SkipInterval[],
  positionMs: number,
  allowedTypes: ReadonlySet<SkipIntervalType> = SKIP_BUTTON_TYPES
): SkipInterval | null {
  if (!Number.isFinite(positionMs)) {
    return null;
  }
  return (
    intervals.find(
      (interval) =>
        allowedTypes.has(interval.type) &&
        interval.type !== "post-credits" &&
        positionMs >= interval.startMs &&
        positionMs < interval.endMs - 500
    ) ?? null
  );
}

/**
 * Destino del seek al pulsar "Saltar".
 *
 * En un outro/créditos, si hay una escena post-créditos después, se salta a su
 * inicio en vez de al final de los créditos (no perder la escena). En el resto,
 * se salta al final del segmento.
 */
export function getSkipTargetMs(
  interval: SkipInterval | null,
  intervals: readonly SkipInterval[],
  durationMs = 0
): number | null {
  if (!interval || interval.type === "post-credits") {
    return null;
  }

  if (OUTRO_TYPES.has(interval.type)) {
    const scene = intervals.find(
      (candidate) =>
        candidate.type === "post-credits" &&
        candidate.startMs >= interval.endMs &&
        (durationMs <= 0 || candidate.startMs < durationMs)
    );
    if (scene) {
      return durationMs > 0
        ? Math.min(scene.startMs, durationMs)
        : scene.startMs;
    }
  }

  if (!Number.isFinite(interval.endMs)) {
    return null;
  }
  return durationMs > 0
    ? Math.min(interval.endMs, durationMs)
    : interval.endMs;
}

/** Primer outro/créditos de la lista, o `null`. */
export function getOutroInterval(
  intervals: readonly SkipInterval[]
): SkipInterval | null {
  return (
    intervals.find((interval) => OUTRO_TYPES.has(interval.type)) ?? null
  );
}

/**
 * Cuánto antes del final debe aparecer el botón de siguiente episodio.
 *
 * Si IntroDB conoce el inicio de los créditos, se usa como referencia para no
 * esperar al 75 s/15 % de siempre cuando los créditos empiezan antes; nunca se
 * retrasa respecto al umbral actual ni se adelanta más de 5 minutos.
 */
export function nextEpisodeLeadWithOutro(
  durationMs: number,
  outro: SkipInterval | null,
  fallbackLeadMs: number
): number {
  if (
    !outro ||
    !Number.isFinite(outro.startMs) ||
    outro.startMs <= 0 ||
    durationMs <= 0 ||
    outro.startMs >= durationMs
  ) {
    return fallbackLeadMs;
  }
  return Math.min(
    300_000,
    Math.max(fallbackLeadMs, durationMs - outro.startMs)
  );
}
