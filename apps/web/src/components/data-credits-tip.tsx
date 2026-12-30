"use client";

import { CircleHelpIcon } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@workspace/ui/components/tooltip";
import { cn } from "@workspace/ui/lib/utils";

const TMDB_URL = "https://www.themoviedb.org";
const JUSTWATCH_URL = "https://www.justwatch.com";

/**
 * Atribución compacta para los ajustes: el logo de TMDB queda visible y el
 * aviso obligatorio se abre con el «?», igual que el tooltip de créditos del
 * reproductor. Dentro del globo, los colores siguen los del tooltip compartido
 * (fondo `foreground`, texto `background`), no los del panel.
 */
export function DataCreditsTip({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "flex items-center gap-2 text-muted-foreground text-xs",
        className
      )}
    >
      <a href={TMDB_URL} rel="noreferrer" target="_blank">
        {/* biome-ignore lint/performance/noImgElement: logo oficial estático */}
        <img alt="TMDB" className="h-3 w-auto" src="/tmdb-logo.svg" />
      </a>
      <span>Datos de TMDB</span>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger
            aria-label="Créditos y atribución"
            className="flex size-5 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
            type="button"
          >
            <CircleHelpIcon aria-hidden="true" className="size-3.5" />
          </TooltipTrigger>
          <TooltipContent className="max-w-xs text-left" side="top">
            <span className="block space-y-1">
              <span className="block">
                Esta aplicación usa TMDB y las API de TMDB, pero no está avalada,
                certificada ni aprobada por TMDB.
              </span>
              <span className="block opacity-80">
                This application uses TMDB and the TMDB APIs but is not
                endorsed, certified, or otherwise approved by TMDB.
              </span>
              <span className="block opacity-80">
                Datos de disponibilidad de streaming proporcionados por{" "}
                <a
                  className="underline underline-offset-2"
                  href={JUSTWATCH_URL}
                  rel="noreferrer"
                  target="_blank"
                >
                  JustWatch
                </a>
                . Marcas de tiempo de intro y créditos: IntroDB.
              </span>
            </span>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </div>
  );
}
