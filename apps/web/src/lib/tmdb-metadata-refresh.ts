import { getTmdbReadToken } from "@/lib/onevid-tmdb";
import { getServerT } from "@/lib/server-t";
import {
  fetchLocalizedCardInfo,
  fetchMovieLogo,
  fetchTvLogo,
  getTmdbLocale,
} from "@/lib/tmdb";

/**
 * Los Términos de la API de TMDB (§1.C) prohíben cachear su contenido más de
 * 6 meses. Las filas de favoritos, watchlist y "Continuar viendo" guardan
 * nombre, póster y fondo, así que al leerlas se relee la metadata caducada y se
 * vuelve a escribir con estos mismos valores.
 */
export const TMDB_METADATA_TTL_MS = 180 * 24 * 60 * 60 * 1000;

// Tope por petición: una lista enorme no debe amplificar el token del operador
// en cada carga. Lo que quede fuera se refresca en la siguiente lectura.
const MAX_REFRESH_PER_CALL = 60;

export interface TmdbMetadataRow {
  id: string;
  type: "movie" | "series";
}

export interface TmdbMetadataPatch {
  background?: string;
  logo?: string;
  name?: string;
  poster?: string;
  year?: string;
}

/**
 * Relee la metadata de TMDB de las filas indicadas y aplica el resultado con
 * `apply`. Se llama siempre, aunque TMDB no devuelva nada, para que la fila
 * quede marcada como refrescada y no se repita la consulta en cada lectura.
 */
export async function refreshTmdbMetadata(
  rows: TmdbMetadataRow[],
  apply: (row: TmdbMetadataRow, patch: TmdbMetadataPatch) => Promise<void> | void
): Promise<void> {
  const token = getTmdbReadToken();
  if (!token || rows.length === 0) {
    return;
  }

  const targets = rows
    // Los items de addons con ids propios no existen en TMDB.
    .filter((row) => !row.id.startsWith("addon~"))
    .slice(0, MAX_REFRESH_PER_CALL);
  if (targets.length === 0) {
    return;
  }

  let locale: string;
  try {
    const server = await getServerT();
    locale = getTmdbLocale(server.locale);
  } catch {
    return;
  }

  await Promise.all(
    targets.map(async (row) => {
      const patch: TmdbMetadataPatch = {};
      try {
        const localized = await fetchLocalizedCardInfo(
          token,
          row.type,
          row.id,
          locale
        );
        if (localized?.name) {
          patch.name = localized.name;
        }
        if (localized?.poster) {
          patch.poster = localized.poster;
        }
        if (localized?.background) {
          patch.background = localized.background;
        }
        if (localized?.year) {
          patch.year = localized.year;
        }
        const fetchLogo = row.type === "series" ? fetchTvLogo : fetchMovieLogo;
        const logo = await fetchLogo(token, row.id, locale).catch(
          () => undefined
        );
        if (logo) {
          patch.logo = logo;
        }
      } catch {
        /* best-effort: si TMDB falla, la fila se reintenta en la próxima lectura */
      }
      try {
        await apply(row, patch);
      } catch {
        /* la escritura es best-effort: no debe romper la respuesta */
      }
    })
  );
}
