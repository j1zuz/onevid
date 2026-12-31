/**
 * TorBox debrid integration.
 *
 * Solo expone el resolver (createtorrent + mylist + requestdl) que toma un
 * magnet y devuelve la URL HTTP directa playable. La búsqueda (Scraper API)
 * está deshabilitada porque el plan Essential no la incluye.
 *
 * Main API: https://api.torbox.app/v1/api
 * Auth:     Authorization: Bearer <apiKey>  (token= en /requestdl)
 */

import type { DebridStreamResult } from "@/lib/debrid";
import { magnetInfoHash, normalizeInfoHash } from "@/lib/magnet";
import { safeFetch } from "@/utils/ssrf-guard";

const MAIN_BASE = "https://api.torbox.app/v1/api";

const VIDEO_EXT_RE = /\.(mp4|mkv|webm|avi|mov|m4v|ts|flv|m3u8)$/i;

export type TorboxKeyStatus = "valid" | "invalid" | "unreachable";

export interface TorboxKeyInfo {
  /** Mensaje que dio TorBox, si lo hubo. No incluye credenciales. */
  detail: string | null;
  /** Plan de la cuenta (0 Free, 1 Essential, …), si TorBox lo devolvió. */
  plan: number | null;
  status: TorboxKeyStatus;
}

/**
 * La API key existe pero TorBox la rechaza (401/403). Se distingue del resto de
 * fallos para no decirle al usuario "fuente rota" cuando lo que falla es la
 * cuenta: el reproductor necesita ese motivo para mandarlo a Configuración.
 */
class TorboxAuthError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = "TorboxAuthError";
  }
}

/**
 * TorBox contestó algo que no es OK y el código viajaba en el cuerpo
 * (`error`/`detail`). Antes cualquier respuesta no-OK de `mylist` se trataba
 * como "biblioteca vacía" y la de `createtorrent` como "no se pudo agregar":
 * el motivo real se perdía y el usuario leía "puede no tener fuentes" aunque
 * la causa fuera su cupo o su plan.
 */
class TorboxApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number, detail: string) {
    super(detail || code || `HTTP ${status}`);
    this.name = "TorboxApiError";
    this.code = code;
    this.status = status;
  }
}

interface TorboxErrorEnvelope {
  data?: unknown;
  detail?: unknown;
  error?: unknown;
  success?: unknown;
}

async function throwIfTorboxAuthFailure(res: Response): Promise<void> {
  if (res.status !== 401 && res.status !== 403) {
    return;
  }
  const body = (await res
    .clone()
    .json()
    .catch(() => null)) as TorboxErrorEnvelope | null;
  const code = typeof body?.error === "string" ? body.error : "";
  // TorBox responde 401 para tokens con formato inválido y 403 AUTH_ERROR
  // cuando la verificación del token falla (token revocado/vencido).
  if (res.status === 401 || code === "BAD_TOKEN" || code === "AUTH_ERROR") {
    const detail =
      typeof body?.detail === "string" && body.detail.trim()
        ? body.detail.trim()
        : "TorBox rechazó la API key";
    throw new TorboxAuthError(detail);
  }
}

/**
 * Convierte una respuesta no-OK de TorBox en un error con su código. El código
 * es el que explica el rechazo (`DOWNLOAD_LIMIT`, `ACTIVE_LIMIT`, …), así que
 * no se descarta: viaja hasta la UI como motivo legible.
 */
async function torboxApiError(res: Response): Promise<TorboxApiError> {
  const body = (await res
    .clone()
    .json()
    .catch(() => null)) as TorboxErrorEnvelope | null;
  const code = typeof body?.error === "string" ? body.error : "";
  const detail = typeof body?.detail === "string" ? body.detail : "";
  return new TorboxApiError(code, res.status, detail);
}

/**
 * Motivo que se le muestra al usuario. Incluye el código de TorBox porque es
 * lo único que distingue "cuenta sin cupo" de "torrent sin fuentes"; sin él
 * volvíamos a adivinar.
 */
