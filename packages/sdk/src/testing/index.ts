import type { z } from "zod/v4";
import { type ClientFetch, normalizeBaseUrl } from "../client";
import { describeIssues, parseErrorResponse, stripNulls } from "../parse";
import {
  type CatalogDefinition,
  type CatalogItem,
  type CatalogPage,
  CatalogPageSchema,
  catalogsCapability,
  ErrorResponseSchema,
  ErrorSchema,
  type LiveChannelsPage,
  LiveChannelsPageSchema,
  LiveEpgResponseSchema,
  type Manifest,
  ManifestSchema,
  type MediaRef,
  type OnevidErrorCode,
  PROTOCOL,
  type Stream,
  StreamSchema,
  StreamsResponseSchema,
  SubtitlesResponseSchema,
  streamsCapability,
} from "../schemas";

/**
 * Suite de conformidad del protocolo Onevid. Hace pedidos reales a un addon y
 * valida cada respuesta con los esquemas estrictos, los mismos que generan
 * `schema/*.json`. El resultado es un informe con una sección por insignia
 * (ver "Insignias de conformidad" en `docs/onevid-protocol.md`).
 */

export const BADGES = [
  "manifest",
  "catalogs",
  "streams",
  "availability",
  "subtitles",
  "live",
  "events",
] as const;

export type Badge = (typeof BADGES)[number];
export type CheckStatus = "fail" | "pass" | "skip" | "warn";

export interface ConformanceCheck {
  /** Detalle de un fallo de validación, con un máximo de 10 textos. */
  details?: string[];
  message: string;
  /** La regla que se comprueba. */
  name: string;
  status: CheckStatus;
}

export interface BadgeReport {
  badge: Badge;
  checks: ConformanceCheck[];
  /** Por qué no hay insignia cuando ninguna comprobación falló. */
  reason?: string;
  /** `skip`: la capacidad no está declarada o no se pudo verificar. */
  status: "fail" | "pass" | "skip";
}

export interface ConformanceReport {
  /** Una entrada por insignia, en el orden de `BADGES`. */
  badges: BadgeReport[];
  baseUrl: string;
  /** Ausente si el manifest no es válido. */
  manifest?: Manifest;
  /** `true` si ninguna comprobación falló. */
  ok: boolean;
}

export interface ConformanceOptions {
  /**
   * Título para pedir streams y subtítulos. Por defecto, el primer ítem del
   * primer catálogo; sin catálogos, la película abierta "Sintel".
   */
  item?: MediaRef;
  /** Hora actual. Fija la ventana del pedido de guía. */
  now?: Date;
  /** Plazo de cada pedido. Por defecto 20 segundos. */
  timeoutMs?: number;
  /** Token del addon, si el manifest declara `auth`. */
  token?: string;
  /**
   * `fetch` para leer la `uri` del primer stream, como lo hace el reproductor
   * de la web de OneVid. Sin este campo, la suite no la lee. El comando
   * `onevid-check` lo pasa.
   */
  mediaFetch?: ClientFetch;
}

const DEFAULT_TIMEOUT_MS = 20_000;
const PAGE_LIMIT = 10;
const CHANNELS_LIMIT = 50;
const MAX_CATALOGS = 5;
const MAX_DETAILS = 10;
const EPG_CHANNELS = 5;
const EPG_WINDOW_MS = 6 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
/** Con un `maxItems` mayor no se prueba el pedido con demasiados ítems. */
const MAX_ITEMS_PROBE = 50;
const NDJSON_TYPE = "application/x-ndjson";
/** Origen de la lectura del vídeo. Un navegador envía el de la página. */
const MEDIA_ORIGIN = "https://onevid-check.invalid";
/** Id de stream de los eventos de prueba: ningún addon lo ha entregado. */
const CHECK_STREAM_ID = "onevid-check";
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const SEMVER = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/;

/** "Sintel", película abierta de la Blender Foundation. */
const DEFAULT_ITEM: MediaRef = {
  type: "movie",
  ids: { imdb: "tt1727587", tmdb: "45745" },
};
/** Un título que no existe. */
const MISSING_ITEM: MediaRef = { type: "movie", ids: { imdb: "tt0000000" } };

interface Note {
  message: string;
  status: "skip" | "warn";
}

/** Un texto es una comprobación en verde; una nota es un aviso o un salto. */
type Outcome = Note | string;

interface Section {
  badge: Badge;
  checks: ConformanceCheck[];
  reason?: string;
}

interface Reply {
  /** `undefined` si el cuerpo no es JSON. */
  body: unknown;
  contentType: string;
  status: number;
  text: string;
}

