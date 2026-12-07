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
            uri: "https://upload.wikimedia.org/wikipedia/commons/transcoded/f/f1/Sintel_movie_4K.webm/Sintel_movie_4K.webm.1080p.vp9.webm",
          },
          file: { name: "Sintel_movie_4K.webm.1080p.vp9.webm", sizeBytes: 253_111_686 },
          video: { resolution: "1080", codec: "vp9" },
        },
      ];
    },
  }
);

export default { fetch: addon };
