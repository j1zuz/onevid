import type { Channel } from 'stream-chat';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  connectWatchClient,
  reactionType,
  reactionsFor,
  toChatMessage,
  toMembers,
  upsertMessage,
  type WatchChatMessage,
  type WatchJoinData,
  type WatchMember,
  type WatchSyncAction,
} from '@/lib/watch-party';

type StreamUser = {
  id?: string;
  name?: string;
  image?: string;
  onevid_avatar?: string;
};

type StreamMessage = {
  id?: string;
  text?: string;
  created_at?: string | Date;
  user?: StreamUser | null;
};

type StreamEventLike = {
  custom?: unknown;
  message?: StreamMessage;
  user?: StreamUser;
  action?: string;
  positionSec?: number;
  playing?: boolean;
  rate?: number;
  hostId?: string;
  sentAt?: number;
  userId?: string;
  emoji?: string;
};

export interface WatchFloatingReaction {
  id: number;
  emoji: string;
}

export interface RemoteSync {
  action: WatchSyncAction;
  hostId: string;
  playing: boolean;
  positionSec: number;
  rate: number;
  sentAt: number;
}

/** Los custom events de Stream llegan con el payload en la raíz o en `custom`. */
function payloadOf(event: StreamEventLike): StreamEventLike {
  return (event.custom as StreamEventLike) ?? event;
}

/**
 * Estado de la watch party en la app: chat, miembros y sincronización.
 *
 * El servidor sigue mandando (miembros, estado, cierre); Stream solo transporta
 * mensajes y los eventos `watch_sync` / `watch_request`. Quien reproduce
 * (host) publica su posición; los demás la aplican en su propio reproductor.
 */