interface SendOptions {
  accept?: string;
  /** Sin token, aunque el informe tenga uno. */
  anonymous?: boolean;
  body?: unknown;
}

interface Probe {
  hasToken: boolean;
  manifest: Manifest;
  now: Date;
  send: (path: string, options?: SendOptions) => Promise<Reply>;
}

class Failure extends Error {
  readonly details: string[];

  constructor(message: string, details: string[] = []) {
    super(message);
    this.details = details.slice(0, MAX_DETAILS);
  }
}

function warn(message: string): Note {
  return { message, status: "warn" };
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describeFailure(error: unknown): string {
  if (error instanceof Failure) {
    return error.message;
  }
  if (
    error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  ) {
    return "The addon did not answer in time";
  }
  if (!(error instanceof Error)) {
    return `The request failed: ${String(error)}`;
  }
  // El `fetch` de Node dice solo "fetch failed": el motivo está en `cause`.
  const cause = error.cause instanceof Error ? ` (${error.cause.message})` : "";
  return `The request failed: ${error.message}${cause}`;
}

/** Ejecuta una comprobación y la anota. Devuelve `false` si falló. */
async function check(
  section: Section,
  name: string,
  run: () => Outcome | Promise<Outcome>
): Promise<boolean> {
  try {
    const outcome = await run();
    section.checks.push(
      typeof outcome === "string"
        ? { message: outcome, name, status: "pass" }
        : { message: outcome.message, name, status: outcome.status }
    );
    return true;
  } catch (error) {
    section.checks.push({
      ...(error instanceof Failure &&
        error.details.length > 0 && { details: error.details }),
      message: describeFailure(error),
      name,
      status: "fail",
    });
    return false;
  }
}

function describeReply(reply: Reply): string {
  const error = parseErrorResponse(reply.body);
  if (!error) {
    return `HTTP ${reply.status}`;
  }
  return `HTTP ${reply.status} (${error.code}${error.message ? `: ${error.message}` : ""})`;
}

function isSuccess(reply: Reply): boolean {
  return reply.status >= 200 && reply.status < 300;
}

function expectStatus200(reply: Reply) {
  if (reply.status >= 300 && reply.status < 400) {
    throw new Failure(
      `The addon answered with a redirect (HTTP ${reply.status}). The host does not follow redirects`
    );
  }
  if (reply.status !== 200) {
    throw new Failure(`Expected HTTP 200, got ${describeReply(reply)}`);
  }
}

function expectJson(reply: Reply): unknown {
  expectStatus200(reply);
  if (!reply.contentType.includes("application/json")) {
    throw new Failure(
      `The Content-Type is "${reply.contentType}", expected application/json`
    );
  }
  if (reply.body === undefined) {
    throw new Failure("The body is not valid JSON");
  }
  return reply.body;
}

function valid<T>(schema: z.ZodType<T>, body: unknown, label: string): T {
  const parsed = schema.safeParse(stripNulls(body));
  if (!parsed.success) {
    throw new Failure(
      `The ${label} does not obey the protocol`,
      describeIssues(parsed.error, label)
    );
  }
  return parsed.data;
}

/** Comprueba una respuesta `{ error }`. Sin `status`, vale cualquier código HTTP de error. */
function expectError(
  reply: Reply,
  code: OnevidErrorCode,
  status?: number
): string {
  if (isSuccess(reply)) {
    throw new Failure(
      `Expected the error ${code}, but the addon accepted the request (HTTP ${reply.status})`
    );
  }
  if (status !== undefined && reply.status !== status) {
    throw new Failure(`Expected HTTP ${status}, got ${describeReply(reply)}`);
  }
  const parsed = ErrorResponseSchema.safeParse(stripNulls(reply.body));
  if (!parsed.success) {
    throw new Failure(
      `HTTP ${reply.status}, but the body does not have the form \`{ "error": { "code" } }\``
    );
  }
  if (parsed.data.error.code !== code) {
    throw new Failure(
      `Expected the code ${code}, got ${parsed.data.error.code}`
    );
  }
  return `HTTP ${reply.status} ${code}`;
}

function expectItemIndexes(
  entries: { item?: number }[],
  count: number,
  label: string
) {
  const bad = entries.find((entry) => (entry.item ?? 0) >= count);
  if (bad) {
    throw new Failure(
      `${label} has \`item\` ${bad.item}, but the request has ${plural(count, "item")}`
    );
  }
}

function repeated(ids: string[]): string[] {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const id of ids) {
    (seen.has(id) ? twice : seen).add(id);
  }
  return [...twice];
}

function quoteList(values: string[]): string {
  const shown = values.slice(0, 3).map((value) => `"${value}"`);
  return values.length > 3 ? `${shown.join(", ")}…` : shown.join(", ");
}

