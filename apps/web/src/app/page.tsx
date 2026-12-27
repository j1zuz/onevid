import { TransitionLink } from "glimm/next";
import { SplinePointer } from "lucide-react";
import { headers } from "next/headers";
import { buttonVariants } from "@workspace/ui/components/button";
import { cn } from "@workspace/ui/lib/utils";
import { ChristmasControls } from "@/components/christmas-mode";
import Footer from "@/components/footer";
import { LocalVideoPlayer } from "@/components/stream/local-video-player";
import { TvDeviceLogin } from "@/components/tv/tv-device-login";
import { auth } from "@/lib/auth";
import { HEADER_BOTTOM_CORNERS_CLASS } from "@/lib/header-frame-classes";
import { isTvUserAgent } from "@/lib/tv";

// / es la pantalla de entrada con el reproductor local y el botón "Streaming"
// que entra al catálogo. Es accesible tanto con sesión como sin ella (como en
// hackw): el botón es el mismo en ambos casos.
//
// Un TV sin sesión no puede escribir email/contraseña con el mando, así que va
// al login por código de dispositivo (como la app móvil).
export default async function RootPage({
  searchParams,
}: {
  searchParams: Promise<{ tv?: string }>;
}) {
  const requestHeaders = await headers();
  const session = await auth.api.getSession({ headers: requestHeaders });

  // `?tv=1` fuerza el modo TV para probarlo en el navegador de escritorio.
  const { tv } = await searchParams;
  const isTv = isTvUserAgent(requestHeaders.get("user-agent")) || tv === "1";
  if (isTv && !session) {
    return <TvDeviceLogin />;
  }

  return (
    <div className="onevid-landing-shell mx-auto flex min-h-dvh w-full max-w-6xl flex-1 flex-col border-border border-x border-solid bg-background px-4 md:px-6">
      <header
        className={cn(
          "-mx-4 sticky top-0 z-20 flex items-center justify-between bg-background/95 px-4 py-3 backdrop-blur supports-backdrop-filter:bg-background/80 md:-mx-6 md:px-6",
          HEADER_BOTTOM_CORNERS_CLASS
        )}
      >
        <div className="flex items-center gap-2">
          {/* biome-ignore lint/performance/noImgElement: logo SVG estático local */}
          <img
            alt="Onevid"
            className="size-8 object-cover"
            height={32}
            src="/logo.svg"
            width={32}
          />
          <span className="font-semibold text-sm">Onevid</span>
        </div>
        <div className="flex items-center gap-2">
          <ChristmasControls />
          <TransitionLink
            className={cn(buttonVariants(), "btn-primary")}
            data-dpad-focusable
            data-dpad-primary
            href="/home"
          >
            <SplinePointer data-icon="inline-start" />
            Streaming
          </TransitionLink>
        </div>
      </header>

      <main className="flex min-h-0 flex-1 flex-col pt-6 pb-8">
        <LocalVideoPlayer />
      </main>

      <Footer />
    </div>
  );
}