export function torboxUnavailableReason(code: string, status: number): string {
  const raw = code.trim() || `HTTP ${status}`;
  const upper = raw.toUpperCase();
  if (upper.includes("LIMIT")) {
    return `Tu cuenta de TorBox llegó a su límite de descargas (${raw}). Revisa tu plan o tus descargas activas en Configuración.`;
  }
  if (upper.includes("DUPLICATE")) {
    return "El torrent ya está en tu cuenta de TorBox, pero no se pudo leer su archivo. Reintenta en unos segundos.";
  }
  if (upper.includes("AUTH") || upper.includes("TOKEN") || status === 401) {
    return "TorBox rechazó la API key (token vencido o revocado). Reconéctala en Configuración.";
  }
  return `TorBox rechazó la petición (${raw}). Revisa tu cuenta en Configuración.`;
}

/**
 * Comprueba la API key contra `GET /user/me` antes de guardarla. Antes de esto
 * cualquier token se aceptaba: una key vencida quedaba "conectada" y el fallo
 * aparecía recién al reproducir, como un 502 sin explicación.
 *
 * `unreachable` (red caída, 5xx de TorBox) NO significa key inválida: el
 * llamador puede decidir guardarla igual y reintentar más tarde.
 */
export async function validateTorboxKey(
  apiKey: string
): Promise<TorboxKeyInfo> {
  try {
    const res = await safeFetch(
      `${MAIN_BASE}/user/me`,
      {
        method: "GET",
        headers: {
          accept: "application/json",
          authorization: `Bearer ${apiKey}`,
        },
      },
      // Es una comprobación de UI: no debe colgar la página 10 s si TorBox no
      // responde (en ese caso se trata como "unreachable" y no se bloquea).
      { timeoutMs: 4_000 }
    );
    const body = (await res
      .json()
      .catch(() => null)) as TorboxErrorEnvelope | null;
    const detail =
      typeof body?.detail === "string" && body.detail.trim()
        ? body.detail.trim()
        : null;

    if (res.ok && body?.success !== false) {
      const data =
        body?.data && typeof body.data === "object"
          ? (body.data as { plan?: unknown })
          : null;
      return {
        status: "valid",
        detail: null,
        plan: typeof data?.plan === "number" ? data.plan : null,
      };
    }

    const code = typeof body?.error === "string" ? body.error : "";
    if (
      res.status === 401 ||
      res.status === 403 ||
      code === "BAD_TOKEN" ||
      code === "AUTH_ERROR"
    ) {
      return { status: "invalid", detail, plan: null };
    }
    return { status: "unreachable", detail, plan: null };
  } catch {
    return { status: "unreachable", detail: null, plan: null };
  }
}

export interface ResolvedStream {
  fileName?: string;
  fileSize?: number;
  url: string;
}

interface CreateTorrentEnvelope {
  data?: { torrent_id?: unknown; hash?: unknown };
  success?: boolean;
}

interface FileItem {
  id?: unknown;
  mimetype?: unknown;
  name?: unknown;
  s3_path?: unknown;
  size?: unknown;
}

interface TorrentItem {
  download_finished?: unknown;
  download_present?: unknown;
  download_state?: unknown;
  files?: FileItem[];
  hash?: unknown;
  id?: unknown;
  progress?: unknown;
}

interface MylistEnvelope {
  data?: TorrentItem | TorrentItem[] | null;
  success?: boolean;
}

/**
 * Resultado de resolver un magnet. `preparing` significa que el torrent ya está
 * en la cuenta pero TorBox todavía no terminó de bajarlo: no es un error, hay
 * que esperar en vez de devolver un 502 que el usuario lee como "fuente rota".
 */
export type TorboxStreamResult = DebridStreamResult;