/**
 * Comprueba que un addon con `auth.required` rechaza un pedido sin token.
 * Devuelve `false` si el informe no tiene token: el resto de la sección no se
 * puede probar.
 */
async function tokenGate(
  probe: Probe,
  section: Section,
  request: () => Promise<Reply>
): Promise<boolean> {
  if (!probe.manifest.auth?.required) {
    return true;
  }
  await check(
    section,
    "A request without a token gets 401 AUTH_REQUIRED",
    async () => {
      const reply = await request();
      if (isSuccess(reply)) {
        return warn(
          "The manifest says `auth.required`, but the addon accepted a request without a token"
        );
      }
      return expectError(reply, "AUTH_REQUIRED", 401);
    }
  );
  if (probe.hasToken) {
    return true;
  }
  section.reason = "The addon needs a token, and this check has none";
  return false;
}

async function checkManifest(
  section: Section,
  baseUrl: string,
  send: Probe["send"]
): Promise<Manifest | undefined> {
  await check(section, "The addon URL uses https", () => {
    let url: URL;
    try {
      url = new URL(baseUrl);
    } catch {
      throw new Failure("The addon URL is not a valid URL");
    }
    if (url.protocol === "https:") {
      return "https";
    }
    if (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname)) {
      return warn(
        "The URL uses http. That is good for a local test only: the protocol needs https"
      );
    }
    throw new Failure("The protocol needs https");
  });

  let manifest: Manifest | undefined;
  await check(
    section,
    "GET /v1/manifest gives a valid manifest without a token",
    async () => {
      const reply = await send("/v1/manifest", { anonymous: true });
      if (reply.status === 401) {
        throw new Failure("The manifest must not need a token (HTTP 401)");
      }
      const body = expectJson(reply);
      if (isRecord(body) && body.protocol !== PROTOCOL) {
        throw new Failure(
          `The manifest does not declare \`"protocol": "${PROTOCOL}"\``
        );
      }
      manifest = valid(ManifestSchema, body, "manifest");
      return `${manifest.name} ${manifest.version}, protocolVersion ${manifest.protocolVersion}`;
    }
  );
  if (!manifest) {
    return;
  }

  const { capabilities } = manifest;
  const declared = manifest.catalogs ?? [];
  await check(section, "The capabilities agree with each other", () => {
    if (capabilities.events && !capabilities.streams) {
      throw new Failure("An addon with `events` must declare `streams` too");
    }
    if (capabilities.live?.epg && !capabilities.live.channels) {
      throw new Failure(
        "An addon with `live.epg` must declare `live.channels` too"
      );
    }
    if (capabilities.catalogs && declared.length === 0) {
      throw new Failure(
        "The manifest declares the `catalogs` capability, but the `catalogs` list is empty"
      );
    }
    if (!capabilities.catalogs && declared.length > 0) {
      return warn(
        "The manifest has a `catalogs` list but no `catalogs` capability: the host does not call them"
      );
    }
    return "ok";
  });
  await check(section, "`version` is semver", () =>
    SEMVER.test(manifest?.version ?? "")
      ? "ok"
      : warn(
          `"${manifest?.version}" is not semver. A version change is what makes the host drop its cache`
        )
  );
  return manifest;
}

/** El pedido de streams que haría el host para un ítem de catálogo. */
function itemFromCatalog(item: CatalogItem): MediaRef {
  const { imdb, tmdb, tvdb } = item.ids ?? {};
  return {
    type: item.type,
    ids:
      imdb || tmdb
        ? {
            ...(imdb && { imdb }),
            ...(tmdb && { tmdb }),
            ...(tvdb && { tvdb }),
          }
        : { addon: item.id },
    ...(item.type === "series" && { season: 1, episode: 1 }),
  };
}

function catalogPath(
  catalog: CatalogDefinition,
  query: Record<string, string>
): string {
  return `/v1/catalog/${catalog.type}/${encodeURIComponent(catalog.id)}?${new URLSearchParams(query)}`;
}

