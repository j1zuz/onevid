import { headers } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { checkRateLimitDb } from "@/lib/rate-limit-db";
import { rateLimitResponse } from "@/lib/rate-limit";
import {
  addProfileActivity,
  getProfileProgress,
  listProfileProgress,
  listProfileWatchState,
  refreshStaleProgressMetadata,
  type ProgressInput,
  resolveActiveProfile,
  type SavedMediaType,
  setProfileProgress,
} from "@/lib/onevid-profile";
import { readProfileToken } from "@/lib/profile-token";
import { getTmdbReadToken } from "@/lib/onevid-tmdb";
import { getServerT } from "@/lib/server-t";
import {
  fetchLocalizedCardInfo,
  fetchMovieLogo,
  fetchTvLogo,
  getTmdbLocale,
} from "@/lib/tmdb";

const MAX_MEDIA_ID_LENGTH = 200;

/** GET: list "Continue watching" (no query) or resume a single title (?id=&type=). */
export async function GET(request: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  const limited = await checkRateLimitDb(`progress:${session.user.id}`, 60, 60_000);
  if (!limited.ok) return rateLimitResponse(limited.retryAfter);

  const profileId = request.headers.get("x-profile-id");
  const resolved = await resolveActiveProfile(session.user.id, profileId, readProfileToken(request));
  if (resolved.status === "no_profile") {
    return NextResponse.json({ error: "no_profile" }, { status: 409 });
  }
  if (resolved.status === "invalid_profile") {
    return NextResponse.json({ error: "invalid_profile" }, { status: 400 });
  }
  if (resolved.status === "pin_required") {
    return NextResponse.json({ error: "pin_required" }, { status: 403 });
  }

  const params = request.nextUrl.searchParams;
  const id = params.get("id")?.trim();

  // Estado de visionado completo del perfil (incluye lo ya terminado). Se sirve
  // sin pasar por TMDB: lo piden las carátulas y las listas de episodios solo
  // para pintar el check de "visto" y la barra de progreso, y ahí el nombre
  // localizado no aporta nada — enriquecerlo costaría una llamada por título.
  if (params.get("state") === "1") {
    const items = await listProfileWatchState(resolved.profile.id);
    return NextResponse.json({ items });
  }

  // Single-title resume lookup.
  if (id) {
    const type = params.get("type")?.trim().toLowerCase();
    if (type !== "movie" && type !== "series") {
      return NextResponse.json({ error: "type inválido" }, { status: 400 });
    }
    const season = Number.parseInt(params.get("season") ?? "0", 10) || 0;
    const episode = Number.parseInt(params.get("episode") ?? "0", 10) || 0;
    const progress = await getProfileProgress(
      resolved.profile.id,
      type,
      id,
      season,
      episode
    );
    return NextResponse.json(
      progress ?? { positionSec: 0, durationSec: 0 }
    );
  }

  // Metadata de TMDB caducada (>6 meses): se relee y se reescribe antes de
  // listar, así "Continuar viendo" nunca sirve datos con más de 6 meses.
  await refreshStaleProgressMetadata(resolved.profile.id);

  const results = await listProfileProgress(resolved.profile.id);

  // Los nombres se guardan al reproducir, así que quedan "congelados" en el
  // idioma de entonces. Refrescamos el título al idioma actual (cookie web o
  // header x-app-language del móvil) con una consulta ligera a TMDB por título.
  // También rellenamos el logo si falta: filas guardadas antes de que
  // trackeáramos `logo`, o cuya primera reproducción no lo trajo, se quedaban
  // sin logo para siempre (reanudar solo reenvía lo ya guardado, nunca vuelve
  // a pedir metadata) — así "Continuar viendo" cae al título en texto en vez
  // del logo. Es best-effort: si no hay token o TMDB falla, conservamos lo guardado.
  try {
    const token = getTmdbReadToken();
    if (token && results.length > 0) {
      const { locale } = await getServerT();
      const tmdbLocale = getTmdbLocale(locale);
      await Promise.all(
        results.map(async (item) => {
          // Los items de addons con ids propios no existen en TMDB.
          if (item.id.startsWith("addon~")) {
            return;
          }
          const localized = await fetchLocalizedCardInfo(
            token,
            item.type,
            item.id,
            tmdbLocale
          ).catch(() => undefined);
          if (localized?.name) {
            item.name = localized.name;
          }
          // Auto-curación de filas antiguas: si un POST parcial anterior borró
          // poster/background (o la fila se creó sin ellos), recuperamos las
          // imágenes desde TMDB en vez de dejar la tarjeta gris para siempre.
          if (!item.poster && localized?.poster) {
            item.poster = localized.poster;
          }
          if (!item.background && localized?.background) {
            item.background = localized.background;
          }
          if (!item.year && localized?.year) {
            item.year = localized.year;
          }
          if (!item.logo) {
            const fetchLogo = item.type === "series" ? fetchTvLogo : fetchMovieLogo;
            const logo = await fetchLogo(token, item.id, tmdbLocale).catch(
              () => undefined
            );
            if (logo) {
              item.logo = logo;
            }
          }
        })
      );
    }
  } catch {
    /* enriquecimiento best-effort: mantenemos los datos guardados */
  }

  const resultsWithLinks = results.map((item) => {
    if (!item.id.startsWith("addon~")) {
      // Tocar una tarjeta de "Continuar viendo" abre directamente el player:
      // allí `useWatchProgress` recupera la posición exacta guardada para este
      // perfil/título/episodio y reanuda desde ahí. En series el id del player
      // incluye temporada y episodio (`id:season:episode`).
      const playId =
        item.type === "series" && item.season > 0 && item.episode > 0
          ? `${item.id}:${item.season}:${item.episode}`
          : item.id;
      return {
        ...item,
        playHref: `/home/player/${item.type}/${encodeURIComponent(playId)}`,
      };
    }
    const params = new URLSearchParams({ title: item.name ?? "" });
    if (item.poster) {
      params.set("poster", item.poster);
    }
    return {
      ...item,
      playHref: `/home/player/${item.type}/${encodeURIComponent(item.id)}?${params.toString()}`,
    };
  });
  return NextResponse.json({ results: resultsWithLinks });
}

