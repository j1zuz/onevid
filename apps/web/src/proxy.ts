import { getSessionCookie } from "better-auth/cookies";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isTvUserAgent } from "@/lib/tv";

// Rutas que solo tienen sentido con cuenta. Acá solo se comprueba que exista
// la cookie de sesión (chequeo optimista, como recomienda Next): la validez
// real la sigue verificando cada página, que redirige a /login si ya no vale.
const ACCOUNT_ONLY = /^\/home\/(?:account(?:\/|$)|player(?:\/|$))/;
// Solo la sala en sí: /watch/[id]/chat tiene su propio login en línea para no
// perder la sala.
const WATCH_ROOM = /^\/watch\/[^/]+\/?$/;

function loginRedirect(request: NextRequest) {
  const target = request.nextUrl.pathname + request.nextUrl.search;
  const url = new URL("/login", request.url);
  url.searchParams.set("next", target);
  return NextResponse.redirect(url);
}

/**
 * Redirects de entrada, antes de renderizar (si no, el streaming del layout ya
 * envió el shell y Next cae en un meta-refresh de 1 s):
 *
 * - `/` se puede abrir siempre en escritorio (con o sin sesión), como la
 *   portada de hackw.
 * - En una TV con sesión, `/` va directo a /home (el catálogo), que es lo que
 *   espera el mando; sin sesión la página muestra el código de dispositivo.
 * - Configuración, reproductor y watch party piden login sin sesión.
 */
export function proxy(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;

  if (pathname === "/") {
    const isTv =
      searchParams.get("tv") === "1" ||
      isTvUserAgent(request.headers.get("user-agent"));
    if (isTv && getSessionCookie(request)) {
      return NextResponse.redirect(new URL("/home", request.url));
    }
    return;
  }

  if ((ACCOUNT_ONLY.test(pathname) || WATCH_ROOM.test(pathname)) && !getSessionCookie(request)) {
    return loginRedirect(request);
  }
}

export const config = {
  matcher: [
    "/",
    "/home/account/:path*",
    "/home/player/:path*",
    "/watch/:roomId",
  ],
};
