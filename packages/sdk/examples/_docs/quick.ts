import { createAddon, OnevidAddonError } from "@j1zuz/onevid-sdk/server";

const addon = createAddon(
  {
    id: "com.example.hello",
    name: "Hello",
    version: "1.0.0",
    description: "Mi primer addon de Onevid",
  },
  {
    streams(item) {
      if (item.ids.imdb !== "tt1727587" && item.ids.tmdb !== "45745") {
        throw new OnevidAddonError("NOT_FOUND", "This addon has no such title");
      }
      return [
        {
          id: "sintel-1080p",
          title: "Sintel · 1080p",
          playback: {
            kind: "http",
            uri: "https://download.blender.org/durian/movies/Sintel.2010.1080p.mkv",
          },
          file: { name: "Sintel.2010.1080p.mkv", sizeBytes: 1_180_090_590 },
          video: { resolution: "1080", codec: "h264" },
        },
      ];
    },
  }
);

export default { fetch: addon };
