import { relations } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { OnevidAuth, OnevidCapabilities } from "@/lib/addons/types";
import type { AddonCatalogRef, OneVidFeedRow } from "@/lib/onevid-feed";
import type { QualityPref } from "@/lib/stream-quality";

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text("image"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at")
    .defaultNow()
    .$onUpdate(() => /* @__PURE__ */ new Date())
    .notNull(),
  username: text("username").unique(),
  displayUsername: text("display_username"),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // Tienda activa del plugin organization de store.hackw.tech. Esta app no la
    // usa; se declara para que `drizzle-kit push` no la borre.
    activeOrganizationId: text("active_organization_id"),
  },
  (table) => [index("session_userId_idx").on(table.userId)]
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at"),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index("account_userId_idx").on(table.userId)]
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)]
);

export const apikey = pgTable(
  "apikey",
  {
    id: text("id").primaryKey(),
    configId: text("config_id").default("default").notNull(),
    name: text("name"),
    start: text("start"),
    referenceId: text("reference_id").notNull(),
    prefix: text("prefix"),
    key: text("key").notNull(),
    refillInterval: integer("refill_interval"),
    refillAmount: integer("refill_amount"),
    lastRefillAt: timestamp("last_refill_at"),
    enabled: boolean("enabled").default(true),
    rateLimitEnabled: boolean("rate_limit_enabled").default(true),
    rateLimitTimeWindow: integer("rate_limit_time_window").default(86_400_000),
    rateLimitMax: integer("rate_limit_max").default(10),
    requestCount: integer("request_count").default(0),
    remaining: integer("remaining"),
    lastRequest: timestamp("last_request"),
    expiresAt: timestamp("expires_at"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
    permissions: text("permissions"),
    metadata: text("metadata"),
  },
  (table) => [
    index("apikey_configId_idx").on(table.configId),
    index("apikey_referenceId_idx").on(table.referenceId),
    index("apikey_key_idx").on(table.key),
  ]
);

export const userRelations = relations(user, ({ many }) => ({
  sessions: many(session),
  accounts: many(account),
  oneVid: many(oneVid),
  oneVidAddons: many(oneVidAddon),
}));

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, {
    fields: [session.userId],
    references: [user.id],
  }),
}));

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, {
    fields: [account.userId],
    references: [user.id],
  }),
}));

export const oneVid = pgTable(
  "one_vid",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    torboxApiKey: text("torbox_api_key"),
    // Token privado de Real-Debrid (https://real-debrid.com/apitoken). Se guarda
    // cifrado con `encryptSecret`, igual que la key de TorBox.
    realDebridApiKey: text("real_debrid_api_key"),
    // Proveedor debrid que resuelve los magnets. NULL = nunca eligió uno:
    // se usa el que tenga key (TorBox primero, por compatibilidad).
    debridProvider: text("debrid_provider"),
    setupCompleted: boolean("setup_completed").default(false).notNull(),
    // Filas del feed de inicio, en el orden elegido por el usuario en el paso 2
    // del stepper. NULL = nunca configurado → /home usa DEFAULT_FEED_ROWS.
    feedRows: jsonb("feed_rows").$type<OneVidFeedRow[]>(),
    // Igual que feedRows pero para la superficie "Descubrir" (segunda pestaña
    // del paso 2, y el tab Descubrir de la app). NULL → DEFAULT_DISCOVER_ROWS.
    discoverRows: jsonb("discover_rows").$type<OneVidFeedRow[]>(),
    // Orden y filtro de calidad de las fuentes de streaming, tal como el usuario
    // los dejó en Configuración. Lo aplica el servidor en /api/stream/sources,
    // así que manda también sobre qué fuente arranca (`sources[0]`) y vale por
    // igual para la web y para la app. NULL = nunca configurado →
    // DEFAULT_QUALITY_ORDER.
    streamQualityOrder: jsonb("stream_quality_order").$type<QualityPref[]>(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index("one_vid_userId_idx").on(table.userId)]
);

