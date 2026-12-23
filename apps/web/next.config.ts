import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Marca del upgrade de seguridad aplicado con `next upgrade --agent=security`
  // (16.4.4 → 16.4.6 por un advisory publicado). Ver el commit de esa versión.
  experimental: {
    agentUpgrade: "security",
    // Cachea los segmentos de página en el cliente para que volver a un tab,
    // detalle o al home ya visitado no muestre de nuevo su skeleton ni vuelva
    // a pedir el RSC al servidor. Sigue siendo caché en memoria del router
    // (se limpia al recargar o con router.refresh), no caché persistente.
    staleTimes: {
      dynamic: 300,
      static: 300,
    },
  },
  reactCompiler: true,
  transpilePackages: ["@workspace/ui", "@j1zuz/onevid-sdk"],
  async rewrites() {
    return [
      {
        source: "/ingest/static/:path*",
        destination: "https://us-assets.i.posthog.com/static/:path*",
      },
      {
        source: "/ingest/:path*",
        destination: "https://us.i.posthog.com/:path*",
      },
    ];
  },
  skipTrailingSlashRedirect: true,
  allowedDevOrigins: ["*.hackw.tech"],
};

export default nextConfig;
