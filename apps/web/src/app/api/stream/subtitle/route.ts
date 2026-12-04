import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { rateLimitResponse } from "@/lib/rate-limit";
import { checkRateLimitDb } from "@/lib/rate-limit-db";
import {
  decodeSubtitleBytes,
  readSubtitleProxyUrl,
  srtToVtt,
} from "@/lib/subtitle-proxy";
import { safeFetch } from "@/utils/ssrf-guard";

export const runtime = "nodejs";

function failure(status: number): Response {
  // Sin detalle: el `<track>` no lo muestra y puede incluir hosts internos.
  return new Response(null, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

/**
 * Sirve como WebVTT un subtítulo SRT de un addon. Solo acepta una URL que
 * `/api/stream/subtitles` firmó para este usuario.
 */
export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return failure(401);
  }

  const url = readSubtitleProxyUrl(
    new URL(request.url).searchParams,
    session.user.id
  );
  if (!url) {
    return failure(403);
  }

  const limited = await checkRateLimitDb(
    `stream-subtitle:${session.user.id}`,
    120,
    60_000
  );
  if (!limited.ok) return rateLimitResponse(limited.retryAfter);

  let vtt: string | null;
  try {
    // Sin cookies ni token: es un archivo de un tercero, no una llamada al
    // protocolo del addon.
    const res = await safeFetch(url, {
      headers: { accept: "text/vtt, application/x-subrip, text/plain, */*" },
      method: "GET",
    });
    if (!res.ok) {
      return failure(502);
    }
    vtt = srtToVtt(decodeSubtitleBytes(new Uint8Array(await res.arrayBuffer())));
  } catch {
    return failure(502);
  }
  if (!vtt) {
    return failure(502);
  }

  return new Response(vtt, {
    headers: {
      "Cache-Control": "private, max-age=3600",
      "Content-Type": "text/vtt; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