/** Devuelve el primer ítem que dio un catálogo, para probar streams con él. */
async function checkCatalogs(
  probe: Probe,
  section: Section
): Promise<CatalogItem | undefined> {
  const { manifest, send } = probe;
  const catalogs = manifest.catalogs ?? [];
  const limit = Math.min(
    catalogsCapability(manifest)?.maxPageSize ?? PAGE_LIMIT,
    PAGE_LIMIT
  );
  const query = { limit: String(limit) };
  const [firstCatalog] = catalogs;
  if (!firstCatalog) {
    section.reason = "The manifest has no entry in `catalogs`";
    return;
  }
  const open = await tokenGate(probe, section, () =>
    send(catalogPath(firstCatalog, query), { anonymous: true })
  );
  if (!open) {
    return;
  }

  let sample: CatalogItem | undefined;
  let paginated = false;
  for (const catalog of catalogs.slice(0, MAX_CATALOGS)) {
    const label = `${catalog.type}/${catalog.id}`;
    let first: CatalogPage | undefined;
    await check(
      section,
      `GET /v1/catalog/${label} gives a valid page`,
      async () => {
        const page = valid(
          CatalogPageSchema,
          expectJson(await send(catalogPath(catalog, query))),
          "page"
        );
        if (page.items.length > limit) {
          throw new Failure(
            `The page has ${plural(page.items.length, "item")}, but \`limit\` was ${limit}`
          );
        }
        first = page;
        sample ??= page.items[0];
        const twice = repeated(page.items.map((item) => item.id));
        if (twice.length > 0) {
          return warn(`The page repeats the id ${quoteList(twice)}`);
        }
        if (page.items.length === 0) {
          return warn("The page has no items, so no item was examined");
        }
        if (
          !page.nextCursor &&
          page.total !== undefined &&
          page.total > page.items.length
        ) {
          return warn(
            `\`total\` is ${page.total}, but the page has ${plural(page.items.length, "item")} and no \`nextCursor\``
          );
        }
        return `${plural(page.items.length, "item")}, ${page.nextCursor ? "more pages" : "last page"}`;
      }
    );
    const cursor = first?.nextCursor;
    const firstId = first?.items[0]?.id;
    if (!cursor) {
      continue;
    }
    paginated = true;
    await check(
      section,
      `The cursor of ${label} gives the next page`,
      async () => {
        const page = valid(
          CatalogPageSchema,
          expectJson(await send(catalogPath(catalog, { ...query, cursor }))),
          "page"
        );
        if (firstId !== undefined && page.items[0]?.id === firstId) {
          throw new Failure(
            "The second page starts with the same item as the first page: the cursor has no effect"
          );
        }
        return plural(page.items.length, "item");
      }
    );
  }
  if (!paginated) {
    section.checks.push({
      message: "No catalog gave a `nextCursor`, so the cursor was not tested",
      name: "The cursor gives the next page",
      status: "skip",
    });
  }
  if (catalogs.length > MAX_CATALOGS) {
    section.checks.push({
      message: `Only the first ${MAX_CATALOGS} of ${catalogs.length} catalogs were tested`,
      name: "The other catalogs",
      status: "skip",
    });
  }
  await check(section, "An unknown catalog gets an error", async () => {
    const reply = await send(
      `/v1/catalog/movie/${CHECK_STREAM_ID}-unknown?limit=1`
    );
    if (isSuccess(reply)) {
      return warn(
        `HTTP ${reply.status} for a catalog that the manifest does not declare. The error NOT_FOUND is better`
      );
    }
    if (!ErrorResponseSchema.safeParse(stripNulls(reply.body)).success) {
      return warn(
        `HTTP ${reply.status}, but the body does not have the form \`{ "error": { "code" } }\``
      );
    }
    return describeReply(reply);
  });
  return sample;
}

