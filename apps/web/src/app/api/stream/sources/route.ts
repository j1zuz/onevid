import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { parseAddonStreamId } from "@/lib/addon-media";
import { withAddonToken } from "@/lib/addons/auth";
import { scheduleManifestRefresh } from "@/lib/addons/refresh-server";
import {
  createDispatchTelemetry,
  fetchAddonSources,
  fetchOwnIdSources,
} from "@/lib/addons/dispatch";
import { parseStreamId } from "@/lib/addons/normalize";
import {
  type EpisodeRef,
  nextEpisodeFromSeasons,
  onevidAddonCan,
  parsePlaybackHeaderNames,
} from "@/lib/addons/onevid";
import type { ParsedStreamRef } from "@/lib/addons/types";
import { auth } from "@/lib/auth";
import {
  activeProfileIdFromRequest,
  activeProfileIsKids,
} from "@/lib/onevid-profile";
import { oneVid, oneVidAddon, oneVidProfile } from "@/lib/auth-schema";
import { db } from "@/lib/db";
import {
  type DebridProvider,
  resolveActiveDebridProvider,
} from "@/lib/debrid";
import { getTmdbReadToken } from "@/lib/onevid-tmdb";
import { posthogServerCapture } from "@/lib/posthog-server";
import { isKidsSafeStreamId } from "@/lib/kids-guard";
import { checkRateLimitDb } from "@/lib/rate-limit-db";
import { rateLimitResponse } from "@/lib/rate-limit";
import { readRealDebridKey, readTorboxKey } from "@/lib/secret-box";
import {
  normalizeQualityPref,
  type QualityPref,
  sortSourcesByQuality,
} from "@/lib/stream-quality";
import { fetchTvSeasonEpisodeCounts, findImdbId } from "@/lib/tmdb";
import type { AggregatedStreamResponse, StreamType } from "@/types/stream";
import { safeFetch } from "@/utils/ssrf-guard";

export const runtime = "nodejs";

// Allow up to 60s: each addon fetch can take up to ~10s (safeFetch timeout) and
// they run after an awaited IMDb resolve. The default 10s serverless limit was
// killing the function with a 504 before addons could respond.
export const maxDuration = 60;

const NUMERIC_ID_RE = /^\d+$/;

interface RequestBody {
  /** Devuelve solo la primera fuente ordenada, sin esperar a todos los addons. */
  firstOnly?: unknown;
  id?: unknown;
  /**
   * Cabeceras que el reproductor del cliente sabe enviar al pedir el vídeo.
   * Sin este campo (web, apps anteriores) no llegan fuentes con cabeceras.
   */
  playbackHeaders?: unknown;
  type?: unknown;
}

interface UserContext {
  /** Proveedor activo, o null si el usuario no guardó ninguna key. */
  debridProvider: DebridProvider | null;
  qualityPref: QualityPref[];
  tmdbToken: string | null;
}

async function loadUserContext(
  userId: string,
  profileId: string | null
): Promise<UserContext> {
  const [row] = await db
    .select({
      debridProvider: oneVid.debridProvider,
      realDebridApiKey: oneVid.realDebridApiKey,
      torboxApiKey: oneVid.torboxApiKey,
      streamQualityOrder: oneVid.streamQualityOrder,
    })
    .from(oneVid)
    .where(eq(oneVid.userId, userId))
    .limit(1);

  // El orden de calidad puede ser propio del perfil activo; si no tiene uno
  // guardado, manda el de la cuenta (compatibilidad).
  let profileOrder: QualityPref[] | null = null;
  if (profileId) {
    const [profile] = await db
      .select({ order: oneVidProfile.streamQualityOrder })
      .from(oneVidProfile)
      .where(
        and(
          eq(oneVidProfile.id, profileId),
          eq(oneVidProfile.userId, userId)
        )
      )
      .limit(1);
    profileOrder = profile?.order ?? null;
  }

  const hasTorbox = Boolean(readTorboxKey(row?.torboxApiKey));
  const hasRealDebrid = Boolean(readRealDebridKey(row?.realDebridApiKey));
  const debridProvider =
    hasTorbox || hasRealDebrid
      ? resolveActiveDebridProvider({
          preferred: row?.debridProvider,
          hasTorbox,
          hasRealDebrid,
        })
      : null;

  return {
    debridProvider,
    tmdbToken: getTmdbReadToken(),
    qualityPref: normalizeQualityPref(profileOrder ?? row?.streamQualityOrder),
  };
}

