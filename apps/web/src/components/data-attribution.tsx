import { cn } from "@workspace/ui/lib/utils";

const TMDB_URL = "https://www.themoviedb.org";
const JUSTWATCH_URL = "https://www.justwatch.com";

/**
 * Atribución exigida por los Términos de la API de TMDB (§3): el logo aprobado
 * y el aviso de no respaldo, siempre menos visible que la marca de Onevid. El
 * aviso va en el inglés exacto que pide TMDB; no se traduce.
 */
export function TmdbAttribution({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-start gap-2", className)}>
      <a
        className="mt-0.5 shrink-0"
        href={TMDB_URL}
        rel="noreferrer"
        target="_blank"
      >
        {/* biome-ignore lint/performance/noImgElement: logo oficial estático */}
        <img alt="TMDB" className="h-4 w-auto" src="/tmdb-logo.svg" />
      </a>
      <p className="text-[11px] text-muted-foreground leading-tight">
        This application uses TMDB and the TMDB APIs but is not endorsed,
        certified, or otherwise approved by TMDB.
      </p>
    </div>
  );
}

/**
 * Créditos completos para las secciones "Acerca de" / "Créditos". Los
 * proveedores de streaming los suministra JustWatch a través de TMDB, así que
 * también se acredita a JustWatch.
 */
export function DataCredits({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "space-y-2 text-muted-foreground text-xs leading-5",
        className
      )}
    >
      <TmdbAttribution />
      <p>
        Watch Provider data provided by{" "}
        <a
          className="underline"
          href={JUSTWATCH_URL}
          rel="noreferrer"
          target="_blank"
        >
          JustWatch
        </a>
        .
      </p>
      <p>
        Marcas de tiempo de intro y créditos:{" "}
        <a className="underline" href="https://introdb.app" rel="noreferrer" target="_blank">
          IntroDB
        </a>
        . Vídeo de demostración: Blender Foundation, licencia CC BY 4.0.
      </p>
      <p>
        Lectura, conversión y descarga de vídeo en el navegador:{" "}
        <a
          className="underline"
          href="https://mediabunny.dev"
          rel="noreferrer"
          target="_blank"
        >
          Mediabunny
        </a>
        , licencia MPL-2.0.
      </p>
    </div>
  );
}
