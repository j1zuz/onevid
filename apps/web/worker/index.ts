import handler from "vinext/server/fetch-handler";

import { connect as cloudflareConnect } from "cloudflare:sockets";
import { setEmailBinding } from "../src/lib/cloudflare-email";
import { runWithDatabase } from "../src/lib/db";

// `fetch()` de Workers ignora puertos no estándar (p. ej. :2087). Exponemos
// `connect()` para que Live TV pueda hablar HTTPS sobre el puerto real.
(
  globalThis as typeof globalThis & { __onevidCloudflareConnect?: unknown }
).__onevidCloudflareConnect = cloudflareConnect;

interface WorkerEnv {
  EMAIL?: unknown;
  HYPERDRIVE?: { connectionString: string };
  [key: string]: unknown;
}

type HandlerFetch = typeof handler.fetch;

/**
 * Custom Worker entrypoint: scopes a Postgres client to each request so `db`
 * can be used from Server Components, Route Handlers and Server Actions without
 * sharing sockets between invocations.
 *
 * In production the connection string comes from the Hyperdrive binding; during
 * local development it falls back to `DATABASE_URL` from `.env`.
 */
export default {
  __ensureInstrumentation: handler.__ensureInstrumentation,
  fetch(
    request: Request,
    env: WorkerEnv,
    ctx: Parameters<HandlerFetch>[2]
  ): ReturnType<HandlerFetch> {
    const connectionString =
      env.HYPERDRIVE?.connectionString ?? process.env.DATABASE_URL;

    if (!connectionString) {
      throw new Error(
        "Missing HYPERDRIVE binding or DATABASE_URL environment variable"
      );
    }

    setEmailBinding(env.EMAIL);
    // La ruta de imágenes no toca la base de datos: abrir una conexión
    // Postgres por cada imagen añadía latencia y consumo innecesarios.
    if (new URL(request.url).pathname.startsWith("/api/tmdb-image/")) {
      return handler.fetch(request, env as Parameters<HandlerFetch>[1], ctx);
    }
    return runWithDatabase(connectionString, () =>
      handler.fetch(request, env as Parameters<HandlerFetch>[1], ctx)
    );
  },
};
