import type { z } from "zod/v4";
import {
  ERROR_HTTP_STATUS,
  OnevidAddonError,
  OnevidProtocolError,
} from "../errors";
import { describeIssues, stripNulls } from "../parse";
import {
  type CatalogPage,
  CatalogPageSchema,
  type ClientInfo,
  ErrorSchema,
  type Manifest,
  type ManifestInput,
  ManifestSchema,
  type MediaRef,
  MediaRefSchema,
  type MediaType,
  type OnevidError,
  PROTOCOL,
  PROTOCOL_VERSION,
  type Stream,
  type StreamPrefs,
  StreamSchema,
  type SubtitleTrack,
  SubtitleTrackSchema,
  tolerantSchemas,
} from "../schemas";

export { OnevidAddonError, type OnevidAddonErrorOptions } from "../errors";

const DEFAULT_MAX_ITEMS = 10;
const DEFAULT_MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 50;
const MAX_BODY_CHARS = 64 * 1024;
/** Parte del `deadlineMs` del cliente que se da a los handlers. El resto es margen para que la respuesta llegue a tiempo. */
const DEADLINE_SHARE = 0.9;

const CORS_HEADERS = {
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-origin": "*",
};

type Awaitable<T> = T | Promise<T>;

/** Identidad del addon. El SDK añade `protocol`, `protocolVersion` y `capabilities`. */
export interface AddonDefinition
  extends Omit<ManifestInput, "capabilities" | "protocol" | "protocolVersion"> {
  /** Máximo de ítems por pedido de streams o de subtítulos. Por defecto 10. */
  maxItems?: number;
  /** Máximo de ítems por página de catálogo. Por defecto 100. */
  maxPageSize?: number;
}

export interface RequestContext {
  request: Request;
  /** Se activa cuando el cliente corta la conexión o se acaba el `deadlineMs`. */
  signal: AbortSignal;
  /** Token `Bearer` del pedido, si el cliente lo envió. */
  token?: string;
}

export interface StreamsContext extends RequestContext {
  client?: ClientInfo;
  deadlineMs?: number;
  /** Posición del ítem dentro del pedido. */
  index: number;
  prefs?: StreamPrefs;
}

export interface SubtitlesContext extends RequestContext {
  index: number;
  languages?: string[];
}

export interface CatalogQuery {
  cursor?: string;
  /** Solo los filtros que el catálogo declara en el manifest. */
  filters: Record<string, string>;
  id: string;
  limit: number;
  type: MediaType;
}

/** Streams de un ítem más los fallos parciales (por ejemplo, una fuente caída). */
export interface StreamsResult {
  errors?: OnevidError[];
  streams: Stream[];
}

export interface AddonHandlers {
  /** Devuelve `false` para responder `AUTH_REQUIRED`. No se llama para el manifest. */
  authorize?: (context: RequestContext) => Awaitable<boolean>;
  catalog?: (
    query: CatalogQuery,
    context: RequestContext
  ) => Awaitable<CatalogPage>;
  /** Recibe los errores inesperados. Por defecto se escriben con `console.error`. */
  onError?: (error: unknown) => void;
  /** Se llama una vez por ítem. El SDK reparte el lote y junta los resultados. */
  streams?: (
    item: MediaRef,
    context: StreamsContext
  ) => Awaitable<Stream[] | StreamsResult>;
  subtitles?: (
    item: MediaRef,
    context: SubtitlesContext
  ) => Awaitable<SubtitleTrack[]>;
}

/** Handler estándar Web. Sirve en Cloudflare Workers, Bun, Deno y Node. */
export type Addon = ((request: Request) => Promise<Response>) & {
  manifest: Manifest;
};

interface BatchOutput<T> {
  errors: OnevidError[];
  values: T[];
}

class MethodNotAllowed extends Error {
  readonly allowed: string;

  constructor(allowed: string) {
    super(`Method not allowed, use ${allowed}`);
    this.allowed = allowed;
  }
}

