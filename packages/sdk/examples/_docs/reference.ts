import type { CatalogItem, Stream, SubtitleTrack } from "@j1zuz/onevid-sdk";
import { createAddon, OnevidAddonError } from "@j1zuz/onevid-sdk/server";

declare const providers: {
  name: string;
  search(item: unknown, signal: AbortSignal): Promise<Stream[]>;
}[];
declare const library: {
  list(q: {
    after?: string;
    genre?: string;
    limit: number;
  }): Promise<{ items: CatalogItem[]; next?: string; total: number }>;
  warm(item: unknown, signal: AbortSignal): Promise<void>;
};
declare const subs: { find(item: unknown): Promise<SubtitleTrack[]> };
declare const accounts: { has(token: string): Promise<boolean> };
declare const tv: {
  channels(q: { after?: string; limit: number }): Promise<{
    items: { id: string; name: string; url: string }[];
    next?: string;
  }>;
  guide(
    ids: string[],
    start: string,
    end: string
  ): Promise<
    {
      channelId: string;
      programmes: { id: string; title: string; start: string; end: string }[];
    }[]
  >;
};
declare const ranking: { penalize(id: string): void; reward(id: string): void };

export const addon = createAddon(
  {
    id: "com.example.full",
    name: "Full",
    version: "1.0.0",
    description: "Addon de referencia",
    auth: {
      type: "bearer",
      required: true,
      configUrl: "https://addon.example.com/configure",
    },
    catalogs: [
      {
        type: "movie",
        id: "top",
        name: "Top",
        filters: [{ id: "genre", name: "Género", options: ["Acción", "Drama"] }],
      },
    ],
    cache: { manifestTtlSeconds: 3600 },
    maxItems: 5,
  },
  {
    authorize: async ({ token }) =>
      token !== undefined && (await accounts.has(token)),

    // streams: emit
    async streams(item, { emit, signal }) {
      const errors: { code: "PROVIDER_ERROR"; provider: string }[] = [];
      await Promise.all(
        providers.map(async (provider) => {
          try {
            emit(...(await provider.search(item, signal)));
          } catch {
            errors.push({ code: "PROVIDER_ERROR", provider: provider.name });
          }
        })
      );
      return { streams: [], errors };
    },

    async prefetch(item, { signal }) {
      await library.warm(item, signal);
    },

    async catalog({ cursor, filters, limit }) {
      const page = await library.list({
        after: cursor,
        genre: filters.genre,
        limit,
      });
      return { items: page.items, nextCursor: page.next, total: page.total };
    },

    async subtitles(item, { languages }) {
      const tracks = await subs.find(item);
      return languages?.length
        ? tracks.filter((track) => languages.includes(track.lang))
        : tracks;
    },

    async liveChannels({ cursor, limit }) {
      const page = await tv.channels({ after: cursor, limit });
      return {
        channels: page.items.map((channel) => ({
          id: channel.id,
          name: channel.name,
          playback: { kind: "hls" as const, uri: channel.url },
        })),
        nextCursor: page.next,
      };
    },

    liveEpg({ channelIds, window }) {
      return tv.guide(channelIds, window.start, window.end);
    },

    events(events) {
      for (const event of events) {
        if (event.type === "failed") {
          ranking.penalize(event.streamId);
        }
        if (event.type === "started") {
          ranking.reward(event.streamId);
        }
      }
    },

    onError(error) {
      console.error("addon", error);
    },
  }
);

export function limited(): never {
  throw new OnevidAddonError("RATE_LIMITED", "Too many requests", {
    retryAfterMs: 30_000,
  });
}

export function providerDown(): never {
  throw new OnevidAddonError("PROVIDER_ERROR", "The source did not answer", {
    provider: "example-source",
  });
}
