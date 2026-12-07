import type { z } from "zod/v4";
import { OnevidProtocolError } from "./errors";
import {
  type CatalogItem,
  type EpgChannel,
  type LiveChannel,
  type Manifest,
  type OnevidError,
  PROTOCOL,
  PROTOCOL_VERSION,
  type Stream,
  type StreamStats,
  type SubtitleTrack,
  tolerantSchemas,
} from "./schemas";

/** Máximo de avisos que se guardan por respuesta. */
const MAX_ISSUES = 20;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * En el protocolo, `null` y "ausente" significan lo mismo. Esta función quita
 * las claves con `null` para que los esquemas solo vean valores o ausencias.
 */
export function stripNulls(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripNulls);
  }
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== null)
        .map(([key, entry]) => [key, stripNulls(entry)])
    );
  }
  return value;
}

/** Convierte un error de zod en textos del tipo `streams[2].playback.uri: …`. */
export function describeIssues(error: z.ZodError, label: string): string[] {
  return error.issues.map((issue) => {
    const path = issue.path
      .map((key) => (typeof key === "number" ? `[${key}]` : `.${String(key)}`))
      .join("");
    return `${label}${path}: ${issue.message}`;
  });
}

interface ParsedItems<T> {
  dropped: number;
  issues: string[];
  items: T[];
}

function parseItems<T>(
  entries: unknown[],
  schema: z.ZodType<T>,
  label: string
): ParsedItems<T> {
  const result: ParsedItems<T> = { dropped: 0, issues: [], items: [] };
  entries.forEach((entry, index) => {
    const parsed = schema.safeParse(entry);
    if (parsed.success) {
      result.items.push(parsed.data);
      return;
    }
    result.dropped += 1;
    for (const issue of describeIssues(parsed.error, `${label}[${index}]`)) {
      if (result.issues.length < MAX_ISSUES) {
        result.issues.push(issue);
      }
    }
  });
  return result;
}

function parseErrors(value: unknown): OnevidError[] {
  return Array.isArray(value)
    ? parseItems(value, tolerantSchemas.error, "errors").items
    : [];
}

function requireRecord(input: unknown, name: string): Record<string, unknown> {
  const data = stripNulls(input);
  if (!isRecord(data)) {
    throw new OnevidProtocolError(`The ${name} is not a JSON object`);
  }
  return data;
}

function requireList(
  data: Record<string, unknown>,
  key: string,
  name: string
): unknown[] {
  const value = data[key];
  if (!Array.isArray(value)) {
    throw new OnevidProtocolError(`The ${name} has no \`${key}\` list`);
  }
  return value;
}

/** `true` si el JSON declara `protocol: "onevid"`. No valida nada más. */
export function isOnevidManifest(input: unknown): boolean {
  return isRecord(input) && input.protocol === PROTOCOL;
}

/**
 * Valida un manifest recibido de un addon. Los campos obligatorios son
 * estrictos; un campo opcional inválido o un catálogo inválido se descartan.
 */
export function parseManifest(input: unknown): Manifest {
  const data = requireRecord(input, "manifest");
  if (data.protocol !== PROTOCOL) {
    throw new OnevidProtocolError(
      `The manifest does not declare protocol "${PROTOCOL}"`
    );
  }
  const version = data.protocolVersion;
  if (typeof version === "number" && version > PROTOCOL_VERSION) {
    throw new OnevidProtocolError(
      `The manifest uses protocolVersion ${version}, but this SDK supports up to ${PROTOCOL_VERSION}`
    );
  }
  const parsed = tolerantSchemas.manifest.safeParse(data);
  if (!parsed.success) {
    throw new OnevidProtocolError(
      "The manifest is not valid",
      describeIssues(parsed.error, "manifest")
    );
  }
  return parsed.data;
}

export interface ParsedStreams {
  /** Streams descartados por no cumplir el protocolo. */
  dropped: number;
  errors: OnevidError[];
  /** Motivo de cada descarte, con un máximo de 20 textos. */
  issues: string[];
  stats?: StreamStats;
  streams: Stream[];
}

/**
 * Lee la respuesta JSON de `POST /v1/streams`. Un stream inválido se descarta y
 * se cuenta; los demás siguen. Solo un sobre inválido lanza error.
 */
export function parseStreamsResponse(input: unknown): ParsedStreams {
  const data = requireRecord(input, "streams response");
  const entries =
    data.streams === undefined && Array.isArray(data.errors)
      ? []
      : requireList(data, "streams", "streams response");
  const { dropped, issues, items } = parseItems(
    entries,
    tolerantSchemas.stream,
    "streams"
  );
  const stats = tolerantSchemas.stats.safeParse(data.stats);
  return {
    dropped,
    errors: parseErrors(data.errors),
    issues,
    stats: stats.success ? stats.data : undefined,
    streams: items,
  };
}

export interface ParsedStreamLines extends ParsedStreams {
  /** `false` si la respuesta terminó sin la línea `done`. */
  complete: boolean;
}

