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
  type EpgChannel,
  ErrorSchema,
  type LiveChannelsPage,
  LiveChannelsPageSchema,
  LiveEpgRequestSchema,
  LiveEpgResponseSchema,
  type Manifest,
  type ManifestInput,
  ManifestSchema,
  type MediaRef,
  MediaRefSchema,
  type MediaType,
  type OnevidError,
  type PlaybackEvent,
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
const DEFAULT_CHANNELS_PAGE_SIZE = 500;
const MAX_CHANNELS_PAGE_SIZE = 1000;
const MAX_EPG_CHANNELS = 50;
const MAX_EPG_WINDOW_MS = 48 * 60 * 60 * 1000;
const MAX_EVENTS = 100;
const MAX_BODY_CHARS = 64 * 1024;
/** Parte del `deadlineMs` del cliente que se da a los handlers. El resto es margen para que la respuesta llegue a tiempo. */
const DEADLINE_SHARE = 0.9;
const NDJSON_TYPE = "application/x-ndjson";
/** Tiempo máximo del trabajo de `prefetch`. Es el que da Cloudflare Workers a `waitUntil`. */
const PREFETCH_TIMEOUT_MS = 30_000;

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
  /**
   * Entrega streams antes de que el handler termine. El cliente los recibe en
   * el momento (respuesta NDJSON) y los conserva aunque después se acabe el
   * plazo. Útil cuando hay varias fuentes y una es lenta.
   */
  emit: (...streams: Stream[]) => void;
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

export interface ChannelsQuery {
  cursor?: string;
  /** Entre 1 y 1000. Por defecto 500. */
  limit: number;
}

export interface EpgQuery {
  /** Sin repetidos. Como máximo 50. */
  channelIds: string[];
  /** Fechas ISO con zona horaria. Como máximo 48 horas. */
  window: { end: string; start: string };
}

/** Un pedido de eventos no lleva token: el addon no sabe de quién viene. */
export type EventsContext = Omit<RequestContext, "token">;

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
  /**
   * Recibe lo que pasó al reproducir tus streams: `started`, `failed` o
   * `played`, con el `id` del stream. Necesita el handler `streams`. No se
   * llama a `authorize`.
   */
  events?: (
    events: PlaybackEvent[],
    context: EventsContext
  ) => Awaitable<void>;
  /** Una página de canales de Live TV. */
  liveChannels?: (
    query: ChannelsQuery,
    context: RequestContext
  ) => Awaitable<LiveChannelsPage>;
  /**
   * Programación de los canales pedidos en una ventana de tiempo. Necesita el
   * handler `liveChannels`. Un canal sin programación puede faltar.
   */
  liveEpg?: (
    query: EpgQuery,
    context: RequestContext
  ) => Awaitable<EpgChannel[]>;
  /** Recibe los errores inesperados. Por defecto se escriben con `console.error`. */
  onError?: (error: unknown) => void;
  /**
   * Se llama una vez por ítem de `prefetch`: lo que el cliente pedirá después,
   * por ejemplo el episodio siguiente. Sirve para llenar tu caché. Empieza
   * cuando los ítems del pedido terminaron, no retrasa la respuesta y no
   * envía nada al cliente. `context.signal` se activa a los 30 segundos.
   */
  prefetch?: (item: MediaRef, context: RequestContext) => Awaitable<void>;
  /**
   * Se llama una vez por ítem. El SDK reparte el lote y junta los resultados.
   * Lo que devuelve se suma a lo entregado con `context.emit`.
   */
  streams?: (
    item: MediaRef,
    context: StreamsContext
    // biome-ignore lint/suspicious/noConfusingVoidType: un handler que solo usa `emit` no devuelve nada.
  ) => Awaitable<Stream[] | StreamsResult | void>;
  subtitles?: (
    item: MediaRef,
    context: SubtitlesContext
  ) => Awaitable<SubtitleTrack[]>;
}

/**
 * Handler estándar Web. Sirve en Cloudflare Workers, Bun, Deno y Node. Los
 * argumentos después de `request` son los de la plataforma: si uno tiene
 * `waitUntil` (el `ctx` de Workers), el trabajo de `prefetch` lo usa.
 */
export type Addon = ((
  request: Request,
  ...platform: unknown[]
) => Promise<Response>) & {
  manifest: Manifest;
};

/** Mantiene vivo el proceso hasta que el trabajo termina. */
type KeepAlive = (work: Promise<unknown>) => void;

