import { OnevidProtocolError } from "../errors";
import {
  type ParsedCatalogPage,
  type ParsedStreams,
  type ParsedSubtitles,
  parseCatalogPage,
  parseErrorResponse,
  parseManifest,
  parseStreamsResponse,
  parseSubtitlesResponse,
} from "../parse";
import type {
  Manifest,
  MediaType,
  OnevidError,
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

  async function send(
    path: string,
    call: CallOptions | undefined,
    body?: unknown
  ): Promise<unknown> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (options.token) {
      headers.authorization = `Bearer ${options.token}`;
    }
    if (body !== undefined) {
      headers["content-type"] = "application/json";
    }
    const response = await fetchImpl(`${baseUrl}${path}`, {
      body: body === undefined ? undefined : JSON.stringify(body),
      headers,
      method: body === undefined ? "GET" : "POST",
      signal: call?.signal,
    });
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
    async manifest(call) {
      return parseManifest(await send("/v1/manifest", call));
    },
    async streams(request, call) {
      return parseStreamsResponse(await send("/v1/streams", call, request));
    },
    async subtitles(request, call) {
      return parseSubtitlesResponse(
        await send("/v1/subtitles", call, request)
      );
    },
  };
}
