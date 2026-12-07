/**
 * Live TV de un addon Onevid. Un addon que declara `live.channels` es una
 * fuente de Live TV más del usuario: este módulo convierte sus canales y su
 * guía a la forma que ya usan la web y la app (`lib/live-tv.ts`).
 *
 * Límites del host: ver "Límites del host" en `docs/onevid-protocol.md`.
 */

import type { LiveChannel } from "@j1zuz/onevid-sdk";
import {
  LIVE_TV_MAX_CHANNELS,
  type LiveTvChannel,
  type LiveTvGuideWindow,
  type LiveTvProgramme,
  type LiveTvSourceSummary,
  normalizeLiveTvUrl,
} from "@/lib/live-tv";
import { cleanGuideText, selectProgrammes } from "@/lib/xmltv";
import { postClient } from "./onevid";
import type { AddonFetch, OnevidCapabilities, OnevidEndpoint } from "./types";

const SOURCE_PREFIX = "addon:";
// El id de un canal guardado es `<fuente>::<canal>`, con 200 caracteres como
// máximo por parte (ver `live-tv-saved.ts`).
const MAX_ID_LENGTH = 200;
const SAVED_ID_SEPARATOR = "::";
const MAX_NAME_LENGTH = 200;
const PAGE_SIZE = 1000;
// Un addon con páginas pequeñas no debe convertir una lista en decenas de
// llamadas.
const MAX_PAGES = 10;

/** Id de la fuente de Live TV que representa a un addon del usuario. */
export function liveAddonSourceId(addonId: string): string {
  return `${SOURCE_PREFIX}${addonId}`;
}

/** Id del addon de una fuente de Live TV. `null` si la fuente no es un addon. */
export function parseLiveAddonSourceId(sourceId: string): string | null {
  return sourceId.startsWith(SOURCE_PREFIX) &&
    sourceId.length > SOURCE_PREFIX.length
    ? sourceId.slice(SOURCE_PREFIX.length)
    : null;
}

/**
 * Fuente de Live TV de un addon. `null` si el addon no da canales. El número
 * de canales no está en el manifest: se conoce después de pedirlos.
 */
export function summarizeLiveAddon(
  addon: {
    capabilities: OnevidCapabilities | null;
    id: string;
    manifestName: string;
  },
  channelCount = 0
): LiveTvSourceSummary | null {
  const live = addon.capabilities?.live;
  if (!live?.channels) {
    return null;
  }
  return {
    id: liveAddonSourceId(addon.id),
    name: addon.manifestName,
    channelCount,
    type: "addon",
    hasEpg: live.epg === true,
  };
}

/**
 * Convierte un canal Onevid a `LiveTvChannel`. Devuelve `null` si el host no
 * puede reproducirlo o guardarlo.
 */
export function toLiveTvChannel(channel: LiveChannel): LiveTvChannel | null {
  const { id, playback } = channel;
  if (
    id !== id.trim() ||
    id.length > MAX_ID_LENGTH ||
    id.includes(SAVED_ID_SEPARATOR)
  ) {
    return null;
  }
  // El reproductor de Live TV no envía cabeceras ni lee DASH.
  if (
    playback.kind === "dash" ||
    Object.keys(playback.headers ?? {}).length > 0
  ) {
    return null;
  }
  let url: string;
  try {
    url = normalizeLiveTvUrl(playback.uri);
  } catch {
    return null;
  }
  let logo: string | undefined;
  if (channel.logo) {
    try {
      logo = normalizeLiveTvUrl(channel.logo);
    } catch {
      /* un logo inválido no descarta el canal */
    }
  }
  return {
    id,
    name: channel.name.slice(0, MAX_NAME_LENGTH),
    url,
    ...(logo && { logo }),
    group: channel.group?.slice(0, MAX_NAME_LENGTH) || "Sin grupo",
    ...(channel.tvgId && { tvgId: channel.tvgId }),
  };
}

export interface OnevidLiveChannelsResult {
  channels: LiveTvChannel[];
  /** Canales que no cumplen el protocolo. */
  droppedInvalid: number;
  /** Canales válidos que el host no puede reproducir o guardar. */
  droppedUnsupported: number;
}

/**
 * Pide todos los canales de un addon, página por página, hasta el máximo del
 * host. Lanza solo si la primera página falla. Pasado `budgetMs` no pide más
 * páginas y devuelve las que llegaron.
 */
export async function fetchOnevidLiveChannels(
  fetchImpl: AddonFetch,
  addon: OnevidEndpoint,
  budgetMs = Number.POSITIVE_INFINITY
): Promise<OnevidLiveChannelsResult> {
  const client = postClient(fetchImpl, addon);
  const startedAt = Date.now();
  const channels: LiveTvChannel[] = [];
  const seen = new Set<string>();
  let droppedInvalid = 0;
  let droppedUnsupported = 0;
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    let result: Awaited<ReturnType<typeof client.liveChannels>>;
    try {
      result = await client.liveChannels({ cursor, limit: PAGE_SIZE });
    } catch (error) {
      if (page === 0) {
        throw error;
      }
      break;
    }
    droppedInvalid += result.dropped;
    let fresh = 0;
    for (const raw of result.channels) {
      if (seen.has(raw.id)) {
        continue;
      }
      seen.add(raw.id);
      fresh += 1;
      const channel = toLiveTvChannel(raw);
      if (!channel) {
        droppedUnsupported += 1;
      } else if (channels.length < LIVE_TV_MAX_CHANNELS) {
        channels.push(channel);
      }
    }
    cursor = result.nextCursor;
    // Una página sin canales nuevos termina la lista: evita un bucle con un
    // addon que repite el cursor.
    if (
      !cursor ||
      fresh === 0 ||
      channels.length >= LIVE_TV_MAX_CHANNELS ||
      Date.now() - startedAt >= budgetMs
    ) {
      break;
    }
  }
  return { channels, droppedInvalid, droppedUnsupported };
}

/**
 * Pide la guía de unos canales para una ventana. Devuelve los programas por id
 * de canal; un canal sin programas no está en el mapa. Lanza si el addon falla.
 */
export async function fetchOnevidLiveGuide(
  fetchImpl: AddonFetch,
  addon: OnevidEndpoint,
  channelIds: string[],
  window: LiveTvGuideWindow,
  now = Date.now()
): Promise<Map<string, LiveTvProgramme[]>> {
  const { channels } = await postClient(fetchImpl, addon).liveEpg({
    channelIds,
    window: {
      start: new Date(window.start).toISOString(),
      end: new Date(window.end).toISOString(),
    },
  });
  const requested = new Set(channelIds);
  const guide = new Map<string, LiveTvProgramme[]>();
  for (const row of channels) {
    if (!requested.has(row.channelId) || guide.has(row.channelId)) {
      continue;
    }
    const programmes: LiveTvProgramme[] = [];
    for (const programme of row.programmes) {
      const title = cleanGuideText(programme.title, 512);
      if (!title) {
        continue;
      }
      const description = cleanGuideText(programme.description ?? "");
      programmes.push({
        id: programme.id,
        title,
        ...(description && { description }),
        start: new Date(programme.start).toISOString(),
        end: new Date(programme.end).toISOString(),
      });
    }
    // Mismo filtro que la guía XMLTV: solo la ventana, en orden y con tope.
    guide.set(row.channelId, selectProgrammes(programmes, now, window));
  }
  return guide;
}
