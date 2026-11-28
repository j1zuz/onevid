import { headers } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getIntroSegments, type IntroMediaType } from "@/lib/introdb";
import { checkRateLimitDb } from "@/lib/rate-limit-db";
import { rateLimitResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 10;

function parseType(value: string | null): IntroMediaType | null {
  if (value === "movie") {
    return "movie";
  }
  if (value === "series") {
    return "series";
  }
  return null;
}

/**
 * Proxy autenticado hacia IntroDB.
 *
 * El cliente nunca llama a `api.introdb.app` directamente: su CORS solo admite
 * `https://introdb.app`. Aquí se resuelve el IMDb id desde TMDB, se cachea y
 * se devuelve un fallo suave (`available:false`) para no romper el reproductor.
 */
export async function GET(request: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const limited = await checkRateLimitDb(
    `introdb:${session.user.id}`,
    60,
    60_000
  );
  if (!limited.ok) {
    return rateLimitResponse(limited.retryAfter);
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id")?.trim();
  const type = parseType(searchParams.get("type"));
  if (!id || !type) {
    return NextResponse.json(
      { error: "Missing or invalid id/type" },
      { status: 400 }
    );
  }

  const rawSeason = searchParams.get("season");
  const rawEpisode = searchParams.get("episode");
  const season = rawSeason ? Number(rawSeason) : undefined;
  const episode = rawEpisode ? Number(rawEpisode) : undefined;

  if (type === "series") {
    // El id compuesto (`id:temporada:episodio`) ya trae los números; el resto
    // debe mandarlos por query.
    const compoundId = /^(tt[0-9]{7,8}|[0-9]+):[0-9]+:[0-9]+$/.test(id);
    if (
      !compoundId &&
      (!Number.isInteger(season) ||
        (season ?? 0) < 1 ||
        !Number.isInteger(episode) ||
        (episode ?? 0) < 1)
    ) {
      return NextResponse.json(
        { error: "Invalid season or episode" },
        { status: 400 }
      );
    }
  }

  const imdbId = searchParams.get("imdbId")?.trim() || undefined;
  const result = await getIntroSegments({
    id,
    type,
    ...(season !== undefined ? { season } : {}),
    ...(episode !== undefined ? { episode } : {}),
    ...(imdbId ? { imdbId } : {}),
  });

  return NextResponse.json(result, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