export const oneVidAddon = pgTable(
  "one_vid_addon",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    baseUrl: text("base_url").notNull(),
    manifestId: text("manifest_id").notNull(),
    manifestName: text("manifest_name").notNull(),
    manifestVersion: text("manifest_version"),
    manifestDescription: text("manifest_description"),
    supportsStreams: boolean("supports_streams").default(false).notNull(),
    // Addon Stremio estándar que declara `resources: ["stream"]` en su
    // manifest, en vez del `supported_endpoints.streams` de OneVLP. Se
    // resuelve pegando a `/stream/:type/:id.json` (ver stream/sources/route.ts).
    supportsStremioStreams: boolean("supports_stremio_streams")
      .default(false)
      .notNull(),
    // Catálogos propios del addon (manifest.catalogs, formato Stremio). NULL
    // o [] = el addon no declara catálogos, solo resuelve streams.
    catalogs: jsonb("catalogs").$type<AddonCatalogRef[]>(),
    // Addon del protocolo Onevid (`GET /v1/manifest`). Cuando es true, el addon
    // se consulta solo por ese protocolo y `capabilities` guarda lo que declara
    // su manifest. NULL en los addons Stremio y legacy.
    supportsOnevid: boolean("supports_onevid").default(false).notNull(),
    capabilities: jsonb("capabilities").$type<OnevidCapabilities>(),
    // Token Bearer que el addon Onevid dio al usuario. Cifrado con secret-box;
    // se lee solo con `readAddonToken` y nunca sale del servidor.
    authToken: text("auth_token"),
    // Bloque `auth` del manifest Onevid. NULL si el addon no usa token.
    manifestAuth: jsonb("manifest_auth").$type<OnevidAuth>(),
    // Última lectura del manifest Onevid después de instalar. NULL = aún no se
    // leyó de nuevo. `manifestTtlSeconds` es `cache.manifestTtlSeconds`.
    manifestCheckedAt: timestamp("manifest_checked_at"),
    manifestTtlSeconds: integer("manifest_ttl_seconds"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index("one_vid_addon_userId_idx").on(table.userId)]
);

export const oneVidLiveTvSource = pgTable(
  "one_vid_live_tv_source",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    name: text("name").notNull(),
    sourceType: text("source_type").notNull().default("m3u"),
    epgUrl: text("epg_url"),
    channelCount: integer("channel_count").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("one_vid_live_tv_source_user_url_unique").on(table.userId, table.url),
  ]
);

export const oneVidRelations = relations(oneVid, ({ one }) => ({
  user: one(user, {
    fields: [oneVid.userId],
    references: [user.id],
  }),
}));

export const oneVidAddonRelations = relations(oneVidAddon, ({ one }) => ({
  user: one(user, {
    fields: [oneVidAddon.userId],
    references: [user.id],
  }),
}));

// Netflix-style profiles under a single account (max 5, enforced in the API).
export const oneVidProfile = pgTable(
  "onevid_profile",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // Avatar color key: black|blue|green|orange|purple|red (images live in the app).
    avatar: text("avatar").default("blue").notNull(),
    isKids: boolean("is_kids").default(false).notNull(),
    // Optional per-profile 4-digit PIN (scrypt hash). null = no lock (Netflix-style).
    pinHash: text("pin_hash"),
    // Failed PIN attempts and temporary lockout. Persisted so the 4-digit
    // space cannot be guessed across isolates/restarts.
    pinFailedAttempts: integer("pin_failed_attempts").default(0).notNull(),
    pinLockedUntil: timestamp("pin_locked_until", { withTimezone: true }),
    // Idioma de la interfaz/catálogo propio del perfil. null → idioma de la
    // cuenta (cookie NEXT_LOCALE).
    language: text("language"),
    // Orden/filtro de calidad propio del perfil. null → el de la cuenta.
    streamQualityOrder: jsonb("stream_quality_order").$type<QualityPref[]>(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("onevid_profile_user").on(table.userId)]
);

// Per-profile favorites / watchlist, stored in hackw (TMDB has no profile concept).
export const oneVidProfileSaved = pgTable(
  "onevid_profile_saved",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id")
      .notNull()
      .references(() => oneVidProfile.id, { onDelete: "cascade" }),
    mediaId: text("media_id").notNull(),
    mediaType: text("media_type").notNull(), // 'movie' | 'series'
    kind: text("kind").notNull(), // 'favorite' | 'watchlist'
    name: text("name"),
    poster: text("poster"),
    background: text("background"),
    year: text("year"),
    // Última vez que se releyó la metadata desde TMDB. Los Términos de la API
    // prohíben conservarla más de 6 meses sin refrescarla.
    metadataRefreshedAt: timestamp("metadata_refreshed_at")
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("onevid_profile_saved_unique").on(
      table.profileId,
      table.mediaType,
      table.mediaId,
      table.kind
    ),
  ]
);