// Estados en los que TorBox ya sirve el archivo por HTTP. `downloading` NO está
// aquí a propósito: en ese estado el CDN puede devolver 403 en el rango pedido.
const TORRENT_READY_STATES = new Set([
  "cached",
  "completed",
  "finished",
  "seeding",
  "uploading",
]);

interface RequestDlEnvelope {
  data?: unknown;
  success?: boolean;
}

function isVideoFile(file: FileItem): boolean {
  const name = typeof file.name === "string" ? file.name : "";
  const mime = typeof file.mimetype === "string" ? file.mimetype : "";
  return VIDEO_EXT_RE.test(name) || mime.startsWith("video/");
}

function pickBiggestVideoFile(files: FileItem[]): FileItem | null {
  let best: FileItem | null = null;
  let bestSize = -1;
  for (const f of files) {
    if (!isVideoFile(f)) {
      continue;
    }
    const sz = typeof f.size === "number" ? f.size : 0;
    if (sz > bestSize) {
      best = f;
      bestSize = sz;
    }
  }
  return best;
}

/**
 * Normaliza un info-hash a hex minúscula. Vive en `lib/magnet.ts` porque lo
 * comparten todos los proveedores debrid; se re-exporta acá por compatibilidad
 * con los consumidores históricos de `lib/torbox`.
 */
export { normalizeInfoHash } from "@/lib/magnet";

// `mylist` devuelve el objeto completo de cada torrent (incluidos `files` y
// `magnet`): una biblioteca de 1000 torrents pesa ~8.9 MB y `safeFetch` corta
// el cuerpo a 2 MiB (SafeFetchError "too-large"). Antes se pedía la lista
// entera, así que cualquier cuenta con biblioteca grande fallaba con 502 al
// resolver un magnet. Se pagina con `limit`/`offset` (soportados por TorBox) y,
// para la búsqueda por hash, se pide `files=false`: la página baja de ~2.4 MB a
// ~0.1 MB y deja de depender de cuántos ficheros tenga cada torrent (el detalle
// del torrent elegido se pide aparte, con sus ficheros).
const MYLIST_PAGE_SIZE = 500;
// Páginas de 500 sin `files` rondan los 500 KB: 10 páginas cubren 5000
// torrents sin acercarse al tope del cuerpo. Si el hash no aparece, el flujo
// sigue con `createtorrent`.
const MYLIST_MAX_PAGES = 10;
// Tope propio de `mylist`: una página de 500 sin ficheros ronda los 500 KB,
// pero el detalle (`id=…`) sí trae la lista de ficheros de un pack de temporada.
const MYLIST_MAX_BODY_BYTES = 4 * 1024 * 1024;

function mylistItems(data: MylistEnvelope["data"]): TorrentItem[] {
  if (Array.isArray(data)) {
    return data;
  }
  return data && typeof data === "object" ? [data] : [];
}

