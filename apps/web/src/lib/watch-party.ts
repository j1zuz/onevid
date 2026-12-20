import { and, eq } from "drizzle-orm";
import {
  watchRoom,
  watchRoomMember,
  watchRoomState,
} from "@/lib/auth-schema";
import { db } from "@/lib/db";
import {
  WATCH_ROOM_MAX_PARTICIPANTS,
  type WatchContentType,
  type WatchRoomDTO,
  type WatchRoomStateDTO,
} from "@/lib/watch-party-types";

export const WATCH_CHANNEL_TYPE = "team";

export type WatchRoomRow = typeof watchRoom.$inferSelect;
export type WatchRoomStateRow = typeof watchRoomState.$inferSelect;
export type WatchRoomMemberRow = typeof watchRoomMember.$inferSelect;

const STREAM_API_BASE_URL = "https://chat.stream-io-api.com";

export interface WatchStreamUser {
  id: string;
  name?: string;
  image?: string;
  onevid_avatar?: string;
  [key: string]: unknown;
}

export interface WatchStreamChannel {
  create(): Promise<void>;
  addMembers(members: string[]): Promise<void>;
  removeMembers(members: string[]): Promise<void>;
  sendEvent(event: Record<string, unknown>): Promise<void>;
  delete(options?: { hard_delete?: boolean }): Promise<void>;
}

export interface WatchStreamClient {
  createToken(userId: string, exp?: number, iat?: number): Promise<string>;
  upsertUser(user: WatchStreamUser): Promise<void>;
  channel(
    type: string,
    id: string,
    data?: Record<string, unknown>
  ): WatchStreamChannel;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index] as number);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function encodeJsonSegment(value: unknown): string {
  return base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));
}