// Per-profile watch progress ("Continue watching"), synced server-side so a
// title resumes across web, mobile and TV. Keyed by TMDB mediaId (+ season/
// episode for series), NOT by stream URL (which changes across addons/sessions).
export const oneVidProfileProgress = pgTable(
  "onevid_profile_progress",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id")
      .notNull()
      .references(() => oneVidProfile.id, { onDelete: "cascade" }),
    mediaId: text("media_id").notNull(),
    mediaType: text("media_type").notNull(), // 'movie' | 'series'
    // 0/0 sentinel for movies (never null: Postgres treats NULLs as distinct,
    // which would break the unique index used for upserts).
    season: integer("season").default(0).notNull(),
    episode: integer("episode").default(0).notNull(),
    positionSec: integer("position_sec").notNull(),
    durationSec: integer("duration_sec").default(0).notNull(),
    finished: boolean("finished").default(false).notNull(),
    name: text("name"),
    poster: text("poster"),
    background: text("background"),
    logo: text("logo"),
    year: text("year"),
    // Última relectura de la metadata desde TMDB (ver `onevid_profile_saved`).
    metadataRefreshedAt: timestamp("metadata_refreshed_at")
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("onevid_profile_progress_unique").on(
      table.profileId,
      table.mediaType,
      table.mediaId,
      table.season,
      table.episode
    ),
    index("onevid_profile_progress_profile").on(
      table.profileId,
      table.updatedAt
    ),
  ]
);

export const oneVidProfileRelations = relations(oneVidProfile, ({ one }) => ({
  user: one(user, {
    fields: [oneVidProfile.userId],
    references: [user.id],
  }),
}));

export const oneVidProfileSavedRelations = relations(
  oneVidProfileSaved,
  ({ one }) => ({
    profile: one(oneVidProfile, {
      fields: [oneVidProfileSaved.profileId],
      references: [oneVidProfile.id],
    }),
  })
);

export const oneVidProfileProgressRelations = relations(
  oneVidProfileProgress,
  ({ one }) => ({
    profile: one(oneVidProfile, {
      fields: [oneVidProfileProgress.profileId],
      references: [oneVidProfile.id],
    }),
  })
);

export const deviceCode = pgTable(
  "device_code",
  {
    id: text("id").primaryKey(),
    deviceCode: text("device_code").notNull().unique(),
    userCode: text("user_code").notNull().unique(),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    clientId: text("client_id"),
    scope: text("scope"),
    status: text("status").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    lastPolledAt: timestamp("last_polled_at"),
    pollingInterval: integer("polling_interval"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  // `device_code` y `user_code` ya llevan UNIQUE, así que un índice extra
  // sobre la misma columna solo duplicaba escrituras. `user_id` es FK y no
  // tiene índice automático en Postgres.
  (table) => [index("device_code_user_id_idx").on(table.userId)]
);

// ─── Watch party ────────────────────────────────────────────────────────────
// Salas privadas de co-visualización. El video NO pasa por Stream: cada
// cliente reproduce su propia fuente y solo se sincroniza play/pause/seek por
// el canal de Chat. `rawId` conserva temporada/episodio para abrir el mismo
// episodio, y `contentId` el id base del catálogo/addon.

export const watchRoom = pgTable(
  "watch_room",
  {
    id: text("id").primaryKey(),
    hostUserId: text("host_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    contentType: text("content_type").notNull(), // 'movie' | 'series'
    contentId: text("content_id").notNull(),
    rawId: text("raw_id").notNull(),
    isAddon: boolean("is_addon").default(false).notNull(),
    season: integer("season").default(0).notNull(),
    episode: integer("episode").default(0).notNull(),
    title: text("title").notNull(),
    poster: text("poster"),
    background: text("background"),
    status: text("status").default("open").notNull(), // 'open' | 'ended'
    maxParticipants: integer("max_participants").default(5).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    index("watch_room_host").on(table.hostUserId),
    index("watch_room_status").on(table.status, table.createdAt),
  ]
);

export const watchRoomMember = pgTable(
  "watch_room_member",
  {
    id: text("id").primaryKey(),
    roomId: text("room_id")
      .notNull()
      .references(() => watchRoom.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    image: text("image"),
    role: text("role").default("guest").notNull(), // 'host' | 'guest'
    joinedAt: timestamp("joined_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("watch_room_member_unique").on(table.roomId, table.userId),
    index("watch_room_member_room").on(table.roomId, table.joinedAt),
    index("watch_room_member_user_id_idx").on(table.userId),
  ]
);

export const watchRoomState = pgTable("watch_room_state", {
  roomId: text("room_id")
    .primaryKey()
    .references(() => watchRoom.id, { onDelete: "cascade" }),
  positionSec: integer("position_sec").default(0).notNull(),
  isPlaying: boolean("is_playing").default(false).notNull(),
  rate: real("rate").default(1).notNull(),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at")
    .defaultNow()
    .$onUpdate(() => /* @__PURE__ */ new Date())
    .notNull(),
});