/**
 * Lee las líneas NDJSON de `POST /v1/streams`. Una línea inválida se descarta
 * y se cuenta; una línea de un tipo desconocido se ignora. Nunca lanza: una
 * respuesta cortada conserva lo que llegó.
 */
export function parseStreamLines(lines: string[]): ParsedStreamLines {
  const result: ParsedStreamLines = {
    complete: false,
    dropped: 0,
    errors: [],
    issues: [],
    streams: [],
  };
  const drop = (issues: string[]) => {
    result.dropped += 1;
    for (const issue of issues) {
      if (result.issues.length < MAX_ISSUES) {
        result.issues.push(issue);
      }
    }
  };
  lines.forEach((line, index) => {
    if (line.trim() === "") {
      return;
    }
    const label = `lines[${index}]`;
    let event: unknown;
    try {
      event = stripNulls(JSON.parse(line));
    } catch {
      drop([`${label}: Not valid JSON`]);
      return;
    }
    if (!isRecord(event)) {
      drop([`${label}: Not a JSON object`]);
      return;
    }
    // El índice del sobre manda sobre el que venga dentro del dato.
    const withItem = (value: unknown) =>
      isRecord(value) && typeof event.item === "number"
        ? { ...value, item: event.item }
        : value;
    if (event.type === "stream") {
      const parsed = tolerantSchemas.stream.safeParse(withItem(event.stream));
      if (parsed.success) {
        result.streams.push(parsed.data);
      } else {
        drop(describeIssues(parsed.error, `${label}.stream`));
      }
    } else if (event.type === "error") {
      const parsed = tolerantSchemas.error.safeParse(withItem(event.error));
      if (parsed.success) {
        result.errors.push(parsed.data);
      }
    } else if (event.type === "done") {
      const stats = tolerantSchemas.stats.safeParse(event.stats);
      result.stats = stats.success ? stats.data : undefined;
      result.complete = true;
    }
  });
  return result;
}

export interface ParsedCatalogPage {
  dropped: number;
  issues: string[];
  items: CatalogItem[];
  /** Ausente significa que no hay más páginas. */
  nextCursor?: string;
  total?: number;
}

/** Lee la respuesta de `GET /v1/catalog/{type}/{id}`. */
export function parseCatalogPage(input: unknown): ParsedCatalogPage {
  const data = requireRecord(input, "catalog page");
  const { dropped, issues, items } = parseItems(
    requireList(data, "items", "catalog page"),
    tolerantSchemas.catalogItem,
    "items"
  );
  const { nextCursor, total } = data;
  return {
    dropped,
    issues,
    items,
    nextCursor:
      typeof nextCursor === "string" && nextCursor !== ""
        ? nextCursor
        : undefined,
    total:
      typeof total === "number" && Number.isInteger(total) && total >= 0
        ? total
        : undefined,
  };
}

export interface ParsedLiveChannels {
  channels: LiveChannel[];
  dropped: number;
  issues: string[];
  /** Ausente significa que no hay más páginas. */
  nextCursor?: string;
}

/** Lee la respuesta de `POST /v1/live/channels`. */
export function parseLiveChannelsPage(input: unknown): ParsedLiveChannels {
  const data = requireRecord(input, "channels page");
  const { dropped, issues, items } = parseItems(
    requireList(data, "channels", "channels page"),
    tolerantSchemas.liveChannel,
    "channels"
  );
  const { nextCursor } = data;
  return {
    channels: items,
    dropped,
    issues,
    nextCursor:
      typeof nextCursor === "string" && nextCursor !== ""
        ? nextCursor
        : undefined,
  };
}

export interface ParsedLiveEpg {
  /** Una fila por canal. Un programa inválido se descarta dentro de su fila. */
  channels: EpgChannel[];
  dropped: number;
  issues: string[];
}

/** Lee la respuesta de `POST /v1/live/epg`. */
export function parseLiveEpgResponse(input: unknown): ParsedLiveEpg {
  const data = requireRecord(input, "EPG response");
  const { dropped, issues, items } = parseItems(
    requireList(data, "channels", "EPG response"),
    tolerantSchemas.epgChannel,
    "channels"
  );
  return { channels: items, dropped, issues };
}

export interface ParsedSubtitles {
  dropped: number;
  errors: OnevidError[];
  issues: string[];
  tracks: SubtitleTrack[];
}

/** Lee la respuesta de `POST /v1/subtitles`. */
export function parseSubtitlesResponse(input: unknown): ParsedSubtitles {
  const data = requireRecord(input, "subtitles response");
  const { dropped, issues, items } = parseItems(
    requireList(data, "tracks", "subtitles response"),
    tolerantSchemas.subtitleTrack,
    "tracks"
  );
  return { dropped, errors: parseErrors(data.errors), issues, tracks: items };
}

/** Lee un cuerpo `{ error }`. Devuelve `undefined` si el cuerpo no tiene esa forma. */
export function parseErrorResponse(input: unknown): OnevidError | undefined {
  const parsed = tolerantSchemas.errorResponse.safeParse(stripNulls(input));
  return parsed.success ? parsed.data.error : undefined;
}