function buildManifest(
  definition: AddonDefinition,
  handlers: AddonHandlers
): Manifest {
  const {
    maxItems = DEFAULT_MAX_ITEMS,
    maxPageSize = DEFAULT_MAX_PAGE_SIZE,
    ...identity
  } = definition;
  if (!(handlers.streams || handlers.catalog || handlers.subtitles)) {
    throw new OnevidProtocolError(
      "createAddon needs at least one handler: streams, catalog or subtitles"
    );
  }
  const hasCatalogs = (definition.catalogs?.length ?? 0) > 0;
  if (handlers.catalog && !hasCatalogs) {
    throw new OnevidProtocolError(
      "The catalog handler needs at least one entry in `catalogs`"
    );
  }
  if (hasCatalogs && !handlers.catalog) {
    throw new OnevidProtocolError(
      "The definition has `catalogs` but there is no catalog handler"
    );
  }
  const parsed = ManifestSchema.safeParse({
    ...identity,
    capabilities: {
      ...(handlers.streams && { streams: { batch: true, maxItems } }),
      ...(handlers.catalog && {
        catalogs: { maxPageSize, pagination: "cursor" },
      }),
      ...(handlers.subtitles && { subtitles: true }),
    },
    protocol: PROTOCOL,
    protocolVersion: PROTOCOL_VERSION,
  });
  if (!parsed.success) {
    throw new OnevidProtocolError(
      "The addon definition is not valid",
      describeIssues(parsed.error, "definition")
    );
  }
  return parsed.data;
}

function json(body: unknown, status = 200, headers?: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    headers: {
      ...CORS_HEADERS,
      "content-type": "application/json; charset=utf-8",
      ...headers,
    },
    status,
  });
}

function errorResponse(error: OnevidError, headers?: Record<string, string>) {
  return json({ error }, ERROR_HTTP_STATUS[error.code], {
    ...(error.retryAfterMs !== undefined && {
      "retry-after": String(Math.ceil(error.retryAfterMs / 1000)),
    }),
    ...headers,
  });
}

function readBearerToken(request: Request): string | undefined {
  const match = /^Bearer\s+(.+)$/i.exec(
    request.headers.get("authorization") ?? ""
  );
  return match?.[1].trim() || undefined;
}

/** Devuelve los segmentos después de `/v1/`. El addon puede vivir bajo un prefijo. */
function matchRoute(pathname: string): string[] | null {
  const start = pathname.lastIndexOf("/v1/");
  if (start === -1) {
    return null;
  }
  try {
    return pathname
      .slice(start + "/v1/".length)
      .split("/")
      .filter(Boolean)
      .map(decodeURIComponent);
  } catch {
    return null;
  }
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > MAX_BODY_CHARS) {
    throw new OnevidAddonError("BAD_REQUEST", "The request body is too large");
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new OnevidAddonError(
      "BAD_REQUEST",
      "The request body is not valid JSON"
    );
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new OnevidAddonError(
      "BAD_REQUEST",
      "The request body is not a JSON object"
    );
  }
  return body as Record<string, unknown>;
}

function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () =>
      reject(
        new OnevidAddonError(
          "DEADLINE_EXCEEDED",
          "The deadline ended before this item finished"
        )
      );
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    work
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", onAbort));
  });
}

function parseLimit(raw: string | null, maxPageSize: number): number {
  const limit = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(limit) || limit < 1) {
    return Math.min(DEFAULT_PAGE_SIZE, maxPageSize);
  }
  return Math.min(limit, maxPageSize);
}

/**
 * Crea un addon Onevid. Las rutas, la validación, el reparto por lotes y los
 * errores los pone el SDK; el autor solo escribe los handlers.
 */
