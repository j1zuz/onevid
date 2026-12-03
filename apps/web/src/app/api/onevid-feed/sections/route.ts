/**
 * Feed de inicio ya resuelto (filas + items + hero) en UNA request.
 *
 * Existe para la app mobile: su pantalla de Inicio pinta el mismo feed que el
 * usuario configuró en la web, y resolverlo desde el cliente serían 1 + N
 * requests (una por fila, hasta FEED_MAX_ROWS) cada una repitiendo sesión y
 * token TMDB. En una TV con wifi lenta eso se nota, así que la orquestación se
 * queda en el servidor. Aquí `resolveFeed` entrega hero + filas en una sola
 * espera; /home usa las piezas por separado (`resolveHero` +
 * `resolveFeedSections`) para transmitir las filas sin bloquear su LCP.
 */

import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { activeProfileIsKids } from "@/lib/onevid-profile";
import { checkRateLimitDb } from "@/lib/rate-limit-db";
import { rateLimitResponse } from "@/lib/rate-limit";
import { oneVid, oneVidAddon } from "@/lib/auth-schema";
import { db } from "@/lib/db";
import { readAddonToken } from "@/lib/secret-box";
import {
  type FeedSurface,
  getDefaultRows,
  parseFeedRows,
} from "@/lib/onevid-feed";
import {
  repairLiveRowSources,
  resolveFeed,
  resolveFeedSections,
  resolveHero,
} from "@/lib/onevid-feed-sections";
import { listLiveTvSources } from "@/lib/live-tv-server";
import { getTmdbReadToken } from "@/lib/onevid-tmdb";
import { posthogServerCapture } from "@/lib/posthog-server";
import { getServerT } from "@/lib/server-t";
import {
  getNetworkOptions,
  getTmdbLocale,
  getTmdbRegion,
  isKidsSafeMedia,
  TmdbAuthError,
  TmdbNetworkError,
} from "@/lib/tmdb";

/** Tope defensivo: TMDB sirve 20 por página y no pedimos más de una. */
const MAX_ITEMS_PER_ROW = 20;

