import { StreamChat } from 'stream-chat';
import { apiFetch } from './api';

/**
 * Cliente de Stream Chat para la sala de "Ver juntos" en la app.
 *
 * La app solo chatea: la reproducción vive en la TV (o en la web). El servidor
 * sigue siendo el dueño de la sala (miembros, estado, cierre); aquí solo se
 * replica el chat y la lista de participantes con el mismo contrato que usa la
 * web (`/api/watch-rooms/[id]/join`).
 */

export interface WatchRoomDTO {
  id: string;
  title: string;
  contentType: 'movie' | 'series';
  status: 'open' | 'ended';
  poster: string | null;
  background: string | null;
  contentId: string;
  rawId: string;
  isAddon: boolean;
  season: number;
  episode: number;
}

export interface WatchJoinData {
  apiKey: string;
  token: string;
  userId: string;
  userName: string;
  userImage: string | null;
  userAvatar: string | null;
  channelId: string;
  channelType: string;
  room: WatchRoomDTO;
  serverTime: number;
  isHost: boolean;
}

export interface WatchChatReaction {
  emoji: string;
  count: number;
  /** El usuario actual reaccionó con este emoji. */
  mine: boolean;
}

export interface WatchChatAttachment {
  type: string;
  imageUrl?: string;
  assetUrl?: string;
  title?: string;
  /** Duración en segundos de los mensajes de voz. */
  duration?: number;
}

export interface MessageReactionOption {
  emoji: string;
  label: string;
  type: string;
}

/**
 * Reacciones por mensaje de la watch party (mismos alias que la web).
 *
 * Stream solo admite `type` con letras, números, `_`, `-` y `.`: no se puede
 * guardar un emoji directamente (`reaction.type is not valid`). Se usa un alias
 * estable por emoji y se traduce en ambos sentidos.
 */
export const MESSAGE_REACTIONS: MessageReactionOption[] = [
  { emoji: '😂', label: 'Risa', type: 'haha' },
  { emoji: '👍', label: 'Me gusta', type: 'like' },
  { emoji: '❤️', label: 'Me encanta', type: 'love' },
  { emoji: '😔', label: 'Triste', type: 'sad' },
  { emoji: '😮', label: 'Sorpresa', type: 'wow' },
  { emoji: '🔥', label: 'Fuego', type: 'fire' },
];

/** Reacciones flotantes rápidas (misma fila que la web). */
export const QUICK_REACTIONS = [
  '❤️',
  '😂',
  '😮',
  '🔥',
  '😍',
  '😢',
  '😡',
  '👏',
] as const;

const EXTRA_REACTION_ALIASES: Record<string, string> = {
  angry: '😡',
  clap: '👏',
  cry: '😢',
  heart_eyes: '😍',
};

const TYPE_TO_EMOJI: Record<string, string> = {
  ...Object.fromEntries(
    MESSAGE_REACTIONS.map((option) => [option.type, option.emoji]),
  ),
  ...EXTRA_REACTION_ALIASES,
};

const EMOJI_TO_TYPE: Record<string, string> = Object.fromEntries(
  MESSAGE_REACTIONS.map((option) => [option.emoji, option.type]),
);

/** Emoji con el que se pinta un `type` guardado en Stream. */
export function reactionEmoji(type: string): string {
  return TYPE_TO_EMOJI[type] ?? type;
}

/** `type` válido para Stream a partir del emoji elegido en la UI. */
export function reactionType(emoji: string): string {
  const known = EMOJI_TO_TYPE[emoji];
  if (known) return known;
  const clean = emoji.replace(/[^\w.-]/g, '').slice(0, 24);
  return clean || 'like';
}

export interface WatchChatMessage {
  id: string;
  text: string;
  userId: string;
  userName: string;
  userImage: string | null;
  avatar: string | null;
  createdAt: string;
  reactions: WatchChatReaction[];
  attachments: WatchChatAttachment[];
}

export type WatchSyncAction = 'play' | 'pause' | 'seek' | 'heartbeat';

export interface WatchMember {
  userId: string;
  name: string;
  image: string | null;
  avatar: string | null;
  online: boolean | null;
}

interface StreamUser {
  id?: string;
  name?: string;
  image?: string;
  onevid_avatar?: string;
  online?: boolean;
}

export class WatchJoinError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/**
 * Entra (o vuelve a entrar) a la sala y devuelve el token de Stream.
 *
 * Usa `apiFetch` para mandar el Bearer, el perfil activo y el User-Agent que
 * Cloudflare deja pasar: la ruta exige sesión.
 */
export async function joinWatchRoom(roomId: string): Promise<WatchJoinData> {
  try {
    return await apiFetch<WatchJoinData>(
      `/api/watch-rooms/${encodeURIComponent(roomId)}/join`,
      { method: 'POST' },
    );
  } catch (e) {
    throw new WatchJoinError(
      e instanceof Error ? e.message : 'No se pudo entrar a la sala.',
      0,
    );
  }
}

