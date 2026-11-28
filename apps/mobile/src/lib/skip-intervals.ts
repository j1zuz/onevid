/**
 * Modelo de segmentos saltables para el reproductor móvil/TV.
 *
 * Es el mismo contrato que `apps/web/src/lib/skip-intervals.ts`: IntroDB
 * devuelve `intro/recap/outro/post_credits` y aquí se normaliza a intervalos
 * con tipo y proveedor. No hay paquete compartido entre web y móvil, por eso
 * este archivo es pequeño y sin dependencias.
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
  startMs: number;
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
  interval: SkipInterval | null | undefined,
): string {
  return interval
    ? `${interval.type}:${interval.startMs}:${interval.endMs}`
    : "";
}

export function findActiveSkipInterval(
  intervals: readonly SkipInterval[],
  positionMs: number,
  allowedTypes: ReadonlySet<SkipIntervalType> = SKIP_BUTTON_TYPES,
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
        positionMs < interval.endMs - 500,
    ) ?? null
  );
}

export function getSkipTargetMs(
  interval: SkipInterval | null,
  intervals: readonly SkipInterval[],
  durationMs = 0,
): number | null {
  if (!interval || interval.type === "post-credits") {
    return null;
  }

  if (OUTRO_TYPES.has(interval.type)) {
    const scene = intervals.find(
      (candidate) =>
        candidate.type === "post-credits" &&
        candidate.startMs >= interval.endMs &&
        (durationMs <= 0 || candidate.startMs < durationMs),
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

export function getOutroInterval(
  intervals: readonly SkipInterval[],
): SkipInterval | null {
  return intervals.find((interval) => OUTRO_TYPES.has(interval.type)) ?? null;
}

export function nextEpisodeLeadWithOutro(
  durationMs: number,
  outro: SkipInterval | null,
  fallbackLeadMs: number,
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
    Math.max(fallbackLeadMs, durationMs - outro.startMs),
  );
}