export function useWatchPartyChat({
  enabled,
  fallbackName,
  join,
  onRemoteSync,
  onSyncRequest,
}: {
  enabled: boolean;
  fallbackName: string;
  join: WatchJoinData | null;
  onRemoteSync?: (sync: RemoteSync) => void;
  onSyncRequest?: () => void;
}) {
  const [messages, setMessages] = useState<WatchChatMessage[]>([]);
  const [members, setMembers] = useState<WatchMember[]>([]);
  const [ready, setReady] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reactions, setReactions] = useState<WatchFloatingReaction[]>([]);
  const channelRef = useRef<Channel | null>(null);
  const channelId = join?.channelId;
  const fallbackNameRef = useRef(fallbackName);
  const reactionIdRef = useRef(0);

  useEffect(() => {
    fallbackNameRef.current = fallbackName;
  }, [fallbackName]);

  // Reacciones flotantes (las mismas que la web): se muestran 2,2 s y desaparecen.
  const addReaction = useCallback((emoji: string) => {
    reactionIdRef.current += 1;
    const id = reactionIdRef.current;
    setReactions((current) => [...current, { id, emoji }].slice(-12));
    setTimeout(() => {
      setReactions((current) => current.filter((item) => item.id !== id));
    }, 2200);
  }, []);

  const applyMessage = useCallback((raw: unknown) => {
    const next = toChatMessage(raw as never, fallbackNameRef.current);
    if (next) setMessages((current) => upsertMessage(current, next));
  }, []);

  const applyReactionPatch = useCallback((raw: unknown) => {
    const id = (raw as { id?: string } | null)?.id;
    if (!id) return;
    const nextReactions = reactionsFor(raw);
    setMessages((current) =>
      current.map((item) =>
        item.id === id ? { ...item, reactions: nextReactions } : item,
      ),
    );
  }, []);

  // Los callbacks cambian en cada render del reproductor; los guardamos en refs
  // para no reconectar el WebSocket por eso.
  const remoteSyncRef = useRef(onRemoteSync);
  const syncRequestRef = useRef(onSyncRequest);
  useEffect(() => {
    remoteSyncRef.current = onRemoteSync;
    syncRequestRef.current = onSyncRequest;
  }, [onRemoteSync, onSyncRequest]);

  useEffect(() => {
    if (!enabled || !join || !channelId) return;
    let cancelled = false;
    const subscriptions: ({ unsubscribe?: () => void } | (() => void))[] = [];

    async function run() {
      try {
        const client = await connectWatchClient(join as WatchJoinData);
        if (cancelled) return;

        const channel = client.channel(join!.channelType, join!.channelId);
        await channel.watch();
        if (cancelled) {
          await channel.stopWatching().catch(() => undefined);
          return;
        }
        channelRef.current = channel;

        setMessages(
          channel.state.messages
            .map((message) => toChatMessage(message, fallbackName))
            .filter((message): message is WatchChatMessage => message !== null),
        );
        setMembers(toMembers(channel.state.members, fallbackName));
        setReady(true);

        const on = (event: string, handler: (payload: StreamEventLike) => void) => {
          subscriptions.push(
            channel.on(event as never, handler as never) as unknown as {
              unsubscribe: () => void;
            },
          );
        };

        const onMessage = (event: StreamEventLike) => {
          if (event.message) applyMessage(event.message);
        };

        // Reacciones: el evento trae el mensaje (posiblemente parcial), así que
        // solo aplicamos sus reacciones al mensaje que ya tenemos.
        const onReaction = (event: StreamEventLike) => {
          if (event.message) applyReactionPatch(event.message);
        };
        on('reaction.new', onReaction);
        on('reaction.updated', onReaction);
        on('reaction.deleted', onReaction);

        on('message.new', onMessage);
        on('message.updated', onMessage);
        on('message.deleted', (event) => {
          const id = event.message?.id;
          if (id) setMessages((current) => current.filter((m) => m.id !== id));
        });

        on('watch_sync', (event) => {
          const payload = payloadOf(event);
          // Ignorar el eco del propio host.
          if (!payload.hostId || payload.hostId === join!.userId) return;
          remoteSyncRef.current?.({
            action: (payload.action as WatchSyncAction) ?? 'heartbeat',
            hostId: payload.hostId,
            playing: payload.playing === true,
            positionSec: Number(payload.positionSec) || 0,
            rate: Number(payload.rate) || 1,
            sentAt: Number(payload.sentAt) || Date.now(),
          });
        });

        // Un invitado pide el estado; el host responde con su `watch_sync`.
        on('watch_request', (event) => {
          const payload = payloadOf(event);
          if (payload.userId === join!.userId) return;
          syncRequestRef.current?.();
        });

        on('watch_reaction', (event) => {
          const payload = payloadOf(event);
          if (payload.emoji && payload.userId !== join!.userId) {
            addReaction(payload.emoji);
          }
        });

        on('watch_end', () => {
          setError('La sala terminó.');
        });

        const refreshMembers = () =>
          setMembers(toMembers(channel.state.members, fallbackName));
        on('member.added', refreshMembers);
        on('member.removed', refreshMembers);
        on('member.updated', refreshMembers);
        on('user.presence.changed', refreshMembers);
      } catch (e) {
        if (!cancelled) {
          setError(
            e instanceof Error
              ? e.message
              : 'No se pudo conectar el chat de la sala.',
          );
        }
      }
    }

    void run();

    return () => {
      cancelled = true;
      channelRef.current = null;
      setReady(false);
      for (const subscription of subscriptions) {
        if (typeof subscription === 'function') subscription();
        else subscription.unsubscribe?.();
      }
    };
  }, [channelId, enabled, fallbackName, join, addReaction, applyMessage, applyReactionPatch]);

  const sendMessage = useCallback(
    async (text: string): Promise<boolean> => {
      const channel = channelRef.current;
      const body = text.trim();
      if (!channel || !body || sending) return false;
      setSending(true);
      try {
        const response = await channel.sendMessage({ text: body });
        if (response.message) applyMessage(response.message);
        return true;
      } catch {
        return false;
      } finally {
        setSending(false);
      }
    },
    [sending, applyMessage],
  );

  /** Envía una reacción flotante a toda la sala (y la pinta en local). */
  const sendReaction = useCallback(
    (emoji: string) => {
      addReaction(emoji);
      if (!join) return;
      void channelRef.current
        ?.sendEvent({
          type: 'watch_reaction',
          emoji,
          userId: join.userId,
        } as never)
        .catch(() => undefined);
    },
    [addReaction, join],
  );

  const sendSync = useCallback(
    (action: WatchSyncAction, positionSec: number, playing: boolean) => {
      if (!join) return;
      void channelRef.current
        ?.sendEvent({
          type: 'watch_sync',
          action,
          hostId: join.userId,
          playing,
          positionSec,
          rate: 1,
          sentAt: Date.now(),
        } as never)
        .catch(() => undefined);
    },
    [join],
  );

  const requestSync = useCallback(
    (userId: string) => {
      void channelRef.current
        ?.sendEvent({ type: 'watch_request', userId } as never)
        .catch(() => undefined);
    },
    [],
  );

  /** Alterna una reacción del usuario en un mensaje. */
  const toggleReaction = useCallback(
    async (messageId: string, emoji: string, mine: boolean) => {
      const channel = channelRef.current;
      if (!channel) return;
      // Stream solo acepta tipos alfanuméricos (haha, like, love…), no emojis.
      const type = reactionType(emoji);
      try {
        const response = mine
          ? await channel.deleteReaction(messageId, type)
          : await channel.sendReaction(messageId, { type });
        if (response.message) applyReactionPatch(response.message);
      } catch {
        /* la reacción se recupera con el siguiente evento */
      }
    },
    [applyReactionPatch],
  );

  /** Sube imágenes y las envía como mensaje con adjuntos. */
  const sendImages = useCallback(
    async (
      files: { uri: string; name: string; type: string }[],
    ): Promise<boolean> => {
      const channel = channelRef.current;
      if (!channel || files.length === 0 || sending) return false;
      setSending(true);
      try {
        const attachments = [];
        for (const file of files) {
          const uploaded = await channel.sendImage(
            file.uri,
            file.name,
            file.type,
          );
          const url = (uploaded as { file?: string }).file;
          if (url) {
            attachments.push({
              asset_url: url,
              image_url: url,
              thumb_url: url,
              type: 'image',
            });
          }
        }
        if (attachments.length === 0) return false;
        const response = await channel.sendMessage({ attachments, text: '' });
        if (response.message) applyMessage(response.message);
        return true;
      } catch {
        return false;
      } finally {
        setSending(false);
      }
    },
    [sending, applyMessage],
  );

  /** Sube y envía una nota de voz (audio). */
  const sendVoice = useCallback(
    async (
      file: { uri: string; name: string; type: string },
      durationSec: number,
    ): Promise<boolean> => {
      const channel = channelRef.current;
      if (!channel || sending) return false;
      setSending(true);
      try {
        const uploaded = await channel.sendFile(
          file.uri,
          file.name,
          file.type,
        );
        const url = (uploaded as { file?: string }).file;
        if (!url) return false;
        const response = await channel.sendMessage({
          attachments: [
            {
              type: 'voice',
              asset_url: url,
              duration: Math.max(1, Math.round(durationSec)),
            },
          ],
          text: '',
        } as never);
        if (response.message) applyMessage(response.message);
        return true;
      } catch {
        return false;
      } finally {
        setSending(false);
      }
    },
    [sending, applyMessage],
  );

  const leave = useCallback(async () => {
    await channelRef.current?.stopWatching().catch(() => undefined);
  }, []);

  return {
    error,
    leave,
    members,
    messages,
    reactions,
    ready,
    requestSync,
    sendImages,
    sendMessage,
    sendReaction,
    sendSync,
    sendVoice,
    sending,
    toggleReaction,
  };
}
