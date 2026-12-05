import { OnevidProtocolError } from "../errors";
import {
  type ParsedCatalogPage,
  type ParsedLiveChannels,
  type ParsedLiveEpg,
  type ParsedStreams,
  type ParsedSubtitles,
  parseCatalogPage,
  parseErrorResponse,
  parseLiveChannelsPage,
  parseLiveEpgResponse,
  parseManifest,
  parseStreamLines,
  parseStreamsResponse,
  parseSubtitlesResponse,
} from "../parse";
import type {
  LiveChannelsRequest,
  LiveEpgRequest,
  Manifest,
  MediaType,
  OnevidError,
  PlaybackEvent,
  StreamsRequest,
  SubtitlesRequest,
} from "../schemas";

/** `fetch` reducido a lo que usa el cliente. El host pasa aquí su `fetch` con guardia. */
export type ClientFetch = (
  url: string,
  init?: RequestInit
) => Promise<Response>;

export interface ClientOptions {
  /** URL base del addon, sin `/v1/...`. */
  baseUrl: string;
  /** Por defecto, el `fetch` global. */
  fetch?: ClientFetch;
  /** Token del addon. Se envía como `Authorization: Bearer`. */
  token?: string;
}

export interface CallOptions {
  signal?: AbortSignal;
}

export interface CatalogRequest {
  cursor?: string;
  filters?: Record<string, string>;
  id: string;
  limit?: number;
  type: MediaType;
}

export interface OnevidClient {
  readonly baseUrl: string;
  catalog(
    request: CatalogRequest,
    options?: CallOptions
  ): Promise<ParsedCatalogPage>;
  /**
   * Envía eventos de reproducción. No envía el token, aunque el cliente lo
   * tenga: el addon no debe saber de quién es el evento.
   */
  events(events: PlaybackEvent[], options?: CallOptions): Promise<void>;
  liveChannels(
    request?: LiveChannelsRequest,
    options?: CallOptions
  ): Promise<ParsedLiveChannels>;
  liveEpg(
    request: LiveEpgRequest,
    options?: CallOptions
  ): Promise<ParsedLiveEpg>;
  manifest(options?: CallOptions): Promise<Manifest>;
  streams(
    request: StreamsRequest,
    options?: CallOptions
  ): Promise<ParsedStreams>;
  subtitles(
    request: SubtitlesRequest,
    options?: CallOptions
  ): Promise<ParsedSubtitles>;
}

/** El addon respondió con un código HTTP de error. */
export class OnevidRequestError extends Error {
  /** Error tipado del cuerpo, si el addon lo envió. */
  readonly error?: OnevidError;
  readonly status: number;

  constructor(status: number, error?: OnevidError) {
    super(
      error
        ? `${error.code}: ${error.message ?? `HTTP ${status}`}`
        : `HTTP ${status}`
    );
    this.name = "OnevidRequestError";
    this.error = error;
    this.status = status;
  }
}

const JSON_TYPE = "application/json";
const NDJSON_TYPE = "application/x-ndjson";

const DEADLINE_ERROR: OnevidError = {
  code: "DEADLINE_EXCEEDED",
  message: "The deadline ended before the addon finished",
  retryable: true,
};
const CUT_ERROR: OnevidError = {
  code: "INTERNAL",
  message: "The response ended before the `done` line",
  retryable: true,
};

function isNdjson(response: Response): boolean {
  return (response.headers.get("content-type") ?? "")
    .toLowerCase()
    .includes(NDJSON_TYPE);
}

/** Promesa que solo rechaza, cuando la señal se activa. */
function rejectOnAbort(signal: AbortSignal): Promise<never> {
  const stop = new Promise<never>((_resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
  // Sin esto, un plazo que vence después de la respuesta sería un rechazo sin
  // dueño.
  stop.catch(() => undefined);
  return stop;
}

/**
 * Lee el cuerpo línea a línea. Nunca lanza: si la conexión se corta, devuelve
 * las líneas completas que llegaron.
 */
async function readLines(
  response: Response,
  stop: Promise<never>
): Promise<string[]> {
  const lines: string[] = [];
  const reader = response.body?.getReader();
  if (!reader) {
    return lines;
  }
  const decoder = new TextDecoder();
  let rest = "";
  try {
    while (true) {
      const { done, value } = await Promise.race([reader.read(), stop]);
      if (done) {
        lines.push(rest + decoder.decode());
        break;
      }
      const parts = (rest + decoder.decode(value, { stream: true })).split(
        "\n"
      );
      rest = parts.pop() ?? "";
      lines.push(...parts);
    }
  } catch {
    await reader.cancel().catch(() => undefined);
  }
  return lines;
}

/** Quita espacios, barras finales y la ruta del manifest si viene en la URL. */
export function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/v1\/manifest$/, "")
    .replace(/\/+$/, "");
}