/** POST: upsert playback position for a title. */
export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return Response.json({ error: "No autorizado" }, { status: 401 });
  }
  const limited = await checkRateLimitDb(`progress:${session.user.id}`, 60, 60_000);
  if (!limited.ok) return rateLimitResponse(limited.retryAfter);

  let input: ProgressInput;
  try {
    const body = (await request.json()) as {
      mediaId?: unknown;
      mediaType?: unknown;
      season?: unknown;
      episode?: unknown;
      positionSec?: unknown;
      durationSec?: unknown;
      name?: unknown;
      poster?: unknown;
      background?: unknown;
      logo?: unknown;
      year?: unknown;
    };
    const mediaId =
      typeof body.mediaId === "number"
        ? String(body.mediaId)
        : String(body.mediaId ?? "").trim();
    const mediaType = String(body.mediaType ?? "")
      .trim()
      .toLowerCase();
    const positionSec = Number(body.positionSec);

    if (!mediaId || mediaId.length > MAX_MEDIA_ID_LENGTH) {
      return Response.json({ error: "mediaId inválido" }, { status: 400 });
    }
    if (mediaType !== "movie" && mediaType !== "series") {
      return Response.json({ error: "mediaType inválido" }, { status: 400 });
    }
    if (!Number.isFinite(positionSec) || positionSec < 0) {
      return Response.json({ error: "positionSec inválido" }, { status: 400 });
    }

    const durationRaw = Number(body.durationSec);
    const optionalText = (value: unknown): string | undefined =>
      typeof value === "string" && value.trim() ? value : undefined;
    input = {
      mediaId,
      mediaType: mediaType as SavedMediaType,
      season: Number.parseInt(String(body.season ?? "0"), 10) || 0,
      episode: Number.parseInt(String(body.episode ?? "0"), 10) || 0,
      positionSec,
      durationSec:
        Number.isFinite(durationRaw) && durationRaw > 0 ? durationRaw : 0,
      name: optionalText(body.name),
      poster: optionalText(body.poster),
      background: optionalText(body.background),
      logo: optionalText(body.logo),
      year: optionalText(body.year),
    };
  } catch {
    return Response.json({ error: "Body JSON inválido" }, { status: 400 });
  }

  const profileId = request.headers.get("x-profile-id");
  const resolved = await resolveActiveProfile(session.user.id, profileId, readProfileToken(request));
  if (resolved.status === "no_profile") {
    return Response.json({ error: "no_profile" }, { status: 409 });
  }
  if (resolved.status === "invalid_profile") {
    return Response.json({ error: "invalid_profile" }, { status: 400 });
  }
  if (resolved.status === "pin_required") {
    return Response.json({ error: "pin_required" }, { status: 403 });
  }

  await setProfileProgress(resolved.profile.id, input);
  // Actividad del día para el heatmap de estadísticas. Best-effort: si la tabla
  // no está migrada todavía, guardar el progreso no debe fallar.
  await addProfileActivity(resolved.profile.id).catch(() => undefined);
  return Response.json({ ok: true });
}