async function resolveImdbId(
  ctx: UserContext,
  ref: ParsedStreamRef,
  type: StreamType
): Promise<string | undefined> {
  if (ref.tmdbId.startsWith("tt")) {
    return ref.tmdbId;
  }
  if (!(ctx.tmdbToken && NUMERIC_ID_RE.test(ref.tmdbId))) {
    return;
  }
  return await findImdbId(ctx.tmdbToken, ref.tmdbId, type).catch(
    () => undefined
  );
}

/**
 * El episodio siguiente según TMDB, para el `prefetch` de los addons Onevid.
 * `undefined` si no se puede saber; el addon recibe entonces una suposición.
 */
async function resolveNextEpisode(
  ctx: UserContext,
  ref: ParsedStreamRef,
  type: StreamType
): Promise<EpisodeRef | null | undefined> {
  if (
    type !== "series" ||
    ref.season === undefined ||
    ref.episode === undefined ||
    !(ctx.tmdbToken && NUMERIC_ID_RE.test(ref.tmdbId))
  ) {
    return;
  }
  const seasons = await fetchTvSeasonEpisodeCounts(
    ctx.tmdbToken,
    ref.tmdbId
  ).catch(() => undefined);
  return seasons
    ? nextEpisodeFromSeasons(seasons, ref.season, ref.episode)
    : undefined;
}

