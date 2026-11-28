import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { apiFetch } from '@/lib/api';
import type { SkipInterval } from '@/lib/skip-intervals';

interface IntroSegmentsResponse {
  available?: boolean;
  intervals?: SkipInterval[];
}

function isValidInterval(value: unknown): value is SkipInterval {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const interval = value as Partial<SkipInterval>;
  return (
    typeof interval.startMs === 'number' &&
    Number.isFinite(interval.startMs) &&
    interval.startMs >= 0 &&
    typeof interval.endMs === 'number' &&
    Number.isFinite(interval.endMs) &&
    interval.endMs > interval.startMs &&
    typeof interval.type === 'string' &&
    typeof interval.provider === 'string'
  );
}

function introSegmentsQueryOptions(
  id: string,
  season: number,
  episode: number,
) {
  const query = new URLSearchParams({
    id,
    type: 'series',
    season: String(season),
    episode: String(episode),
  });
  return {
    // La respuesta cambia poco: 6 h en servidor y 30 min en el cliente.
    queryKey: ['intro-segments', id, season, episode] as const,
    queryFn: () =>
      apiFetch<IntroSegmentsResponse>(
        `/api/intro/segments?${query.toString()}`,
      ),
    staleTime: 30 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
  };
}

/**
 * Segmentos saltables (intro/recap/outro) de un episodio, vía el proxy interno
 * de IntroDB. Si no hay datos o la API falla, devuelve `[]` y el reproductor
 * sigue con el seek manual de siempre.
 *
 * Solo series de TMDB/IMDb: los addons con id propio y los archivos locales no
 * tienen un id que IntroDB pueda resolver.
 */
export function useIntroSegments(params: {
  id?: string;
  season: number;
  episode: number;
  enabled: boolean;
}): SkipInterval[] {
  const { id, season, episode, enabled } = params;
  const supported = Boolean(id && /^(tt\d+|\d+)$/i.test(id));
  const active = Boolean(
    enabled && supported && season > 0 && episode > 0,
  );

  const query = useQuery({
    ...introSegmentsQueryOptions(id ?? '', season, episode),
    enabled: active,
  });

  const intervals = query.data?.intervals;
  return useMemo(
    () =>
      Array.isArray(intervals) ? intervals.filter(isValidInterval) : [],
    [intervals],
  );
}