export function createClient(options: ClientOptions): OnevidClient {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const fetchImpl: ClientFetch =
    options.fetch ?? ((url, init) => fetch(url, init));

  async function open(
    path: string,
    signal: AbortSignal | undefined,
    body: unknown,
    accept: string,
    anonymous = false
  ): Promise<Response> {
    const headers: Record<string, string> = { accept };
    if (options.token && !anonymous) {
      headers.authorization = `Bearer ${options.token}`;
    }
    if (body !== undefined) {
      headers["content-type"] = "application/json";
    }
    return await fetchImpl(`${baseUrl}${path}`, {
      body: body === undefined ? undefined : JSON.stringify(body),
      headers,
      method: body === undefined ? "GET" : "POST",
      signal,
    });
  }

  async function readJson(response: Response): Promise<unknown> {
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      data = undefined;
    }
    if (!response.ok) {
      throw new OnevidRequestError(response.status, parseErrorResponse(data));
    }
    if (data === undefined) {
      throw new OnevidProtocolError("The response is not JSON");
    }
    return data;
  }

  async function send(
    path: string,
    call: CallOptions | undefined,
    body?: unknown
  ): Promise<unknown> {
    return readJson(await open(path, call?.signal, body, JSON_TYPE));
  }

  async function streams(
    request: StreamsRequest,
    call: CallOptions | undefined
  ): Promise<ParsedStreams> {
    // El plazo es del cliente: al terminar, cierra la conexión y usa lo que
    // llegó. No depende de que el addon lo respete.
    const deadline = new AbortController();
    const timer = request.deadlineMs
      ? setTimeout(() => deadline.abort(), request.deadlineMs)
      : undefined;
    const signal = call?.signal
      ? AbortSignal.any([call.signal, deadline.signal])
      : deadline.signal;
    const stop = rejectOnAbort(signal);
    const cut = (error: OnevidError, partial?: ParsedStreams) => {
      call?.signal?.throwIfAborted();
      return {
        dropped: partial?.dropped ?? 0,
        errors: [...(partial?.errors ?? []), error],
        issues: partial?.issues ?? [],
        streams: partial?.streams ?? [],
      };
    };
    try {
      const response = await Promise.race([
        open("/v1/streams", signal, request, `${NDJSON_TYPE}, ${JSON_TYPE}`),
        stop,
      ]);
      if (!(response.ok && isNdjson(response))) {
        return parseStreamsResponse(
          await Promise.race([readJson(response), stop])
        );
      }
      const { complete, ...parsed } = parseStreamLines(
        await readLines(response, stop)
      );
      if (complete) {
        return parsed;
      }
      return cut(deadline.signal.aborted ? DEADLINE_ERROR : CUT_ERROR, parsed);
    } catch (error) {
      if (deadline.signal.aborted) {
        return cut(DEADLINE_ERROR);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    baseUrl,
    async catalog(request, call) {
      const query = new URLSearchParams(request.filters);
      if (request.cursor) {
        query.set("cursor", request.cursor);
      }
      if (request.limit !== undefined) {
        query.set("limit", String(request.limit));
      }
      const search = query.toString();
      const path = `/v1/catalog/${encodeURIComponent(request.type)}/${encodeURIComponent(request.id)}`;
      return parseCatalogPage(
        await send(search ? `${path}?${search}` : path, call)
      );
    },
    async events(events, call) {
      const response = await open(
        "/v1/events",
        call?.signal,
        { events },
        JSON_TYPE,
        true
      );
      if (!response.ok) {
        await readJson(response);
      }
      await response.body?.cancel().catch(() => undefined);
    },
    async liveChannels(request = {}, call) {
      return parseLiveChannelsPage(
        await send("/v1/live/channels", call, request)
      );
    },
    async liveEpg(request, call) {
      return parseLiveEpgResponse(await send("/v1/live/epg", call, request));
    },
    async manifest(call) {
      return parseManifest(await send("/v1/manifest", call));
    },
    streams,
    async subtitles(request, call) {
      return parseSubtitlesResponse(
        await send("/v1/subtitles", call, request)
      );
    },
  };
}