/** Devuelve los streams válidos que dio el addon, para la insignia de disponibilidad. */
async function checkStreams(
  probe: Probe,
  section: Section,
  item: MediaRef
): Promise<Stream[]> {
  const { manifest, send } = probe;
  const capability = streamsCapability(manifest) ?? {};
  const seen: Stream[] = [];
  const open = await tokenGate(probe, section, () =>
    send("/v1/streams", { anonymous: true, body: { items: [item] } })
  );
  if (!open) {
    return seen;
  }

  let single = 0;
  const answered = await check(
    section,
    "POST /v1/streams gives a valid JSON response",
    async () => {
      const response = valid(
        StreamsResponseSchema,
        expectJson(await send("/v1/streams", { body: { items: [item] } })),
        "response"
      );
      expectItemIndexes(response.streams, 1, "A stream");
      expectItemIndexes(response.errors ?? [], 1, "An error");
      seen.push(...response.streams);
      single = response.streams.length;
      if (single === 0) {
        const codes = (response.errors ?? []).map((error) => error.code);
        return warn(
          `No streams for ${JSON.stringify(item)}${codes.length > 0 ? ` (${codes.join(", ")})` : ""}. Give an item that the addon has`
        );
      }
      const twice = repeated(response.streams.map((stream) => stream.id));
      if (twice.length > 0) {
        return warn(
          `${plural(single, "stream")}. The id ${quoteList(twice)} is repeated: an event identifies a stream by its id`
        );
      }
      return plural(single, "stream");
    }
  );
  if (answered && single === 0) {
    section.reason =
      "The addon gave no stream for the test item, so no stream was examined";
  }

  if (capability.streaming === "ndjson") {
    await check(section, "POST /v1/streams gives valid NDJSON", async () => {
      const reply = await send("/v1/streams", {
        accept: NDJSON_TYPE,
        body: { items: [item] },
      });
      expectStatus200(reply);
      if (!reply.contentType.includes(NDJSON_TYPE)) {
        throw new Failure(
          `The Content-Type is "${reply.contentType}", expected ${NDJSON_TYPE}`
        );
      }
      const lines = reply.text.split("\n").filter((line) => line.trim() !== "");
      let streams = 0;
      let ignored = 0;
      let doneAt = -1;
      lines.forEach((line, index) => {
        const label = `lines[${index}]`;
        let event: unknown;
        try {
          event = JSON.parse(line);
        } catch {
          throw new Failure(`${label} is not valid JSON`);
        }
        if (!isRecord(event)) {
          throw new Failure(`${label} is not a JSON object`);
        }
        if (event.item !== undefined && event.item !== null && event.item !== 0) {
          throw new Failure(
            `${label} has \`item\` ${JSON.stringify(event.item)}, but the request has 1 item`
          );
        }
        if (event.type === "stream") {
          seen.push(valid(StreamSchema, event.stream, `${label}.stream`));
          streams += 1;
        } else if (event.type === "error") {
          valid(ErrorSchema, event.error, `${label}.error`);
        } else if (event.type === "done") {
          doneAt = index;
        } else {
          ignored += 1;
        }
      });
      if (doneAt !== lines.length - 1) {
        throw new Failure(
          doneAt === -1
            ? "The response has no `done` line"
            : "The `done` line is not the last line"
        );
      }
      const summary = `${plural(streams, "stream")}, then \`done\``;
      return ignored > 0
        ? `${summary}. The host ignores ${plural(ignored, "line")} of an unknown type`
        : summary;
    });
  } else {
    section.checks.push({
      message: "The manifest does not declare `streaming: \"ndjson\"`",
      name: "POST /v1/streams gives valid NDJSON",
      status: "skip",
    });
  }

  const { maxItems } = capability;
  if ((maxItems ?? (capability.batch ? 2 : 1)) >= 2) {
    await check(
      section,
      "An item with no results does not remove the streams of another item",
      async () => {
        const response = valid(
          StreamsResponseSchema,
          expectJson(
            await send("/v1/streams", { body: { items: [item, MISSING_ITEM] } })
          ),
          "response"
        );
        expectItemIndexes(response.streams, 2, "A stream");
        expectItemIndexes(response.errors ?? [], 2, "An error");
        const first = response.streams.filter(
          (stream) => (stream.item ?? 0) === 0
        ).length;
        if (single > 0 && first === 0) {
          throw new Failure(
            "The first item has no streams when the request has a second item"
          );
        }
        return `${plural(first, "stream")} for item 0, ${response.streams.length - first} for item 1`;
      }
    );
  }
  if (maxItems !== undefined && maxItems <= MAX_ITEMS_PROBE) {
    await check(
      section,
      "A request with more than `maxItems` items gets BAD_REQUEST",
      async () =>
        expectError(
          await send("/v1/streams", {
            body: {
              items: Array.from({ length: maxItems + 1 }, () => MISSING_ITEM),
            },
          }),
          "BAD_REQUEST"
        )
    );
  }
  await check(section, "A request with no items gets 400 BAD_REQUEST", async () =>
    expectError(
      await send("/v1/streams", { body: { items: [] } }),
      "BAD_REQUEST",
      400
    )
  );
  return seen;
}

/**
 * El reproductor de la web lee el vídeo con `fetch` y pedidos `Range`. El
 * navegador solo le deja leer la respuesta si el servidor del vídeo permite
 * CORS y expone `Content-Range`. Sin eso, el stream solo sirve en la app.
 */
