import { headers } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { clientIp } from "@/lib/client-ip";
import { checkRateLimitDb } from "@/lib/rate-limit-db";
import { rateLimitResponse } from "@/lib/rate-limit";
import { getTmdbReadToken } from "@/lib/onevid-tmdb";
import { getServerT } from "@/lib/server-t";
import { fetchTrailerKey, getTmdbLocale } from "@/lib/tmdb";

export async function GET(request: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  const userId = session?.user?.id ?? null;

  // El tráiler también se muestra en la ficha pública.
  const limited = await checkRateLimitDb(
    userId ? `tmdb-trailer:${userId}` : `tmdb-trailer:ip:${clientIp(request)}`,
    30,
    60_000
  );
  if (!limited.ok) return rateLimitResponse(limited.retryAfter);

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id")?.trim();
  const type = searchParams.get("type")?.trim();

  if (!id || (type !== "movie" && type !== "series")) {
    return NextResponse.json({ trailer: null });
  }

  const token = getTmdbReadToken();

  if (!token) {
    return NextResponse.json({ trailer: null });
  }

  try {
    const { locale: appLocale } = await getServerT();
    const tmdbLocale = getTmdbLocale(appLocale);
    const trailer = await fetchTrailerKey(token, type, id, tmdbLocale);
    return NextResponse.json({ trailer: trailer ?? null });
  } catch {
    return NextResponse.json({ trailer: null });
  }
}
