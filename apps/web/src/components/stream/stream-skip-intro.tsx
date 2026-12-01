"use client";

import { SkipForwardIcon } from "lucide-react";
import { useTranslation } from "@/lib/onevid-i18n-context";
import type { SkipInterval, SkipIntervalType } from "@/lib/skip-intervals";

function labelFor(type: SkipIntervalType): string {
  if (type === "recap") {
    return "Saltar resumen";
  }
  if (
    type === "outro" ||
    type === "ed" ||
    type === "mixed-ed" ||
    type === "credits" ||
    type === "movie-credits"
  ) {
    return "Saltar créditos";
  }
  return "Saltar intro";
}

/**
 * Botón flotante para saltar un segmento (intro/recap/créditos).
 *
 * Vive abajo a la derecha, apilado encima del botón de siguiente episodio
 * (que va más abajo), para que ambos queden en el mismo lado y no se tapen.
 * Es enfocable con D-pad (TV) y desaparece solo cuando el segmento termina o
 * el usuario salta.
 */
export function StreamSkipIntro({
  interval,
  onSkip,
}: {
  interval: SkipInterval | null;
  onSkip: () => void;
}) {
  const { t: rawT } = useTranslation();
  const t = (key: string) => rawT(key as never) as unknown as string;

  if (!interval) {
    return null;
  }

  return (
    <div className="absolute right-4 bottom-32 z-40">
      <button
        className="flex items-center gap-2 rounded-lg bg-white/90 px-4 py-2.5 font-medium text-black text-sm shadow-lg transition-colors hover:bg-white"
        data-dpad-focusable
        onClick={onSkip}
        type="button"
      >
        <SkipForwardIcon className="size-4 fill-current" />
        <span>{t(labelFor(interval.type))}</span>
      </button>
    </div>
  );
}