async function mylist(
  apiKey: string,
  options: {
    id?: number;
    limit?: number;
    offset?: number;
    /** `false` omite `files` (páginas mucho más ligeras para escanear). */
    files?: boolean;
  } = {}
): Promise<TorrentItem[]> {
  const { id, limit, offset, files } = options;
  const url = new URL(`${MAIN_BASE}/torrents/mylist`);
  url.searchParams.set("bypass_cache", "true");
  if (id !== undefined) {
    url.searchParams.set("id", String(id));
  }
  if (limit !== undefined) {
    url.searchParams.set("limit", String(limit));
  }
  if (offset !== undefined) {
    url.searchParams.set("offset", String(offset));
  }
  if (files === false) {
    // Para buscar por hash no hacen falta los ficheros de cada torrent: una
    // página de 100 con `files` llegó a pesar 2.4 MB y `safeFetch` la abortaba.
    url.searchParams.set("files", "false");
  }

  const res = await safeFetch(
    url.toString(),
    {
      method: "GET",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${apiKey}`,
      },
    },
    { maxBodyBytes: MYLIST_MAX_BODY_BYTES }
  );
  if (!res.ok) {
    await throwIfTorboxAuthFailure(res);
    throw await torboxApiError(res);
  }
  const data = (await res.json().catch(() => ({}))) as MylistEnvelope;
  return mylistItems(data.data);
}

async function findTorrentByHash(
  apiKey: string,
  infoHashHex: string
): Promise<TorrentItem | null> {
  for (let page = 0; page < MYLIST_MAX_PAGES; page++) {
    const torrents = await mylist(apiKey, {
      limit: MYLIST_PAGE_SIZE,
      offset: page * MYLIST_PAGE_SIZE,
      files: false,
    });
    for (const torrent of torrents) {
      if (typeof torrent.hash !== "string") {
        continue;
      }
      if (torrent.hash.trim().toLowerCase() === infoHashHex) {
        return torrent;
      }
    }
    // Última página: no hay más que recorrer.
    if (torrents.length < MYLIST_PAGE_SIZE) {
      return null;
    }
  }
  return null;
}

async function getTorrent(
  apiKey: string,
  torrentId: number
): Promise<TorrentItem | null> {
  const [torrent] = await mylist(apiKey, { id: torrentId });
  return torrent ?? null;
}

function torrentReadiness(torrent: TorrentItem): {
  progress: number | null;
  ready: boolean;
  state: string | null;
} {
  const state =
    typeof torrent.download_state === "string"
      ? torrent.download_state.trim().toLowerCase()
      : null;
  const ready =
    torrent.download_present === true ||
    torrent.download_finished === true ||
    (state !== null && TORRENT_READY_STATES.has(state));

  let progress: number | null = null;
  if (typeof torrent.progress === "number" && Number.isFinite(torrent.progress)) {
    const normalized = torrent.progress > 1 ? torrent.progress / 100 : torrent.progress;
    progress = Math.min(1, Math.max(0, normalized));
  }

  return { progress, ready, state };
}

async function createTorrentFromMagnet(
  apiKey: string,
  magnet: string
): Promise<number | null> {
  const body = new FormData();
  body.append("magnet", magnet);
  body.append("allow_zip", "false");
  body.append("as_queued", "false");

  const res = await safeFetch(`${MAIN_BASE}/torrents/createtorrent`, {
    method: "POST",
    headers: {
      accept: "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body,
  });
  if (!res.ok) {
    await throwIfTorboxAuthFailure(res);
    throw await torboxApiError(res);
  }
  const data = (await res.json().catch(() => ({}))) as CreateTorrentEnvelope;
  const id = data.data?.torrent_id;
  return typeof id === "number" ? id : null;
}

async function requestDownloadUrl(
  apiKey: string,
  torrentId: number,
  fileId: number
): Promise<string | null> {
  const url = new URL(`${MAIN_BASE}/torrents/requestdl`);
  url.searchParams.set("token", apiKey);
  url.searchParams.set("torrent_id", String(torrentId));
  url.searchParams.set("file_id", String(fileId));
  url.searchParams.set("zip", "false");
  url.searchParams.set("redirect", "false");

  const res = await safeFetch(url.toString(), {
    method: "GET",
    headers: { accept: "application/json" },
  });
  if (!res.ok) {
    await throwIfTorboxAuthFailure(res);
    throw await torboxApiError(res);
  }
  const data = (await res.json().catch(() => ({}))) as RequestDlEnvelope;
  return typeof data.data === "string" ? data.data : null;
}

/**
 * Resuelve un magnet a una URL HTTP del CDN de TorBox, sin crear torrents
 * duplicados.
 *
 * Orden:
 *  1. Si el torrent ya está en la cuenta (mismo info-hash) se reutiliza. Antes
 *     se llamaba siempre a `createtorrent`, que falla con un duplicado → 502
 *     aunque el archivo estuviera listo para descargar.
 *  2. Si no está, se crea y se espera a que TorBox tenga el archivo. Mientras
 *     tanto se devuelve `preparing` (con estado y progreso) en vez de un error:
 *     el cliente puede mostrar "preparando en debrid…" y reintentar.
 *  3. `requestdl` se intenta igual aunque el torrent figure en descarga: TorBox
 *     sirve por streaming lo que ya tiene, y así no se pierde ese caso.
 */
export async function resolveTorboxStream(params: {
  apiKey: string;
  magnet: string;
}): Promise<TorboxStreamResult> {
  try {
    return await resolveTorboxStreamUnchecked(params);
  } catch (error) {
    if (error instanceof TorboxAuthError) {
      // El motivo viaja al endpoint y de ahí a la UI: "conecta tu cuenta" no
      // se puede deducir de un 502.
      return {
        status: "unavailable",
        reason: "La API key de debrid fue rechazada (token vencido o revocado)",
      };
    }
    if (error instanceof TorboxApiError) {
      return {
        status: "unavailable",
        reason: torboxUnavailableReason(error.code, error.status),
      };
    }
    throw error;
  }
}

async function resolveTorboxStreamUnchecked(params: {
  apiKey: string;
  magnet: string;
}): Promise<TorboxStreamResult> {
  const { apiKey, magnet } = params;
  const rawHash = magnetInfoHash(magnet);
  const infoHash = rawHash ? normalizeInfoHash(rawHash) : null;

  let torrent = infoHash ? await findTorrentByHash(apiKey, infoHash) : null;

  if (!torrent) {
    let createdId: number | null = null;
    let createError: TorboxApiError | null = null;
    try {
      createdId = await createTorrentFromMagnet(apiKey, magnet);
    } catch (error) {
      if (!(error instanceof TorboxApiError)) {
        throw error;
      }
      createError = error;
    }
    if (createdId === null) {
      // Puede haber fallado justo por duplicado (carrera con otra pestaña): se
      // vuelve a buscar antes de dar el fallo por definitivo.
      torrent = infoHash ? await findTorrentByHash(apiKey, infoHash) : null;
      if (!torrent && createError) {
        throw createError;
      }
      if (!torrent) {
        return {
          status: "unavailable",
          reason:
            "TorBox no pudo agregar el magnet (puede no tener fuentes o exceder el límite de descargas activas)",
        };
      }
    } else {
      torrent = await getTorrent(apiKey, createdId);
    }
  }

  if (!torrent) {
    return { status: "preparing", progress: null, state: null };
  }

  const torrentId = typeof torrent.id === "number" ? torrent.id : null;
  if (torrentId === null) {
    return { status: "unavailable" };
  }
  // `mylist` sin `id` (la búsqueda por hash) no garantiza traer los archivos:
  // se pide el detalle para no declarar "preparing" un torrent que ya está
  // listo solo porque no vimos la lista de ficheros.
  const detail = (await getTorrent(apiKey, torrentId)) ?? torrent;
  const readiness = torrentReadiness(detail);
  const files = Array.isArray(detail.files) ? detail.files : [];
  const best = pickBiggestVideoFile(files);

  if (best) {
    const fileId = typeof best.id === "number" ? best.id : null;
    if (fileId !== null) {
      const url = await requestDownloadUrl(apiKey, torrentId, fileId);
      if (url) {
        return {
          status: "ready",
          stream: {
            url,
            fileName: typeof best.name === "string" ? best.name : undefined,
            fileSize: typeof best.size === "number" ? best.size : undefined,
          },
        };
      }
    }
  }

  // Sin archivo servible: si TorBox todavía está bajándolo es `preparing`; si
  // ya terminó y aun así no hay link, es un fallo real.
  return readiness.ready
    ? {
        status: "unavailable",
        reason: "TorBox terminó el torrent pero no entregó un link reproducible",
      }
    : {
        status: "preparing",
        progress: readiness.progress,
        state: readiness.state,
      };
}