interface BatchOutput<T> {
  errors: OnevidError[];
  values: T[];
}

/** Destino de los resultados de un ítem. */
interface ItemSink<T> {
  error: (error: OnevidError) => void;
  value: (value: T) => void;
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
  if (handlers.liveEpg && !handlers.liveChannels) {
    throw new OnevidProtocolError(
      "The liveEpg handler needs the liveChannels handler"
    );
  }
  if (handlers.events && !handlers.streams) {
    throw new OnevidProtocolError(
      "The events handler needs the streams handler"
    );
  }
  if (
    !(
      handlers.streams ||
      handlers.catalog ||
      handlers.subtitles ||
      handlers.liveChannels
    )
  ) {
    throw new OnevidProtocolError(
      "createAddon needs at least one handler: streams, catalog, subtitles or liveChannels"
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
      ...(handlers.streams && {
        streams: { batch: true, maxItems, streaming: "ndjson" },
      }),
      ...(handlers.catalog && {
        catalogs: { maxPageSize, pagination: "cursor" },
      }),
      ...(handlers.subtitles && { subtitles: true }),
      ...(handlers.liveChannels && {
        live: { channels: true, ...(handlers.liveEpg && { epg: true }) },
      }),
      ...(handlers.events && { events: true }),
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

function acceptsNdjson(request: Request): boolean {
  return (request.headers.get("accept") ?? "")
    .toLowerCase()
    .includes(NDJSON_TYPE);
}

/** Cuerpo NDJSON: una línea JSON por llamada a `write`. */
function lineStream() {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(started) {
      controller = started;
    },
    // El cliente cerró la conexión: lo que falte se descarta.
    cancel() {
      controller = undefined;
    },
  });
  return {
    body,
    close() {
      controller?.close();
      controller = undefined;
    },
    write(line: unknown) {
      controller?.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
    },
  };
}

/** Busca `waitUntil` en los argumentos de la plataforma. Sin él, el trabajo queda suelto. */
function findKeepAlive(platform: unknown[]): KeepAlive {
  for (const value of platform) {
    const host = value as { waitUntil?: unknown } | null | undefined;
    if (typeof host?.waitUntil === "function") {
      return (work) => (host.waitUntil as KeepAlive).call(host, work);
    }
  }
  return () => undefined;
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
  function validate<T>(
    schema: z.ZodType<T>,
    values: unknown[],
    label: string,
    sink: ItemSink<T>
  ) {
    values.forEach((value, position) => {
      const parsed = schema.safeParse(stripNulls(value));
      if (parsed.success) {
        sink.value(parsed.data);
        return;
      }
      const problem = new OnevidProtocolError(
        `The handler returned an invalid ${label}`,
        describeIssues(parsed.error, `${label}[${position}]`)
      );
      onError(problem);
      sink.error({
        code: "INTERNAL",
        message: problem.message,
        retryable: false,
      });
    });
  }

  /** Valida lo que devolvió un handler de una sola respuesta. Un dato inválido da `INTERNAL`. */
  function checked<T>(
    schema: z.ZodType<T>,
    value: unknown,
    name: string,
    label: string
  ): T {
    const parsed = schema.safeParse(stripNulls(value));
    if (parsed.success) {
      return parsed.data;
    }
    const problem = new OnevidProtocolError(
      `The handler returned an invalid ${name}`,
      describeIssues(parsed.error, label)
    );
    onError(problem);
    throw new OnevidAddonError("INTERNAL", problem.message);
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

  /**
   * Valida la lista y arranca un trabajo por ítem. Ningún trabajo rechaza: el
   * error de un ítem va a su destino y los demás ítems siguen.
   */
  function startBatch<T>(
    rawItems: unknown,
    signal: AbortSignal,
    sinkFor: (index: number) => ItemSink<T>,
    handle: (item: MediaRef, index: number, sink: ItemSink<T>) => Promise<void>
  ): Promise<void>[] {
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
    return rawItems.map(async (raw, index) => {
      const target = sinkFor(index);
      // Cuando el ítem termina (o se acaba el plazo) ya no se acepta nada: un
      // handler que sigue en marcha no puede escribir en una respuesta cerrada.
      let settled = false;
      const sink: ItemSink<T> = {
        error: (error) => {
          if (!settled) {
            target.error({ ...error, item: index });
          }
        },
        value: (value) => {
          if (!settled) {
            target.value(value);
          }
        },
      };
      const item = MediaRefSchema.safeParse(stripNulls(raw));
      if (item.success) {
        try {
          await untilAborted(handle(item.data, index, sink), signal);
        } catch (error) {
          sink.error(toError(error));
        }
      } else {
        const [message] = describeIssues(item.error, `items[${index}]`);
        sink.error({ code: "BAD_REQUEST", message, retryable: false });
      }
      settled = true;
    });
  }

  /** Como `startBatch`, pero espera a todos y junta los resultados por ítem. */
  async function runBatch<T>(
    rawItems: unknown,
    signal: AbortSignal,
    handle: (item: MediaRef, index: number, sink: ItemSink<T>) => Promise<void>
  ): Promise<BatchOutput<T>> {
    const outputs: BatchOutput<T>[] = [];
    await Promise.all(
      startBatch<T>(
        rawItems,
        signal,
        (index) => {
          const output: BatchOutput<T> = { errors: [], values: [] };
          outputs[index] = output;
          return {
            error: (error) => output.errors.push(error),
            value: (value) => output.values.push(value),
          };
        },
        handle
      )
    );
    return {
      errors: outputs.flatMap((output) => output.errors),
      values: outputs.flatMap((output) => output.values),
    };
  }

  /** Nunca rechaza. Un ítem inválido se salta: `prefetch` es solo una pista. */
  async function runPrefetch(items: MediaRef[], context: RequestContext) {
    const run = handlers.prefetch;
    if (!run) {
      return;
    }
    const signal = AbortSignal.timeout(PREFETCH_TIMEOUT_MS);
    await Promise.all(
      items.slice(0, maxItems).map(async (item) => {
        try {
          await run(item, { ...context, signal });
        } catch (error) {
          toError(error);
        }
      })
    );
  }

  async function handleStreams(
    request: Request,
    keepAlive: KeepAlive
  ): Promise<Response> {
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

    const handle = async (
      item: MediaRef,
      index: number,
      sink: ItemSink<Stream>
    ) => {
      const accept = (streams: Stream[]) =>
        validate(
          StreamSchema,
          streams.map((stream) => ({
            ...stream,
            item: index,
            source: {
              ...stream?.source,
              addon: stream?.source?.addon ?? manifest.id,
            },
          })),
          "stream",
          sink
        );
      const result = await run(item, {
        ...context,
        client: options.client,
        deadlineMs: options.deadlineMs,
        emit: (...streams) => accept(streams),
        index,
        prefs: options.prefs,
        signal,
      });
      if (!result) {
        return;
      }
      const { errors: partial = [], streams } = Array.isArray(result)
        ? { streams: result }
        : result;
      accept(streams);
      validate(ErrorSchema, partial, "error", {
        error: sink.error,
        value: sink.error,
      });
    };
    const stats = () => ({ tookMs: Date.now() - startedAt });
    const prefetchAfter = (items: Promise<unknown>) => {
      if (handlers.prefetch && options.prefetch?.length) {
        const wanted = options.prefetch;
        keepAlive(items.then(() => runPrefetch(wanted, context)));
      }
    };

    if (!acceptsNdjson(request)) {
      const { errors, values } = await runBatch<Stream>(
        body.items,
        signal,
        handle
      );
      prefetchAfter(Promise.resolve());
      return json({ errors, stats: stats(), streams: values });
    }

    // Cada resultado sale en cuanto existe. La validación del pedido ya pasó:
    // desde aquí un fallo es una línea `error`, no un código HTTP.
    const lines = lineStream();
    const pending = startBatch<Stream>(
      body.items,
      signal,
      () => ({
        error: (error) =>
          lines.write({ type: "error", item: error.item, error }),
        value: (stream) =>
          lines.write({ type: "stream", item: stream.item, stream }),
      }),
      handle
    );
    prefetchAfter(
      Promise.all(pending).then(() => {
        lines.write({ type: "done", stats: stats() });
        lines.close();
      })
    );
    return new Response(lines.body, {
      headers: {
        ...CORS_HEADERS,
        "cache-control": "no-store",
        "content-type": `${NDJSON_TYPE}; charset=utf-8`,
      },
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
      async (item, index, sink) => {
        const tracks = await run(item, { ...context, index, languages });
        validate(
          SubtitleTrackSchema,
          tracks.map((track) => ({ ...track, item: index })),
          "track",
          sink
        );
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
    return json(checked(CatalogPageSchema, page, "catalog page", "page"));
  }

  async function handleLiveChannels(request: Request): Promise<Response> {
    const run = handlers.liveChannels;
    if (!run) {
      throw new OnevidAddonError("NOT_FOUND", "This addon has no live channels");
    }
    const context = await authorize(request);
    const { cursor, limit = DEFAULT_CHANNELS_PAGE_SIZE } =
      tolerantSchemas.liveChannelsRequest.parse(
        stripNulls(await readBody(request))
      );
    const page = await run(
      { cursor, limit: Math.min(limit, MAX_CHANNELS_PAGE_SIZE) },
      context
    );
    return json(checked(LiveChannelsPageSchema, page, "channels page", "page"));
  }

  async function handleLiveEpg(request: Request): Promise<Response> {
    const run = handlers.liveEpg;
    if (!run) {
      throw new OnevidAddonError(
        "NOT_FOUND",
        "This addon has no programme guide"
      );
    }
    const context = await authorize(request);
    const query = LiveEpgRequestSchema.safeParse(
      stripNulls(await readBody(request))
    );
    if (!query.success) {
      const [message] = describeIssues(query.error, "request");
      throw new OnevidAddonError("BAD_REQUEST", message);
    }
    const { window } = query.data;
    const channelIds = [...new Set(query.data.channelIds)];
    if (channelIds.length > MAX_EPG_CHANNELS) {
      throw new OnevidAddonError(
        "BAD_REQUEST",
        `\`channelIds\` has more than ${MAX_EPG_CHANNELS} entries`
      );
    }
    if (Date.parse(window.end) - Date.parse(window.start) > MAX_EPG_WINDOW_MS) {
      throw new OnevidAddonError(
        "BAD_REQUEST",
        "`window` is longer than 48 hours"
      );
    }
    const guide = checked(
      LiveEpgResponseSchema,
      { channels: await run({ channelIds, window }, context), window },
      "programme guide",
      "guide"
    );
    return json({
      ...guide,
      channels: guide.channels.filter((row) =>
        channelIds.includes(row.channelId)
      ),
    });
  }

  async function handleEvents(request: Request): Promise<Response> {
    const run = handlers.events;
    if (!run) {
      throw new OnevidAddonError("NOT_FOUND", "This addon has no events");
    }
    // Sin `authorize`: un evento con token uniría lo que se reproduce con una
    // cuenta.
    const { events: entries } = await readBody(request);
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new OnevidAddonError(
        "BAD_REQUEST",
        "`events` must be a list with at least one entry"
      );
    }
    if (entries.length > MAX_EVENTS) {
      throw new OnevidAddonError(
        "BAD_REQUEST",
        `\`events\` has more than ${MAX_EVENTS} entries`
      );
    }
    // Un evento que este SDK no entiende se salta: el host puede ser más nuevo.
    const events = entries.flatMap((entry) => {
      const parsed = tolerantSchemas.playbackEvent.safeParse(stripNulls(entry));
      return parsed.success ? [parsed.data] : [];
    });
    if (events.length > 0) {
      await run(events, { request, signal: request.signal });
    }
    return json({ accepted: events.length });
  }

  function route(
    request: Request,
    url: URL,
    keepAlive: KeepAlive
  ): Promise<Response> | Response {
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
      return handleStreams(request, keepAlive);
    }
    if (resource === "subtitles" && rest.length === 0) {
      expects("POST");
      return handleSubtitles(request);
    }
    if (resource === "catalog" && rest.length === 2) {
      expects("GET");
      return handleCatalog(request, url, rest[0], rest[1]);
    }
    if (resource === "live" && rest.length === 1 && rest[0] === "channels") {
      expects("POST");
      return handleLiveChannels(request);
    }
    if (resource === "live" && rest.length === 1 && rest[0] === "epg") {
      expects("POST");
      return handleLiveEpg(request);
    }
    if (resource === "events" && rest.length === 0) {
      expects("POST");
      return handleEvents(request);
    }
    throw new OnevidAddonError("NOT_FOUND", "This route does not exist");
  }

  async function handler(
    request: Request,
    ...platform: unknown[]
  ): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: CORS_HEADERS, status: 204 });
    }
    try {
      return await route(request, new URL(request.url), findKeepAlive(platform));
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
