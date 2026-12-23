"use client";

import dynamic from "next/dynamic";
import type { ComponentProps } from "react";

type LibraryProps = ComponentProps<
  (typeof import("./library-surface"))["LibrarySurface"]
>;
type LiveTvProps = ComponentProps<
  (typeof import("./live-tv-surface"))["LiveTvSurface"]
>;

// Las superficies de Biblioteca y Live TV viven en pestañas que la mayoría de
// visitas a /home no abre. Cargarlas con import estático metía su árbol
// (selects, diálogos, guía de canales…) en el bundle inicial de Inicio.
function SurfaceFallback() {
  return <div aria-hidden="true" className="h-full w-full" />;
}

const LibrarySurfaceDynamic = dynamic(
  () =>
    import("./library-surface").then((mod) => mod.LibrarySurface),
  { ssr: false, loading: SurfaceFallback }
);

const LiveTvSurfaceDynamic = dynamic(
  () => import("./live-tv-surface").then((mod) => mod.LiveTvSurface),
  { ssr: false, loading: SurfaceFallback }
);

export function LibrarySurfaceLazy(props: LibraryProps) {
  return <LibrarySurfaceDynamic {...props} />;
}

export function LiveTvSurfaceLazy(props: LiveTvProps) {
  return <LiveTvSurfaceDynamic {...props} />;
}
