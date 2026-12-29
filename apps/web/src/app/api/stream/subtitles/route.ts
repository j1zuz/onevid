import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { parseAddonStreamId } from "@/lib/addon-media";
import {
  buildOnevidMediaRef,
  buildOnevidOwnMediaRef,
  fetchOnevidSubtitles,
  onevidAddonCan,
} from "@/lib/addons/onevid";
import { fetchStremioSubtitles, type SubtitleTrack } from "@/lib/addons/stremio";
import { withAddonToken } from "@/lib/addons/auth";
import { auth } from "@/lib/auth";
import { activeProfileIsKids } from "@/lib/onevid-profile";
import { oneVidAddon } from "@/lib/auth-schema";
import { db } from "@/lib/db";
import { getTmdbReadToken } from "@/lib/onevid-tmdb";
import { isKidsSafeStreamId } from "@/lib/kids-guard";
import { checkRateLimitDb } from "@/lib/rate-limit-db";
import { rateLimitResponse } from "@/lib/rate-limit";
import { buildSubtitleProxyUrl } from "@/lib/subtitle-proxy";
import { findImdbId } from "@/lib/tmdb";
import type { StreamType } from "@/types/stream";
import { safeFetch } from "@/utils/ssrf-guard";

export const runtime = "nodejs";

// Mismo presupuesto que stream/sources: cada addon puede tardar ~10s y se
// consultan tras resolver el IMDb id.
export const maxDuration = 60;

const COMPOUND_ID_RE = /^(tt\d+|\d+):(\d+):(\d+)$/;
const NUMERIC_ID_RE = /^\d+$/;
// Tope de pistas devueltas: algunos addons responden cientos de variantes del
// mismo idioma y el selector se vuelve inusable.
const MAX_SUBTITLES = 40;

interface RequestBody {
  id?: unknown;
  type?: unknown;
}

interface ParsedRef {
  imdbId?: string;
  tmdbId?: string;
  season?: number;
  episode?: number;
}

/** Mismo formato de id que stream/sources: TMDB numérico o IMDb, con sufijo. */
function parseRef(id: string, type: StreamType): ParsedRef | null {
  if (type === "series") {
    const match = id.match(COMPOUND_ID_RE);
    if (!match) {
      return null;
    }
    const base = match[1];
    const ref: ParsedRef = {
      season: Number(match[2]),
      episode: Number(match[3]),
    };
    if (base.startsWith("tt")) {
      ref.imdbId = base;
    } else {
      ref.tmdbId = base;
    }
    return ref;
  }
  if (id.startsWith("tt")) {
    return { imdbId: id };
  }
  return NUMERIC_ID_RE.test(id) ? { tmdbId: id } : null;
}