async function signStreamToken(
  payload: Record<string, unknown>,
  secret: string
): Promise<string> {
  const header = encodeJsonSegment({ alg: "HS256", typ: "JWT" });
  const body = encodeJsonSegment(payload);
  const input = `${header}.${body}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(input)
  );
  return `${input}.${base64UrlEncode(new Uint8Array(signature))}`;
}

const serverTokenPromises = new Map<string, Promise<string>>();

function getStreamServerToken(secret: string): Promise<string> {
  let tokenPromise = serverTokenPromises.get(secret);
  if (!tokenPromise) {
    tokenPromise = signStreamToken({ server: true }, secret);
    tokenPromise.catch(() => serverTokenPromises.delete(secret));
    serverTokenPromises.set(secret, tokenPromise);
  }
  return tokenPromise;
}

let cachedStreamClient: {
  apiKey: string;
  apiSecret: string;
  client: WatchStreamClient;
} | null = null;

/**
 * Cliente mínimo de la API de Stream Chat para el servidor.
 *
 * No usamos el SDK `stream-chat` en el servidor: su build ESM (el que resuelve
 * el bundler del Worker) trae `https`, `jsonwebtoken`, `crypto` y `zlib`
 * reemplazados por módulos vacíos, así que falla al crear el cliente
 * (`https.Agent`) y al firmar los JWT. Aquí hablamos directo con la API REST
 * usando `fetch` y firmamos los tokens HS256 con Web Crypto.
 *
 * Devuelve `null` si faltan credenciales para que las rutas respondan 503.
 */
export function getStreamServerClient(): WatchStreamClient | null {
  const apiKey = process.env.STREAM_API_KEY;
  const apiSecret = process.env.STREAM_API_SECRET;
  if (!(apiKey && apiSecret)) {
    return null;
  }
  const streamKey: string = apiKey;
  const streamSecret: string = apiSecret;
  if (
    cachedStreamClient &&
    cachedStreamClient.apiKey === streamKey &&
    cachedStreamClient.apiSecret === streamSecret
  ) {
    return cachedStreamClient.client;
  }

  async function request(
    method: "GET" | "POST" | "DELETE",
    path: string,
    body?: unknown,
    query?: Record<string, string>
  ): Promise<unknown> {
    const token = await getStreamServerToken(streamSecret);
    const params = new URLSearchParams({ api_key: streamKey, ...query });
    const response = await fetch(
      `${STREAM_API_BASE_URL}${path}?${params.toString()}`,
      {
        method,
        headers: {
          Authorization: token,
          "Stream-Auth-Type": "jwt",
          Accept: "application/json",
          ...(body !== undefined
            ? { "Content-Type": "application/json" }
            : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }
    );
    const text = await response.text();
    if (!response.ok) {
      let detail = text.slice(0, 300);
      try {
        const parsed = JSON.parse(text) as { message?: string };
        if (parsed?.message) {
          detail = parsed.message;
        }
      } catch {
        /* respuesta no JSON */
      }
      throw new Error(
        `Stream ${method} ${path} falló (${response.status}): ${detail}`
      );
    }
    return text ? JSON.parse(text) : null;
  }

  function channelPath(type: string, id: string): string {
    return `/channels/${encodeURIComponent(type)}/${encodeURIComponent(id)}`;
  }

  const client: WatchStreamClient = {
    async createToken(userId, exp, iat) {
      const payload: Record<string, unknown> = { user_id: userId };
      if (exp) {
        payload.exp = exp;
      }
      if (iat) {
        payload.iat = iat;
      }
      return signStreamToken(payload, streamSecret);
    },

    async upsertUser(user) {
      await request("POST", "/users", { users: { [user.id]: user } });
    },

    channel(type, id, data = {}) {
      return {
        async create() {
          await request("POST", `${channelPath(type, id)}/query`, {
            data,
            state: false,
            watch: false,
            presence: false,
          });
        },
        async addMembers(members) {
          await request("POST", channelPath(type, id), {
            add_members: members,
          });
        },
        async removeMembers(members) {
          await request("POST", channelPath(type, id), {
            remove_members: members,
          });
        },
        async sendEvent(event) {
          await request("POST", `${channelPath(type, id)}/event`, { event });
        },
        async delete(options = {}) {
          const query = options.hard_delete
            ? { hard_delete: "true" }
            : undefined;
          await request("DELETE", channelPath(type, id), undefined, query);
        },
      };
    },
  };

  cachedStreamClient = { apiKey: streamKey, apiSecret: streamSecret, client };
  return client;
}

export function watchChannelId(roomId: string): string {
  return `watch-${roomId}`;
}

export function createId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function toWatchRoomDTO(
  room: WatchRoomRow
): WatchRoomDTO {
  return {
    id: room.id,
    hostUserId: room.hostUserId,
    contentType: room.contentType as WatchContentType,
    contentId: room.contentId,
    rawId: room.rawId,
    isAddon: room.isAddon,
    season: room.season,
    episode: room.episode,
    title: room.title,
    poster: room.poster,
    background: room.background,
    status: room.status as WatchRoomDTO["status"],
    maxParticipants: room.maxParticipants,
    createdAt: room.createdAt.toISOString(),
  };
}

export function toWatchStateDTO(
  state: WatchRoomStateRow | undefined
): WatchRoomStateDTO {
  return {
    positionSec: state?.positionSec ?? 0,
    playing: state?.isPlaying ?? false,
    rate: state?.rate ?? 1,
    updatedAt: (state?.updatedAt ?? new Date()).toISOString(),
  };
}

export async function getWatchRoom(
  roomId: string
): Promise<WatchRoomRow | null> {
  const [room] = await db
    .select()
    .from(watchRoom)
    .where(eq(watchRoom.id, roomId))
    .limit(1);
  return room ?? null;
}

export async function getWatchRoomWithState(
  roomId: string
): Promise<{ room: WatchRoomRow; state: WatchRoomStateRow | undefined } | null> {
  const room = await getWatchRoom(roomId);
  if (!room) {
    return null;
  }
  const [state] = await db
    .select()
    .from(watchRoomState)
    .where(eq(watchRoomState.roomId, roomId))
    .limit(1);
  return { room, state };
}

export async function getWatchRoomMember(
  roomId: string,
  userId: string
): Promise<WatchRoomMemberRow | null> {
  const [member] = await db
    .select()
    .from(watchRoomMember)
    .where(
      and(
        eq(watchRoomMember.roomId, roomId),
        eq(watchRoomMember.userId, userId)
      )
    )
    .limit(1);
  return member ?? null;
}

/**
 * Crea (o recupera) el canal de Chat de la sala y garantiza que el usuario
 * esté suscrito. `channel.create()` es idempotente: si el canal ya existe,
 * devuelve su estado sin borrar a los miembros anteriores.
 */
export async function ensureWatchChannel(params: {
  room: WatchRoomRow;
  userId: string;
  userName: string;
  userImage?: string | null;
  /** Avatar del perfil de onevid (clave de gradiente o `sticker:<id>`). */
  userAvatar?: string | null;
}): Promise<{ client: WatchStreamClient; channelId: string; channelType: string }> {
  const client = getStreamServerClient();
  if (!client) {
    throw new Error("Stream no está configurado");
  }

  const { room, userId, userName, userImage, userAvatar } = params;
  await client.upsertUser({
    id: userId,
    name: userName,
    ...(userImage ? { image: userImage } : {}),
    // Campo custom para que la sala pinte el avatar de perfil de onevid
    // (incluidos los stickers) en vez del avatar de la cuenta de hackw.
    ...(userAvatar ? { onevid_avatar: userAvatar } : {}),
  });

  const channelId = watchChannelId(room.id);
  const channel = client.channel(WATCH_CHANNEL_TYPE, channelId, {
    name: room.title,
    created_by_id: room.hostUserId,
    watch_room_id: room.id,
    members: [userId],
  });

  await channel.create();
  await channel.addMembers([userId]);

  return {
    client,
    channelId,
    channelType: WATCH_CHANNEL_TYPE,
  };
}

/** Avisa al canal de que la sala cambió de host (p. ej. al salir el host). */
export async function sendWatchHostEvent(roomId: string, hostId: string) {
  const client = getStreamServerClient();
  if (!client) {
    return;
  }
  const channel = client.channel(WATCH_CHANNEL_TYPE, watchChannelId(roomId));
  await channel.sendEvent({
    type: "watch_host",
    hostId,
    user_id: hostId,
  });
}

/**
 * Avisa al cliente expulsado (y al resto) de que ese usuario ya no está en la
 * sala. El cliente que coincide con `userId` cierra el reproductor.
 */
export async function sendWatchKickEvent(roomId: string, userId: string) {
  const client = getStreamServerClient();
  if (!client) {
    return;
  }
  const channel = client.channel(WATCH_CHANNEL_TYPE, watchChannelId(roomId));
  await channel.sendEvent({
    type: "watch_kick",
    userId,
    user_id: userId,
  });
}

/** Avisa a los invitados de que la sala terminó. */
export async function sendWatchEndEvent(roomId: string, userId: string) {
  const client = getStreamServerClient();
  if (!client) {
    return;
  }
  const channel = client.channel(WATCH_CHANNEL_TYPE, watchChannelId(roomId));
  await channel.sendEvent({
    type: "watch_end",
    user_id: userId,
  });
}

/**
 * Borra el canal de Stream de una sala. `hard_delete` elimina también los
 * mensajes y adjuntos: la watch party es efímera y no guardamos historial.
 */
export async function deleteWatchChannel(
  roomId: string,
  channelType: string = WATCH_CHANNEL_TYPE
) {
  const client = getStreamServerClient();
  if (!client) {
    return;
  }
  const channel = client.channel(channelType, watchChannelId(roomId));
  await channel.delete({ hard_delete: true });
}

/**
 * Borra el canal de Chat y la fila de la sala (los miembros y el estado caen
 * por `onDelete: cascade`). Incluye el tipo legacy `messaging` para limpiar las
 * salas creadas antes de separar los canales de hackw.
 */
export async function deleteWatchRoom(roomId: string) {
  await Promise.allSettled([
    deleteWatchChannel(roomId, WATCH_CHANNEL_TYPE),
    deleteWatchChannel(roomId, "messaging"),
  ]);
  await db.delete(watchRoom).where(eq(watchRoom.id, roomId));
}

/** Quita al usuario del canal de Chat para que deje de recibir eventos. */
export async function removeWatchChannelMember(
  roomId: string,
  userId: string
) {
  const client = getStreamServerClient();
  if (!client) {
    return;
  }
  const channel = client.channel(WATCH_CHANNEL_TYPE, watchChannelId(roomId));
  await channel.removeMembers([userId]);
}

export { WATCH_ROOM_MAX_PARTICIPANTS };