export async function GET(request: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });

  if (!session?.user?.id) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  const limited = await checkRateLimitDb(`feed-sections:${session.user.id}`, 30, 60_000);
  if (!limited.ok) return rateLimitResponse(limited.retryAfter);

  const kids = await activeProfileIsKids(session.user.id, request);
  const tmdbToken = getTmdbReadToken();
  if (!tmdbToken) {
    return NextResponse.json(
      { error: "TMDB token not configured" },
      { status: 400 }
    );
  }

  const surface: FeedSurface =
    request.nextUrl.searchParams.get("surface") === "discover"
      ? "discover"
      : "home";

  const [[row], addonRows] = await Promise.all([
    db
      .select({
        discoverRows: oneVid.discoverRows,
        feedRows: oneVid.feedRows,
      })
      .from(oneVid)
      .where(eq(oneVid.userId, session.user.id))
      .limit(1),
    db
      .select({
        id: oneVidAddon.id,
        baseUrl: oneVidAddon.baseUrl,
        manifestName: oneVidAddon.manifestName,
        catalogs: oneVidAddon.catalogs,
        supportsOnevid: oneVidAddon.supportsOnevid,
        authToken: oneVidAddon.authToken,
      })
      .from(oneVidAddon)
      .where(eq(oneVidAddon.userId, session.user.id)),
  ]);
  const addonsById = new Map(
    addonRows.map((addon) => [
      addon.id,
      {
        baseUrl: addon.baseUrl,
        catalogs: addon.catalogs ?? [],
        manifestName: addon.manifestName,
        supportsOnevid: addon.supportsOnevid,
        token: readAddonToken(addon.authToken),
      },
    ])
  );

  const parsed = parseFeedRows(
    surface === "discover" ? row?.discoverRows : row?.feedRows
  );
  const rows = parsed?.length ? parsed : getDefaultRows(surface);

  // Autorreparación de filas de Live TV con una fuente borrada: se reescriben
  // con la fuente más reciente y se persisten para que el cliente no siga
  // pidiendo el id viejo (que devuelve 404).
  const liveSourceList = rows.some((entry) => entry.type === "live")
    ? await listLiveTvSources(session.user.id)
    : [];
  const liveSourceIds = liveSourceList.map((source) => source.id);
  const repairedRows = repairLiveRowSources(
    rows,
    liveSourceIds,
    liveSourceIds[liveSourceIds.length - 1]
  );
  if (repairedRows) {
    await db
      .update(oneVid)
      .set(
        surface === "discover"
          ? { discoverRows: repairedRows }
          : { feedRows: repairedRows }
      )
      .where(eq(oneVid.userId, session.user.id));
  }
  const effectiveRows = repairedRows ?? rows;
  const liveSourcesById =
    liveSourceList.length > 0
      ? new Map(liveSourceList.map((source) => [source.id, source.name]))
      : undefined;

  const requestedLimit = Number(
    request.nextUrl.searchParams.get("limit") ?? Number.NaN
  );
  const itemsPerRow =
    Number.isInteger(requestedLimit) && requestedLimit > 0
      ? Math.min(requestedLimit, MAX_ITEMS_PER_ROW)
      : undefined;

  const { locale: appLocale, t } = await getServerT();

  // Carga progresiva en la app: `only=hero` resuelve solo el carrusel (lo
  // primero que se pinta) y `only=sections` solo las filas. Sin `only` se
  // devuelve todo junto, como antes (compatible con clientes antiguos).
  const only = request.nextUrl.searchParams.get("only");

  try {
    if (only === "hero") {
      const heroResult = await resolveHero({
        tmdbLocale: getTmdbLocale(appLocale),
        tmdbRegion: getTmdbRegion(appLocale),
        token: tmdbToken,
      });
      if (heroResult.authFailed) {
        return NextResponse.json(
          { error: "TMDB token invalid or expired" },
          { status: 401 }
        );
      }
      return NextResponse.json({
        configured: parsed !== null,
        error: null,
        hero: kids
          ? heroResult.hero.filter(isKidsSafeMedia)
          : heroResult.hero,
        sections: [],
      });
    }

    if (only === "sections") {
      const sectionsResult = await resolveFeedSections({
        addonsById,
        itemsPerRow,
        kids,
        liveSourcesById,
        networksById: new Map(getNetworkOptions().map((n) => [n.id, n])),
        rows: effectiveRows,
        t,
        tmdbLocale: getTmdbLocale(appLocale),
        tmdbRegion: getTmdbRegion(appLocale),
        token: tmdbToken,
      });
      if (sectionsResult.authFailed) {
        return NextResponse.json(
          { error: "TMDB token invalid or expired" },
          { status: 401 }
        );
      }
      posthogServerCapture({
        event: "onevid_feed_sections_requested",
        distinctId: session.user.id,
        properties: {
          configured: parsed !== null,
          row_count: rows.length,
          section_count: sectionsResult.sections.length,
          surface,
        },
      }).catch(() => {
        /* ignore */
      });
      return NextResponse.json({
        configured: parsed !== null,
        error: sectionsResult.allRowsFailed ? "network" : null,
        hero: [],
        sections: sectionsResult.sections,
      });
    }

    const feed = await resolveFeed({
      addonsById,
      itemsPerRow,
      kids,
      liveSourcesById,
      networksById: new Map(getNetworkOptions().map((n) => [n.id, n])),
      rows: effectiveRows,
      t,
      tmdbLocale: getTmdbLocale(appLocale),
      tmdbRegion: getTmdbRegion(appLocale),
      token: tmdbToken,
    });

    if (feed.error === "auth") {
      return NextResponse.json(
        { error: "TMDB token invalid or expired" },
        { status: 401 }
      );
    }

    posthogServerCapture({
      event: "onevid_feed_sections_requested",
      distinctId: session.user.id,
      properties: {
        configured: parsed !== null,
        row_count: rows.length,
        section_count: feed.sections.length,
        surface,
      },
    }).catch(() => {
      /* ignore */
    });

    return NextResponse.json({
      configured: parsed !== null,
      error: feed.error,
      hero: feed.hero,
      sections: feed.sections,
    });
  } catch (error) {
    // resolveFeed absorbe los fallos por fila; esto solo salta si revienta algo
    // transversal (p. ej. el token muere al resolver el hero).
    if (error instanceof TmdbAuthError) {
      return NextResponse.json(
        { error: "TMDB token invalid or expired" },
        { status: 401 }
      );
    }
    if (error instanceof TmdbNetworkError) {
      return NextResponse.json(
        { error: "Failed to connect to TMDB" },
        { status: 502 }
      );
    }
    console.error("[onevid] /api/onevid-feed/sections falló:", error);
    return NextResponse.json({ error: "Failed to fetch" }, { status: 500 });
  }
}
