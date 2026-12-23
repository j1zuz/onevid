"use client";

import { lazy, Suspense } from "react";
import type { StickerName, StickerProps } from "stick-it-up";

// `stick-it-up` trae todos los stickers inline (≈850 KB de SVG/JS) en un solo
// módulo. Solo se usa para avatares `sticker:<id>`, así que se carga bajo
// demanda en vez de entrar en el bundle inicial de /home.
const Sticker = lazy(() =>
  import("stick-it-up").then((mod) => ({ default: mod.Sticker }))
);

export function LazySticker({
  name,
  size,
  fallbackClassName,
  ...props
}: StickerProps & { fallbackClassName?: string; name: StickerName }) {
  return (
    <Suspense
      fallback={
        <span
          aria-hidden="true"
          className={fallbackClassName}
          style={
            size == null
              ? undefined
              : { height: size, width: size, display: "inline-block" }
          }
        />
      }
    >
      <Sticker name={name} size={size} {...props} />
    </Suspense>
  );
}
