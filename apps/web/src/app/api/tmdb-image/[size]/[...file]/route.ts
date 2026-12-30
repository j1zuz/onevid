import { NextResponse } from "next/server";
import { clientIp } from "@/lib/client-ip";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

const TMDB_IMAGE_BASE = "https://image.tmdb.org/t/p";
const ALLOWED_SIZES = new Set([
  "w45",
  "w92",
  "w154",
  "w185",
  "w300",
  "w342",
  "w500",
  "w780",
  "w1280",
  "original",
]);
const SAFE_FILE_RE =
  /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*\.(?:jpe?g|png|webp|svg)$/i;
// Los Términos de la API de TMDB (§1.C) prohíben cachear su contenido más de
// 6 meses, así que el tope es 180 días y no un año.
const SIX_MONTHS_SECONDS = 60 * 60 * 24 * 180;

// El Service Worker cachea imágenes del mismo origen; este endpoint además
// guarda la copia en la caché del edge (Cache API) para que otro usuario que
// pida la misma imagen la reciba desde Cloudflare sin volver a TMDB.
interface WorkerCacheStorage extends CacheStorage {
  default?: Cache;
}

function getEdgeCache(): Cache | null {
  const storage = (globalThis as { caches?: WorkerCacheStorage }).caches;
  return storage?.default ?? null;
}

function imageResponse(body: ArrayBuffer, contentType: string) {
  return new Response(body, {
    status: 200,
    headers: {
      "Cache-Control": `public, max-age=${SIX_MONTHS_SECONDS}`,
      "Content-Length": String(body.byteLength),
      "Content-Type": contentType,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function GET(
  request: Request,
  context: { params: Promise<{ size: string; file?: string[] }> }
) {
  const { size, file } = await context.params;
  const filename = (file ?? []).join("/");

  if (!ALLOWED_SIZES.has(size) || !SAFE_FILE_RE.test(filename)) {
    return NextResponse.json({ error: "Invalid image path" }, { status: 400 });
  }

  // Proxy público: el limitador en memoria corta el abuso sin abrir una
  // conexión a la base de datos por imagen (el Worker omite la BD aquí).
  const limited = checkRateLimit(
    `tmdb-image:ip:${clientIp(request)}`,
    600,
    60_000
  );
  if (!limited.ok) {
    return rateLimitResponse(limited.retryAfter);
  }

  const requestUrl = new URL(request.url);
  const cacheKey = new Request(
    `${requestUrl.origin}/api/tmdb-image/${size}/${filename}`
  );
  const cache = getEdgeCache();

  if (cache) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) {
        return cached;
      }
    } catch {
      /* sin Cache API: se sigue al origen */
    }
  }

  let upstream: Response;
  try {
    upstream = await fetch(`${TMDB_IMAGE_BASE}/${size}/${filename}`, {
      headers: {
        accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
        "User-Agent": "Onevid/1.0 (+https://onevid.hackw.tech)",
      },
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    return NextResponse.json({ error: "Image upstream error" }, { status: 502 });
  }

  if (!upstream.ok) {
    return NextResponse.json(
      { error: "Image not found" },
      { status: upstream.status === 404 ? 404 : 502 }
    );
  }

  const body = await upstream.arrayBuffer();
  const response = imageResponse(
    body,
    upstream.headers.get("content-type") ?? "image/jpeg"
  );

  if (cache) {
    try {
      await cache.put(cacheKey, response.clone());
    } catch {
      /* la imagen ya se devuelve aunque no se pueda cachear */
    }
  }

  return response;
}