export function createAddon(
  definition: AddonDefinition,
  handlers: AddonHandlers
): Addon {
  const manifest = buildManifest(definition, handlers);
  const maxItems = definition.maxItems ?? DEFAULT_MAX_ITEMS;
  const maxPageSize = definition.maxPageSize ?? DEFAULT_MAX_PAGE_SIZE;
  const onError =
    handlers.onError ??
    ((error: unknown) => console.error("[onevid-addon]", error));

  function toError(error: unknown): OnevidError {
    if (error instanceof OnevidAddonError) {
      return error.toProtocolError();
    }
    onError(error);
    return {
      code: "INTERNAL",
      message: "Unexpected addon error",
      retryable: false,
    };
  }

  /** Valida lo que devolvió un handler. Un dato inválido se convierte en un error `INTERNAL`. */
  function collect<T>(
    output: BatchOutput<T>,
    schema: z.ZodType<T>,
    values: unknown[],
    label: string
  ) {
    values.forEach((value, position) => {
      const parsed = schema.safeParse(stripNulls(value));
      if (parsed.success) {
        output.values.push(parsed.data);
        return;
      }
      const problem = new OnevidProtocolError(
        `The handler returned an invalid ${label}`,
        describeIssues(parsed.error, `${label}[${position}]`)
      );
      onError(problem);
      output.errors.push({
        code: "INTERNAL",
        message: problem.message,
        retryable: false,
      });
    });
  }

  async function authorize(request: Request): Promise<RequestContext> {
    const context = {
      request,
      signal: request.signal,
      token: readBearerToken(request),
    };
    if (manifest.auth?.required && !context.token) {
      throw new OnevidAddonError("AUTH_REQUIRED", "This addon needs a token");
    }
    if (handlers.authorize && !(await handlers.authorize(context))) {
      throw new OnevidAddonError("AUTH_REQUIRED", "The token is not valid");
    }
    return context;
  }

  async function runBatch<T>(
    rawItems: unknown,
    signal: AbortSignal,
    handle: (item: MediaRef, index: number) => Promise<BatchOutput<T>>
  ): Promise<BatchOutput<T>> {
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      throw new OnevidAddonError(
        "BAD_REQUEST",
        "`items` must be a list with at least one entry"
      );
    }
    if (rawItems.length > maxItems) {
      throw new OnevidAddonError(
        "BAD_REQUEST",
        `\`items\` has more than ${maxItems} entries`
      );
    }
    const outputs = await Promise.all(
      rawItems.map(async (raw, index): Promise<BatchOutput<T>> => {
        const item = MediaRefSchema.safeParse(stripNulls(raw));
        if (!item.success) {
          const [message] = describeIssues(item.error, `items[${index}]`);
          return {
            errors: [
              { code: "BAD_REQUEST", item: index, message, retryable: false },
            ],
            values: [],
          };
        }
        try {
          const output = await untilAborted(handle(item.data, index), signal);
          return {
            errors: output.errors.map((error) => ({ ...error, item: index })),
            values: output.values,
          };
        } catch (error) {
          return { errors: [{ ...toError(error), item: index }], values: [] };
        }
      })
    );
    return {
      errors: outputs.flatMap((output) => output.errors),
      values: outputs.flatMap((output) => output.values),
    };
  }

  async function handleStreams(request: Request): Promise<Response> {
    const run = handlers.streams;
    if (!run) {
      throw new OnevidAddonError("NOT_FOUND", "This addon has no streams");
    }
    const startedAt = Date.now();
    const context = await authorize(request);
    const body = await readBody(request);
    const options = tolerantSchemas.streamsOptions.parse(stripNulls(body));
    const signal = options.deadlineMs
      ? AbortSignal.any([
          request.signal,
          AbortSignal.timeout(Math.floor(options.deadlineMs * DEADLINE_SHARE)),
        ])
      : request.signal;

    const { errors, values } = await runBatch<Stream>(
      body.items,
      signal,
      async (item, index) => {
        const result = await run(item, {
          ...context,
          client: options.client,
          deadlineMs: options.deadlineMs,
          index,
          prefs: options.prefs,
          signal,
        });
        const { errors: partial = [], streams } = Array.isArray(result)
          ? { streams: result }
          : result;
        const output: BatchOutput<Stream> = { errors: [], values: [] };
        collect(
          output,
          StreamSchema,
          streams.map((stream) => ({
            ...stream,
            item: index,
            source: {
              ...stream?.source,
              addon: stream?.source?.addon ?? manifest.id,
            },
          })),
          "stream"
        );
        const reported: BatchOutput<OnevidError> = { errors: [], values: [] };
        collect(reported, ErrorSchema, partial, "error");
        output.errors.push(...reported.values, ...reported.errors);
        return output;
      }
    );
    return json({
      errors,
      stats: { tookMs: Date.now() - startedAt },
      streams: values,
    });
  }

  async function handleSubtitles(request: Request): Promise<Response> {
    const run = handlers.subtitles;
    if (!run) {
      throw new OnevidAddonError("NOT_FOUND", "This addon has no subtitles");
    }
    const context = await authorize(request);
    const body = await readBody(request);
    const { languages } = tolerantSchemas.subtitlesOptions.parse(
      stripNulls(body)
    );
    const { errors, values } = await runBatch<SubtitleTrack>(
      body.items,
      request.signal,
      async (item, index) => {
        const tracks = await run(item, { ...context, index, languages });
        const output: BatchOutput<SubtitleTrack> = { errors: [], values: [] };
        collect(
          output,
          SubtitleTrackSchema,
          tracks.map((track) => ({ ...track, item: index })),
          "track"
        );
        return output;
      }
    );
    return json({ errors, tracks: values });
  }

  async function handleCatalog(
    request: Request,
    url: URL,
    type: string,
    id: string
  ): Promise<Response> {
    const run = handlers.catalog;
    const entry = manifest.catalogs?.find(
      (catalog) => catalog.type === type && catalog.id === id
    );
    if (!(run && entry)) {
      throw new OnevidAddonError("NOT_FOUND", "This catalog does not exist");
    }
    const context = await authorize(request);
    const filters: Record<string, string> = {};
    for (const filter of entry.filters ?? []) {
      const value = url.searchParams.get(filter.id);
      if (value !== null) {
        filters[filter.id] = value;
      }
    }
    const page = await run(
      {
        cursor: url.searchParams.get("cursor") || undefined,
        filters,
        id,
        limit: parseLimit(url.searchParams.get("limit"), maxPageSize),
        type: entry.type,
      },
      context
    );
    const parsed = CatalogPageSchema.safeParse(stripNulls(page));
    if (!parsed.success) {
      const problem = new OnevidProtocolError(
        "The handler returned an invalid catalog page",
        describeIssues(parsed.error, "page")
      );
      onError(problem);
      throw new OnevidAddonError("INTERNAL", problem.message);
    }
    return json(parsed.data);
  }

  function route(request: Request, url: URL): Promise<Response> | Response {
    const [resource, ...rest] = matchRoute(url.pathname) ?? [];
    const expects = (method: "GET" | "POST") => {
      if (request.method !== method) {
        throw new MethodNotAllowed(method);
      }
    };
    if (resource === "manifest" && rest.length === 0) {
      expects("GET");
      return json(manifest);
    }
    if (resource === "streams" && rest.length === 0) {
      expects("POST");
      return handleStreams(request);
    }
    if (resource === "subtitles" && rest.length === 0) {
      expects("POST");
      return handleSubtitles(request);
    }
    if (resource === "catalog" && rest.length === 2) {
      expects("GET");
      return handleCatalog(request, url, rest[0], rest[1]);
    }
    throw new OnevidAddonError("NOT_FOUND", "This route does not exist");
  }

  async function handler(request: Request): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: CORS_HEADERS, status: 204 });
    }
    try {
      return await route(request, new URL(request.url));
    } catch (error) {
      if (error instanceof MethodNotAllowed) {
        return json(
          {
            error: {
              code: "BAD_REQUEST",
              message: `This route only accepts ${error.allowed}`,
              retryable: false,
            },
          },
          405,
          { allow: `${error.allowed}, OPTIONS` }
        );
      }
      return errorResponse(toError(error));
    }
  }

  return Object.assign(handler, { manifest });
}
