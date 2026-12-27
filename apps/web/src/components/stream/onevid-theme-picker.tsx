"use client";

import {
  BirdIcon,
  MoonStarIcon,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@workspace/ui/lib/utils";
import { useOneVidTheme } from "@/components/onevid-theme";
import { useTranslation } from "@/lib/onevid-i18n-context";
import type { OneVidTheme } from "@/lib/onevid-theme";

const THEME_OPTIONS: Array<{
  value: OneVidTheme;
  labelKey: string;
  descriptionKey: string;
  icon: LucideIcon;
}> = [
  {
    value: "default",
    labelKey: "Oscuro",
    descriptionKey: "Fondo liso",
    icon: MoonStarIcon,
  },
  {
    value: "blur",
    labelKey: "Blur",
    descriptionKey: "Fondo desenfocado",
    icon: BirdIcon,
  },
];

/** Miniatura del diseño (mismo wireframe para los dos temas). */
function ThemePreview({ theme }: { theme: OneVidTheme }) {
  const blur = theme === "blur";
  return (
    <div
      className={cn(
        "relative h-20 w-full overflow-hidden rounded-md border border-border/50",
        blur ? "bg-[#0b0b0b]" : "bg-background"
      )}
    >
      {blur ? (
        <>
          <div
            aria-hidden="true"
            className="absolute -inset-2 blur-[10px] saturate-150"
            style={{
              background:
                "radial-gradient(60% 70% at 20% 15%, #2563eb 0%, transparent 65%), radial-gradient(55% 65% at 85% 20%, #0f766e 0%, transparent 65%), radial-gradient(45% 55% at 55% 40%, #7c3aed 0%, transparent 72%), #0a0a0a",
            }}
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-linear-to-b from-background/15 via-background/35 to-background/80"
          />
        </>
      ) : null}
      <div className="relative flex h-full gap-2 p-2">
        <div
          className={cn(
            "flex w-14 shrink-0 flex-col gap-1 rounded-[3px] border p-1.5",
            blur
              ? "border-white/10 bg-background/50"
              : "border-border/60 bg-muted/40"
          )}
        >
          <span className="size-2 rounded-full bg-foreground/70" />
          <span className="h-1 w-full rounded-full bg-muted-foreground/50" />
          <span className="h-1 w-3/4 rounded-full bg-muted-foreground/35" />
        </div>
        <div
          className={cn(
            "flex min-w-0 flex-1 flex-col gap-1.5 rounded-[3px] border p-1.5",
            blur
              ? "border-white/10 bg-background/45"
              : "border-border/60 bg-muted/25"
          )}
        >
          <span className="h-1.5 w-2/5 rounded-full bg-foreground/55" />
          <span className="h-1 w-3/4 rounded-full bg-muted-foreground/40" />
          <div className="mt-auto flex gap-1">
            {[0, 1, 2, 3].map((i) => (
              <span
                className={cn(
                  "h-3 flex-1 rounded-[2px] border",
                  blur
                    ? "border-white/10 bg-background/40"
                    : "border-border/60 bg-muted/60"
                )}
                key={i}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Selector de tema en Configuración: dos cards con miniatura, icono, nombre y
 * descripción (mismo patrón que el selector de tema del dashboard).
 * El tema se guarda en localStorage (por navegador) y se aplica al instante.
 */
export function OneVidThemePicker() {
  const { theme, setTheme } = useOneVidTheme();
  const { t: rawT } = useTranslation();
  const t = (key: string) => rawT(key as never);

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 className="font-semibold text-base">{t("Apariencia")}</h2>
        <p className="text-muted-foreground text-xs">
          {t("Elige cómo se ve Onevid en este dispositivo.")}
        </p>
      </div>
      <div
        aria-label={t("Apariencia")}
        className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        role="group"
      >
        {THEME_OPTIONS.map((option) => {
          const selected = theme === option.value;
          const Icon = option.icon;
          return (
            <button
              aria-pressed={selected}
              className={cn(
                "group flex flex-col gap-2.5 rounded-xl border p-2.5 text-left transition-colors",
                selected
                  ? "border-primary bg-card ring-1 ring-primary/60"
                  : "border-border bg-card/60 hover:border-border hover:bg-card"
              )}
              data-dpad-focusable
              key={option.value}
              onClick={() => setTheme(option.value)}
              type="button"
            >
              <ThemePreview theme={option.value} />
              <span className="flex items-center gap-2.5 px-0.5 pb-0.5">
                <Icon
                  aria-hidden="true"
                  className={cn(
                    "size-5 shrink-0",
                    selected ? "text-primary" : "text-muted-foreground"
                  )}
                />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-medium text-sm">
                    {t(option.labelKey)}
                  </span>
                  <span className="truncate text-muted-foreground text-xs">
                    {t(option.descriptionKey)}
                  </span>
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