type StreamMessage = {
  id?: string;
  text?: string;
  created_at?: string | Date;
  attachments?: {
    type?: string;
    image_url?: string;
    asset_url?: string;
    title?: string;
    duration?: number;
  }[];
  reaction_counts?: Record<string, number> | null;
  reaction_groups?: Record<string, { count?: number } | number> | null;
  reactions?: { type?: string; count?: number }[] | null;
  own_reactions?: { type?: string }[] | null;
  user?: {
    id?: string;
    name?: string;
    image?: string;
    onevid_avatar?: string;
  } | null;
};

function messageReactions(message: StreamMessage): WatchChatReaction[] {
  const own = new Set(
    (message.own_reactions ?? [])
      .map((reaction) => reaction.type)
      .filter((type): type is string => Boolean(type)),
  );
  const groups = message.reaction_groups ?? message.reaction_counts;
  if (groups && typeof groups === 'object' && !Array.isArray(groups)) {
    return Object.entries(groups)
      .map(([type, value]) => ({
        type,
        count:
          typeof value === 'number'
            ? value
            : Number(value?.count ?? 0) || 0,
      }))
      .filter(({ count }) => count > 0)
      .map(({ type, count }) => ({
        emoji: reactionEmoji(type),
        count,
        mine: own.has(type),
      }))
      .sort((a, b) => b.count - a.count);
  }
  if (Array.isArray(message.reactions)) {
    const counts = new Map<string, number>();
    for (const item of message.reactions) {
      const type = item?.type;
      if (!type) continue;
      counts.set(type, (counts.get(type) ?? 0) + (Number(item.count) || 1));
    }
    return [...counts.entries()]
      .map(([type, count]) => ({
        emoji: reactionEmoji(type),
        count,
        mine: own.has(type),
      }))
      .sort((a, b) => b.count - a.count);
  }
  return [];
}

export function reactionsFor(message: unknown): WatchChatReaction[] {
  return messageReactions(message as StreamMessage);
}

/** Convierte un mensaje de Stream al modelo de la app. */
export function toChatMessage(
  message: StreamMessage,
  fallbackName: string,
): WatchChatMessage | null {
  if (!message.id) return null;
  const createdAt =
    message.created_at instanceof Date
      ? message.created_at.toISOString()
      : (message.created_at ?? new Date().toISOString());

  return {
    id: message.id,
    text: (message.text ?? '').trim(),
    userId: message.user?.id ?? '',
    userName: message.user?.name?.trim() || fallbackName,
    userImage: message.user?.image ?? null,
    avatar: message.user?.onevid_avatar ?? null,
    createdAt,
    attachments: (message.attachments ?? [])
      .map((attachment) => ({
        type: attachment.type ?? 'file',
        imageUrl: attachment.image_url,
        assetUrl: attachment.asset_url,
        title: attachment.title,
        duration:
          typeof attachment.duration === 'number'
            ? attachment.duration
            : undefined,
      }))
      .filter((attachment) => attachment.imageUrl || attachment.assetUrl),
    reactions: messageReactions(message),
  };
}

/** Une mensajes sin duplicar (eventos y estado inicial pueden solaparse). */
export function upsertMessage(
  list: WatchChatMessage[],
  next: WatchChatMessage,
): WatchChatMessage[] {
  const index = list.findIndex((item) => item.id === next.id);
  if (index === -1) return [...list, next].sort(byCreatedAt);
  const copy = [...list];
  copy[index] = next;
  return copy.sort(byCreatedAt);
}

function byCreatedAt(a: WatchChatMessage, b: WatchChatMessage): number {
  return a.createdAt.localeCompare(b.createdAt);
}

/** Miembros de la sala a partir del estado del canal (Stream los indexa por id). */
export function toMembers(
  members:
    | Record<string, { user?: StreamUser | null }>
    | { user?: StreamUser | null }[],
  fallbackName: string,
): WatchMember[] {
  const list = Array.isArray(members) ? members : Object.values(members);
  return list
    .map((member) => member.user)
    .filter((user): user is StreamUser & { id: string } => Boolean(user?.id))
    .map((user) => ({
      userId: user.id,
      name: user.name?.trim() || fallbackName,
      image: user.image ?? null,
      avatar: user.onevid_avatar ?? null,
      online: typeof user.online === 'boolean' ? user.online : null,
    }));
}

let connecting: Promise<StreamChat> | null = null;

/**
 * Conexión única al chat. Compartir la promesa evita abrir dos WebSocket si la
 * pantalla se monta dos veces (Fast Refresh, navegación rápida).
 */
export async function connectWatchClient(
  join: WatchJoinData,
): Promise<StreamChat> {
  const client = StreamChat.getInstance(join.apiKey);
  if (client.userID === join.userId) return client;
  if (connecting) return connecting;

  if (client.userID) {
    await client.disconnectUser();
  }

  connecting = client
    .connectUser(
      {
        id: join.userId,
        name: join.userName,
        image: join.userImage ?? undefined,
        onevid_avatar: join.userAvatar ?? undefined,
      } as never,
      join.token,
    )
    .then(() => client)
    .finally(() => {
      connecting = null;
    });

  return connecting;
}
