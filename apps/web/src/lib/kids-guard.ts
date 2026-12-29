import {
  fetchMovieMeta,
  fetchTvMeta,
  findTmdbIdByImdbId,
  isKidsSafeMedia,
} from "@/lib/tmdb";

type StreamType = "movie" | "series";

/**
 * Comprueba que el id TMDB/IMDb de un stream pertenezca a la allowlist
 * infantil. Falla cerrado (`false`) si falta token, el id no es válido o TMDB
 * no responde: en modo infantil nunca se deben devolver fuentes a ciegas.
 */
export async function isKidsSafeStreamId(
  token: string | null | undefined,
  type: StreamType,
  rawId: string
): Promise<boolean> {
  if (!token || !rawId) {
    return false;
  }
  try {
    let tmdbId = rawId;
    if (tmdbId.startsWith("tt")) {
      tmdbId = (await findTmdbIdByImdbId(token, tmdbId, type)) ?? "";
    }
    if (!/^\d+$/.test(tmdbId)) {
      return false;
    }
    const meta =
      type === "series"
        ? await fetchTvMeta(token, tmdbId)
        : await fetchMovieMeta(token, tmdbId);
    return isKidsSafeMedia(meta);
  } catch {
    return false;
  }
}
