import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod/v4";
import {
  CatalogPageSchema,
  ErrorResponseSchema,
  EventsRequestSchema,
  LiveChannelsPageSchema,
  LiveChannelsRequestSchema,
  LiveEpgRequestSchema,
  LiveEpgResponseSchema,
  ManifestSchema,
  MediaRefSchema,
  StreamSchema,
  StreamsRequestSchema,
  StreamsResponseSchema,
  SubtitlesRequestSchema,
  SubtitlesResponseSchema,
} from "../src/schemas";

const SCHEMAS = {
  "catalog-page": { schema: CatalogPageSchema, title: "Onevid catalog page" },
  "error-response": {
    schema: ErrorResponseSchema,
    title: "Onevid error response",
  },
  "events-request": {
    schema: EventsRequestSchema,
    title: "Onevid events request",
  },
  "live-channels-page": {
    schema: LiveChannelsPageSchema,
    title: "Onevid live channels page",
  },
  "live-channels-request": {
    schema: LiveChannelsRequestSchema,
    title: "Onevid live channels request",
  },
  "live-epg-request": {
    schema: LiveEpgRequestSchema,
    title: "Onevid live EPG request",
  },
  "live-epg-response": {
    schema: LiveEpgResponseSchema,
    title: "Onevid live EPG response",
  },
  manifest: { schema: ManifestSchema, title: "Onevid manifest" },
  "media-ref": { schema: MediaRefSchema, title: "Onevid media reference" },
  stream: { schema: StreamSchema, title: "Onevid stream" },
  "streams-request": {
    schema: StreamsRequestSchema,
    title: "Onevid streams request",
  },
  "streams-response": {
    schema: StreamsResponseSchema,
    title: "Onevid streams response",
  },
  "subtitles-request": {
    schema: SubtitlesRequestSchema,
    title: "Onevid subtitles request",
  },
  "subtitles-response": {
    schema: SubtitlesResponseSchema,
    title: "Onevid subtitles response",
  },
};

export const SCHEMA_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../schema"
);

/**
 * Texto de cada archivo de `schema/`, por nombre de archivo. Los esquemas
 * describen el JSON después de quitar los `null` (en el protocolo, `null` y
 * "ausente" son lo mismo).
 */
export function buildJsonSchemas(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(SCHEMAS).map(([name, { schema, title }]) => [
      `${name}.json`,
      `${JSON.stringify({ title, ...z.toJSONSchema(schema, { io: "input" }) }, null, 2)}\n`,
    ])
  );
}

if (import.meta.main) {
  mkdirSync(SCHEMA_DIR, { recursive: true });
  for (const [file, text] of Object.entries(buildJsonSchemas())) {
    writeFileSync(join(SCHEMA_DIR, file), text);
  }
}