export async function POST(request: Request) {
  try {
    const session = await auth.api.getSession({ headers: await headers() });

    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const limited = await checkRateLimitDb(
      `stream-sources:${session.user.id}`,
      30,
      60_000
    );
    if (!limited.ok) return rateLimitResponse(limited.retryAfter);
  const kids = await activeProfileIsKids(session.user.id, request);
    scheduleManifestRefresh(session.user.id);

    let body: RequestBody = {};
    try {
      body = (await request.json()) as RequestBody;
    } catch {
      return Response.json({ error: "Invalid request body" }, { status: 400 });
    }

    const id = typeof body.id === "string" ? body.id.trim() : "";
    const type = body.type === "series" ? "series" : "movie";
    const firstOnly = body.firstOnly === true;
    const playbackHeaders = parsePlaybackHeaderNames(body.playbackHeaders);

    if (!id || id.length > 512) {
      return Response.json(
        { error: "Missing or invalid id parameter" },
        { status: 400 }
      );
    }

    // IDs de catálogos de addons con ids propios: no hay TMDB/IMDb, se consulta solo
    // el addon dueño con su id propio.
    const addonRef = parseAddonStreamId(id);
    if (addonRef && kids) {
      return Response.json({ error: "kids_restricted" }, { status: 403 });
    }
    if (addonRef) {
      const [addon] = await db
        .select({
          id: oneVidAddon.id,
          manifestName: oneVidAddon.manifestName,
          baseUrl: oneVidAddon.baseUrl,
          supportsOnevid: oneVidAddon.supportsOnevid,
          capabilities: oneVidAddon.capabilities,
          authToken: oneVidAddon.authToken,
        })
        .from(oneVidAddon)
        .where(
          and(
            eq(oneVidAddon.id, addonRef.addonId),
            eq(oneVidAddon.userId, session.user.id)
          )
        )
        .limit(1);
      if (!addon) {
        return Response.json(
          { error: "Addon not found for this media" },
          { status: 404 }
        );
      }
      const ctx = await loadUserContext(
        session.user.id,
        activeProfileIdFromRequest(request)
      );
      const { sources, addonErrors } = await fetchOwnIdSources({
        addon: withAddonToken(addon),
        debridProvider: ctx.debridProvider,
        episode: addonRef.episode,
        fetchImpl: safeFetch,
        playbackHeaders,
        rawId: addonRef.rawId,
        season: addonRef.season,
        type,
      });
      const sorted = sortSourcesByQuality(sources, ctx.qualityPref);
      return Response.json({
        sources: firstOnly ? sorted.slice(0, 1) : sorted,
        totalAddonsTried: 1,
        addonErrors,
      } as AggregatedStreamResponse);
    }

    const ref = parseStreamId(id, type);
    if (!ref) {
      return Response.json({ error: "Unsupported id format" }, { status: 400 });
    }

    const [installed, ctx] = await Promise.all([
      db
        .select({
          id: oneVidAddon.id,
          manifestName: oneVidAddon.manifestName,
          baseUrl: oneVidAddon.baseUrl,
          supportsStreams: oneVidAddon.supportsStreams,
          supportsStremioStreams: oneVidAddon.supportsStremioStreams,
          supportsOnevid: oneVidAddon.supportsOnevid,
          capabilities: oneVidAddon.capabilities,
          authToken: oneVidAddon.authToken,
        })
        .from(oneVidAddon)
        .where(eq(oneVidAddon.userId, session.user.id)),
      loadUserContext(session.user.id, activeProfileIdFromRequest(request)),
    ]);
    if (kids) {
      const allowed = await isKidsSafeStreamId(
        ctx.tmdbToken,
        type,
        ref.tmdbId
      );
      if (!allowed) {
        return Response.json({ error: "kids_restricted" }, { status: 403 });
      }
    }

    // Un addon Onevid que solo da catálogos o subtítulos no se consulta.
    const addons = installed
      .filter(
        (addon) =>
          !addon.supportsOnevid ||
          onevidAddonCan(addon.capabilities, "streams")
      )
      .map(withAddonToken);

    // Resolve IMDb once and pass to addons (better matching on Stremio-style).
    const [imdbId, nextEpisode] = await Promise.all([
      resolveImdbId(ctx, ref, type),
      addons.some((addon) => addon.supportsOnevid)
        ? resolveNextEpisode(ctx, ref, type)
        : undefined,
    ]);

    const telemetry = createDispatchTelemetry();
    const startedAt = Date.now();
    const { sources, addonErrors } = await fetchAddonSources({
      addons,
      debridProvider: ctx.debridProvider,
      fetchImpl: safeFetch,
      imdbId,
      nextEpisode,
      firstOnly,
      playbackHeaders,
      ref,
      telemetry,
      type,
    });
    const sorted = sortSourcesByQuality(sources, ctx.qualityPref);

    if (addons.length > 0) {
      posthogServerCapture({
        event: "onevid_stream_sources_resolved",
        distinctId: session.user.id,
        properties: {
          addons_by_protocol: telemetry.addonsByProtocol,
          dropped_invalid: telemetry.droppedInvalid,
          dropped_unsupported: telemetry.droppedUnsupported,
          duration_ms: Date.now() - startedAt,
          error_codes: [...telemetry.errorCodes].sort(),
          failed_by_protocol: telemetry.failedByProtocol,
          // La fuente que el reproductor abre sin preguntar.
          first_source_protocol: sorted[0]
            ? (telemetry.protocolOf.get(sorted[0]) ?? null)
            : null,
          media_type: type,
          source_count: sorted.length,
          sources_by_protocol: telemetry.sourcesByProtocol,
        },
      }).catch(() => {
        /* ignore */
      });
    }

    return Response.json({
      // El orden lo pone el servidor y no cada cliente: la web y la app leen
      // este mismo endpoint, y `sources[0]` es la fuente que abre el
      // reproductor sin preguntar. Ordenar aquí deja las dos superficies
      // coherentes con lo que el usuario eligió en Configuración.
      sources: firstOnly ? sorted.slice(0, 1) : sorted,
      totalAddonsTried: addons.length,
      addonErrors,
    } as AggregatedStreamResponse);
  } catch (error) {
    console.error("Stream aggregation error:", error);
    return Response.json({ error: "Internal server error" }, { status: 500 });
  }
}
