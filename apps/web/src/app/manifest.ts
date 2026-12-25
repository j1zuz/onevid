import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Onevid",
    short_name: "Onevid",
    description: "Reproductor de video",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#000000",
    theme_color: "#000000",
    categories: ["entertainment", "video"],
    icons: [
      {
        src: "/onevid-pwa-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/onevid-pwa-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
    ],
    shortcuts: [
      {
        name: "Descargas sin conexión",
        short_name: "Descargas",
        description: "Películas y episodios guardados en este dispositivo",
        url: "/offline",
        icons: [
          {
            src: "/onevid-pwa-192.png",
            sizes: "192x192",
            type: "image/png",
          },
        ],
      },
    ],
    screenshots: [
      {
        src: "/opengraph.webp",
        sizes: "1920x1080",
        type: "image/webp",
        label: "onevid — Reproductor de video",
      },
    ],
  };
}
