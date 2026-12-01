import type { AddonFetch } from "./types";

/** Respuesta fija por URL: cuerpo JSON, código HTTP de error, o excepción. */
export type FakeRoute = Error | number | object;

export interface FakeFetch {
  calls: string[];
  fetch: AddonFetch;
}

/**
 * Doble de `fetch` en memoria. Una URL sin ruta declarada responde 404, igual
 * que un addon que no implementa ese recurso.
 */
export function fakeFetch(routes: Record<string, FakeRoute>): FakeFetch {
  const calls: string[] = [];
  return {
    calls,
    fetch: async (url) => {
      calls.push(url);
      const route = routes[url];
      if (route instanceof Error) {
        throw route;
      }
      if (route === undefined) {
        return new Response("Not found", { status: 404 });
      }
      if (typeof route === "number") {
        return new Response("error", { status: route });
      }
      return Response.json(route);
    },
  };
}

export const MAGNET =
  "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=demo";