export async function POST(request: Request) {
  try {
    const session = await auth.api.getSession({ headers: await headers() });
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const limited = await checkRateLimitDb(
      `stream-subtitles:${session.user.id}`,
      60,
      60_000
    );
    if (!limited.ok) return rateLimitResponse(limited.retryAfter);
  const kids = await activeProfileIsKids(session.user.id, request);

    let body: RequestBody = {};
    try {
      body = (await request.json()) as RequestBody;
    } catch {
      return Response.json({ error: "Invalid request body" }, { status: 400 });
    }

    const userId = session.user.id;
    const proxySrt = (uri: string) => buildSubtitleProxyUrl(uri, userId);

    const id = typeof body.id === "string" ? body.id.trim() : "";
    const type: StreamType = body.type === "series" ? "series" : "movie";
    if (!id || id.length > 512) {
      return Response.json({ error: "Missing id parameter" }, { status: 400 });
    }

    // Subtítulos de un addon con id propio: sin pasar por IMDb.
    const addonRef = parseAddonStreamId(id);
    if (addonRef && kids) {
      return Response.json({ error: "kids_restricted" }, { status: 403 });
    }
    if (addonRef) {
      const [row] = await db
        .select({
          authToken: oneVidAddon.authToken,
          baseUrl: oneVidAddon.baseUrl,
          capabilities: oneVidAddon.capabilities,
          supportsOnevid: oneVidAddon.supportsOnevid,
        })
        .from(oneVidAddon)
        .where(
          and(
            eq(oneVidAddon.id, addonRef.addonId),
            eq(oneVidAddon.userId, session.user.id)
          )
        )
        .limit(1);
      if (!row) {
        return Response.json({ subtitles: [] });
      }
      const addon = withAddonToken(row);
      if (
        addon.supportsOnevid &&
        !onevidAddonCan(addon.capabilities, "subtitles")
      ) {
        return Response.json({ subtitles: [] });
      }
      const tracks = addon.supportsOnevid
        ? await fetchOnevidSubtitles(
            safeFetch,
            addon,
            buildOnevidOwnMediaRef(
              type,
              addonRef.rawId,
              addonRef.season,
              addonRef.episode
            ),
            proxySrt
          )
        : await fetchStremioSubtitles(
            safeFetch,
            addon.baseUrl,
            type,
            addonRef.rawId,
            { episode: addonRef.episode, season: addonRef.season }
          );
      return Response.json({ subtitles: tracks.slice(0, MAX_SUBTITLES) });
    }

    const ref = parseRef(id, type);
    if (!ref) {
      return Response.json({ error: "Unsupported id format" }, { status: 400 });
    }

    if (kids) {
      const tmdbToken = getTmdbReadToken();
      const allowed = await isKidsSafeStreamId(
        tmdbToken,
        type,
        ref.tmdbId ?? ref.imdbId ?? ""
      );
      if (!allowed) {
        return Response.json({ error: "kids_restricted" }, { status: 403 });
      }
    }

    const rows = await db
      .select({
        authToken: oneVidAddon.authToken,
        baseUrl: oneVidAddon.baseUrl,
        capabilities: oneVidAddon.capabilities,
        supportsOnevid: oneVidAddon.supportsOnevid,
      })
      .from(oneVidAddon)
      .where(eq(oneVidAddon.userId, session.user.id));
    const addons = rows.map(withAddonToken);

    if (addons.length === 0) {
      return Response.json({ subtitles: [] });
    }

    let { imdbId } = ref;
    if (!imdbId && ref.tmdbId) {
      // Token de lectura global del dueño, igual que stream/sources y series-meta.
      const tmdbToken = getTmdbReadToken();
      if (tmdbToken) {
        imdbId =
          (await findImdbId(tmdbToken, ref.tmdbId, type).catch(
            () => undefined
          )) ?? undefined;
      }
    }
    const onevidItem = buildOnevidMediaRef(
      type,
      {
        tmdbId: ref.tmdbId ?? imdbId ?? "",
        season: ref.season,
        episode: ref.episode,
      },
      imdbId
    );
    const results = await Promise.allSettled(
      addons.map((addon) => {
        if (addon.supportsOnevid) {
          return onevidAddonCan(addon.capabilities, "subtitles")
            ? fetchOnevidSubtitles(safeFetch, addon, onevidItem, proxySrt)
            : [];
        }
        // El protocolo Stremio no admite el id numérico de TMDB, así que sin
        // IMDb no hay nada que preguntar a ese addon.
        return imdbId
          ? fetchStremioSubtitles(safeFetch, addon.baseUrl, type, imdbId, ref)
          : [];
      })
    );

    // Deduplicar por id: varios addons suelen servir la misma pista.
    const seen = new Set<string>();
    const subtitles: SubtitleTrack[] = [];
    for (const result of results) {
      if (result.status !== "fulfilled") {
        continue;
      }
      for (const track of result.value) {
        if (seen.has(track.id) || subtitles.length >= MAX_SUBTITLES) {
          continue;
        }
        seen.add(track.id);
        subtitles.push(track);
      }
    }

    return Response.json({ subtitles });
  } catch (error) {
    // Nunca devolver el mensaje crudo: puede incluir hosts o detalles internos.
    console.error("Subtitle aggregation error:", error);
    return Response.json(
      { error: "No se pudieron cargar los subtítulos" },
      { status: 500 }
    );
  }
}