async function checkMediaAccess(
  section: Section,
  streams: Stream[],
  mediaFetch: ClientFetch,
  timeoutMs: number
) {
  const stream = streams.find(
    ({ playback }) =>
      (playback.kind === "http" || playback.kind === "hls") &&
      Object.keys(playback.headers ?? {}).length === 0
  );
  if (!stream) {
    return;
  }
  const { kind, uri } = stream.playback;
  await check(
    section,
    "The OneVid web can read the first stream",
    async () => {
      const response = await mediaFetch(uri, {
        headers: {
          origin: MEDIA_ORIGIN,
          ...(kind === "http" && { range: "bytes=0-0" }),
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      await response.body?.cancel().catch(() => undefined);
      const label = `The stream ${JSON.stringify(stream.id)}`;
      if (!(response.ok || response.status === 206)) {
        return warn(`${label} gives HTTP ${response.status}`);
      }
      const allowOrigin = response.headers.get("access-control-allow-origin");
      if (allowOrigin !== "*" && allowOrigin !== MEDIA_ORIGIN) {
        return warn(
          `${label}: the video server does not send \`Access-Control-Allow-Origin\`. The OneVid web cannot play it; the app can`
        );
      }
      if (kind === "hls") {
        return "CORS ok";
      }
      if (response.status !== 206) {
        return warn(
          `${label}: the video server ignores \`Range\` (HTTP ${response.status}). The OneVid web cannot seek in it`
        );
      }
      const exposed = (
        response.headers.get("access-control-expose-headers") ?? ""
      )
        .toLowerCase()
        .split(",")
        .map((name) => name.trim());
      if (!(exposed.includes("content-range") || exposed.includes("*"))) {
        return warn(
          `${label}: the video server does not expose \`Content-Range\` (\`Access-Control-Expose-Headers\`). The OneVid web cannot know the file size`
        );
      }
      return "CORS, Range and Content-Range ok";
    }
  );
}

function checkAvailability(
  section: Section,
  streams: Stream[],
  streamsSection: Section
) {
  if (streams.length === 0) {
    section.reason =
      streamsSection.checks.length === 0
        ? "The manifest does not declare `streams`"
        : "No stream was examined";
    return;
  }
  const count = streams.filter(
    (stream) => (stream.availability?.length ?? 0) > 0
  ).length;
  if (count === 0) {
    section.reason = "No stream has `availability`";
    return;
  }
  section.checks.push({
    message: `${count} of ${plural(streams.length, "stream")}`,
    name: "The streams have `availability`",
    status: "pass",
  });
}

async function checkSubtitles(probe: Probe, section: Section, item: MediaRef) {
  const { send } = probe;
  const open = await tokenGate(probe, section, () =>
    send("/v1/subtitles", { anonymous: true, body: { items: [item] } })
  );
  if (!open) {
    return;
  }
  let tracks = -1;
  await check(section, "POST /v1/subtitles gives a valid response", async () => {
    const response = valid(
      SubtitlesResponseSchema,
      expectJson(await send("/v1/subtitles", { body: { items: [item] } })),
      "response"
    );
    expectItemIndexes(response.tracks, 1, "A track");
    expectItemIndexes(response.errors ?? [], 1, "An error");
    tracks = response.tracks.length;
    return tracks === 0
      ? warn(
          `No tracks for ${JSON.stringify(item)}. Give an item that the addon has`
        )
      : plural(tracks, "track");
  });
  if (tracks === 0) {
    section.reason =
      "The addon gave no track for the test item, so no track was examined";
  }
  await check(section, "A request with no items gets 400 BAD_REQUEST", async () =>
    expectError(
      await send("/v1/subtitles", { body: { items: [] } }),
      "BAD_REQUEST",
      400
    )
  );
}

async function checkEpg(probe: Probe, section: Section, channelIds: string[]) {
  const { send } = probe;
  const start = Math.floor(probe.now.getTime() / HOUR_MS) * HOUR_MS;
  const window = (durationMs: number) => ({
    end: new Date(start + durationMs).toISOString(),
    start: new Date(start).toISOString(),
  });
  await check(section, "POST /v1/live/epg gives a valid guide", async () => {
    const guide = valid(
      LiveEpgResponseSchema,
      expectJson(
        await send("/v1/live/epg", {
          body: { channelIds, window: window(EPG_WINDOW_MS) },
        })
      ),
      "guide"
    );
    const extra = guide.channels
      .map((row) => row.channelId)
      .filter((id) => !channelIds.includes(id));
    if (extra.length > 0) {
      throw new Failure(
        `The guide has the channel ${quoteList(extra)}, which the request did not ask for`
      );
    }
    const programmes = guide.channels.flatMap((row) => row.programmes);
    const reversed = programmes.find(
      (programme) => Date.parse(programme.end) <= Date.parse(programme.start)
    );
    if (reversed) {
      throw new Failure(
        `The programme "${reversed.id}" does not end after its start`
      );
    }
    return programmes.length === 0
      ? warn("The guide has no programmes for the next 6 hours")
      : `${plural(programmes.length, "programme")} for ${plural(guide.channels.length, "channel")}`;
  });
  await check(
    section,
    "A window of more than 48 hours gets 400 BAD_REQUEST",
    async () =>
      expectError(
        await send("/v1/live/epg", {
          body: { channelIds, window: window(49 * HOUR_MS) },
        }),
        "BAD_REQUEST",
        400
      )
  );
}

async function checkLive(probe: Probe, section: Section) {
  const { manifest, send } = probe;
  const live = manifest.capabilities.live ?? {};
  const body = { limit: CHANNELS_LIMIT };
  const open = await tokenGate(probe, section, () =>
    send("/v1/live/channels", { anonymous: true, body })
  );
  if (!open) {
    return;
  }

  let first: LiveChannelsPage | undefined;
  if (live.channels) {
    await check(
      section,
      "POST /v1/live/channels gives a valid page",
      async () => {
        const page = valid(
          LiveChannelsPageSchema,
          expectJson(await send("/v1/live/channels", { body })),
          "page"
        );
        if (page.channels.length > CHANNELS_LIMIT) {
          throw new Failure(
            `The page has ${page.channels.length} channels, but \`limit\` was ${CHANNELS_LIMIT}`
          );
        }
        first = page;
        const twice = repeated(page.channels.map((channel) => channel.id));
        if (twice.length > 0) {
          return warn(`The page repeats the id ${quoteList(twice)}`);
        }
        if (page.channels.length === 0) {
          return warn("The page has no channels, so no channel was examined");
        }
        return `${plural(page.channels.length, "channel")}, ${page.nextCursor ? "more pages" : "last page"}`;
      }
    );
  }
  const cursor = first?.nextCursor;
  const channelIds = (first?.channels ?? [])
    .slice(0, EPG_CHANNELS)
    .map((channel) => channel.id);
  if (cursor) {
    await check(section, "The cursor gives the next page of channels", async () => {
      const page = valid(
        LiveChannelsPageSchema,
        expectJson(await send("/v1/live/channels", { body: { ...body, cursor } })),
        "page"
      );
      if (channelIds[0] !== undefined && page.channels[0]?.id === channelIds[0]) {
        throw new Failure(
          "The second page starts with the same channel as the first page: the cursor has no effect"
        );
      }
      return plural(page.channels.length, "channel");
    });
  }

  if (!live.epg) {
    section.reason = "The Live TV badge needs `live.epg` too";
    return;
  }
  if (channelIds.length === 0) {
    section.reason = "No channel was examined, so the guide was not tested";
    return;
  }
  await checkEpg(probe, section, channelIds);
}

async function checkEvents(probe: Probe, section: Section) {
  const { send } = probe;
  const at = probe.now.toISOString();
  // Un pedido de eventos nunca lleva el token.
  const post = (events: unknown[]) =>
    send("/v1/events", { anonymous: true, body: { events } });
  await check(
    section,
    "POST /v1/events accepts an event without a token",
    async () => {
      const reply = await post([
        { type: "started", streamId: CHECK_STREAM_ID, at },
      ]);
      if (reply.status === 401) {
        throw new Failure(
          "The addon asked for a token (HTTP 401). The host sends events without a token"
        );
      }
      const body = expectJson(reply);
      const accepted = isRecord(body) ? body.accepted : undefined;
      if (
        typeof accepted !== "number" ||
        !Number.isInteger(accepted) ||
        accepted < 0 ||
        accepted > 1
      ) {
        throw new Failure(
          'The body must be `{ "accepted": n }`, where n is the number of events that the addon used'
        );
      }
      return `accepted ${accepted}`;
    }
  );
  await check(
    section,
    "The addon skips an event of an unknown type",
    async () => {
      const reply = await post([
        { type: "x-onevid-check", streamId: CHECK_STREAM_ID, at },
      ]);
      return isSuccess(reply)
        ? `HTTP ${reply.status}`
        : warn(
            `${describeReply(reply)}. A newer host can send an event type that the addon does not know`
          );
    }
  );
  await check(section, "A request with no events gets 400 BAD_REQUEST", async () =>
    expectError(await post([]), "BAD_REQUEST", 400)
  );
}

function toBadge(section: Section): BadgeReport {
  const failed = section.checks.some((entry) => entry.status === "fail");
  let status: BadgeReport["status"] = "pass";
  if (failed) {
    status = "fail";
  } else if (section.reason) {
    status = "skip";
  }
  return {
    badge: section.badge,
    checks: section.checks,
    ...(section.reason && { reason: section.reason }),
    status,
  };
}

/**
 * Hace los pedidos de conformidad a un addon y devuelve el informe. Nunca
 * lanza: un fallo de red es una comprobación en rojo.
 *
 * Solo se prueban las capacidades que el manifest declara. Los pedidos son
 * reales: el addon busca streams para un título y recibe un evento de prueba
 * con el id de stream `onevid-check`.
 */
export async function runConformance(
  fetchImpl: ClientFetch,
  baseUrl: string,
  options: ConformanceOptions = {}
): Promise<ConformanceReport> {
  const base = normalizeBaseUrl(baseUrl);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const sections = Object.fromEntries(
    BADGES.map((badge) => [badge, { badge, checks: [] }])
  ) as unknown as Record<Badge, Section>;

  const send: Probe["send"] = async (path, request = {}) => {
    const headers: Record<string, string> = {
      accept: request.accept ?? "application/json",
    };
    if (options.token && !request.anonymous) {
      headers.authorization = `Bearer ${options.token}`;
    }
    if (request.body !== undefined) {
      headers["content-type"] = "application/json";
    }
    const response = await fetchImpl(`${base}${path}`, {
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
      headers,
      method: request.body === undefined ? "GET" : "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      body = undefined;
    }
    return {
      body,
      contentType: (response.headers.get("content-type") ?? "").toLowerCase(),
      status: response.status,
      text,
    };
  };

  const manifest = await checkManifest(sections.manifest, base, send);
  if (manifest) {
    const probe: Probe = {
      hasToken: Boolean(options.token),
      manifest,
      now: options.now ?? new Date(),
      send,
    };
    const { capabilities } = manifest;
    const undeclared = "The manifest does not declare this capability";

    let sample: CatalogItem | undefined;
    if (capabilities.catalogs) {
      sample = await checkCatalogs(probe, sections.catalogs);
    } else {
      sections.catalogs.reason = undeclared;
    }
    const item =
      options.item ?? (sample ? itemFromCatalog(sample) : DEFAULT_ITEM);

    let streams: Stream[] = [];
    if (capabilities.streams) {
      streams = await checkStreams(probe, sections.streams, item);
      if (options.mediaFetch) {
        await checkMediaAccess(
          sections.streams,
          streams,
          options.mediaFetch,
          timeoutMs
        );
      }
    } else {
      sections.streams.reason = undeclared;
    }
    checkAvailability(sections.availability, streams, sections.streams);

    if (capabilities.subtitles) {
      await checkSubtitles(probe, sections.subtitles, item);
    } else {
      sections.subtitles.reason = undeclared;
    }
    if (capabilities.live?.channels || capabilities.live?.epg) {
      await checkLive(probe, sections.live);
    } else {
      sections.live.reason = undeclared;
    }
    if (capabilities.events) {
      await checkEvents(probe, sections.events);
    } else {
      sections.events.reason = undeclared;
    }
  } else {
    for (const badge of BADGES) {
      if (badge !== "manifest") {
        sections[badge].reason = "There is no valid manifest";
      }
    }
  }

  const badges = BADGES.map((badge) => toBadge(sections[badge]));
  return {
    badges,
    baseUrl: base,
    ...(manifest && { manifest }),
    ok: badges.every((badge) => badge.status !== "fail"),
  };
}

const BADGE_TITLES: Record<Badge, string> = {
  availability: "Availability",
  catalogs: "Catalogs",
  events: "Events",
  live: "Live TV",
  manifest: "Manifest",
  streams: "Streams",
  subtitles: "Subtitles",
};

const BADGE_MARKS: Record<BadgeReport["status"], string> = {
  fail: "FAIL",
  pass: "PASS",
  skip: "----",
};

const CHECK_MARKS: Record<CheckStatus, string> = {
  fail: "FAIL",
  pass: "ok",
  skip: "skip",
  warn: "warn",
};

/** El informe como texto plano, para una terminal o un log de CI. */
export function formatReport(report: ConformanceReport): string {
  const lines = [`Onevid conformance: ${report.baseUrl}`];
  if (report.manifest) {
    const { id, name, version } = report.manifest;
    lines.push(`Addon: ${name} (${id}) ${version}`);
  }
  for (const badge of report.badges) {
    const title = BADGE_TITLES[badge.badge];
    lines.push(
      "",
      `${BADGE_MARKS[badge.status]}  ${badge.reason ? `${title}: ${badge.reason}` : title}`
    );
    for (const entry of badge.checks) {
      lines.push(
        `  ${CHECK_MARKS[entry.status].padEnd(4)}  ${entry.name}: ${entry.message}`
      );
      for (const detail of entry.details ?? []) {
        lines.push(`        ${detail}`);
      }
    }
  }
  const titles = (status: BadgeReport["status"]) =>
    report.badges
      .filter((badge) => badge.status === status)
      .map((badge) => BADGE_TITLES[badge.badge])
      .join(", ");
  lines.push("", `Badges: ${titles("pass") || "none"}`);
  if (!report.ok) {
    lines.push(`Failed: ${titles("fail")}`);
  }
  return `${lines.join("\n")}\n`;
}
