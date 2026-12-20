"use client";

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@workspace/ui/components/tooltip";

export type FormatSupport = "yes" | "partial" | "no";

const SUPPORT_CONFIG = {
  yes: {
    className:
      "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    label: "Sí: se reproduce directamente (nativo o libVLC).",
  },
  partial: {
    className:
      "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    label:
      "Parcial: se reproduce con conversión local en el navegador (MediaBunny/hls.js) o solo en escritorio, con limitaciones según el dispositivo.",
  },
  no: {
    className: "border-border/70 bg-muted/40 text-muted-foreground",
    label: "No: ese cliente no acepta el formato.",
  },
} satisfies Record<FormatSupport, { className: string; label: string }>;

export function FormatSupportBadge({ level }: { level: FormatSupport }) {
  const { className, label } = SUPPORT_CONFIG[level];
  const badgeClassName = `inline-flex size-6 items-center justify-center rounded-md border text-[13px] font-semibold ${className}`;

  if (level === "partial") {
    return (
      <TooltipProvider delay={100}>
        <Tooltip>
          <TooltipTrigger
            render={
              <span
                aria-label={label}
                className={badgeClassName}
                role="img"
                tabIndex={0}
              />
            }
          >
            <span
              aria-hidden="true"
              className="block size-1.5 rounded-full bg-current"
            />
          </TooltipTrigger>
          <TooltipContent className="max-w-60 text-center" side="top">
            {label}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }

  return (
    <span
      aria-label={label}
      className={badgeClassName}
      role="img"
      title={label}
    >
      <span aria-hidden="true">{level === "yes" ? "✓" : "—"}</span>
    </span>
  );
}
