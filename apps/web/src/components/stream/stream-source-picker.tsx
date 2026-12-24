"use client";

import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@workspace/ui/components/drawer";
import { Badge } from "@workspace/ui/components/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { cn } from "@workspace/ui/lib/utils";
import { SwitchesIcon } from "@videojs/react/icons";
import { CheckIcon, LayersIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  playerControlIconStyle,
  playerControlStyle,
} from "@/components/stream/player-control-size";
import { PlayerMenuRow } from "@/components/stream/player-menu-row";
import { PlayerTooltip } from "@/components/stream/player-tooltip";
import { useTranslation } from "@/lib/onevid-i18n-context";
import { QUALITY_LABELS } from "@/lib/stream-quality";
import type { StreamType, StreamWithAddon } from "@/types/stream";

interface StreamSourcePickerProps {
  /** Medio en reproducción: se marca con un check y se omite al cambiar. */
  activeSource: StreamWithAddon | null;
  /**
   * Identidad del contenido para `/api/stream/sources`: en series debe ser el
   * ID compuesto del episodio (`tt…:temporada:episodio`), no el TMDB base.
   */
  contentId: string;
  contentType: StreamType;
  /**
   * Lista completa ya obtenida (p. ej. tras un error de reproducción). Si
   * está presente se usa al abrir el panel en vez de volver a pedirla.
   */
  initialSources?: StreamWithAddon[] | null;
  onSelect: (source: StreamWithAddon) => void;
  /** "menu" = fila dentro del menú de ajustes del player. */
  variant?: "icon" | "menu";
}

function getStreamLines(source: StreamWithAddon): string[] {
  const behaviors = Array.isArray(source.behaviors) ? source.behaviors : [];
  return [
    source.title,
    source.description,
    source.name,
    ...behaviors,
  ].filter((line): line is string => Boolean(line?.trim()));
}

/**
 * La fuente pide cabeceras (`Referer`, `User-Agent`) que el navegador no deja
 * enviar. La app móvil sí las envía.
 */
function needsPlaybackHeaders(source: StreamWithAddon): boolean {
  return (
    source.notWebReady === true || Object.keys(source.headers ?? {}).length > 0
  );
}

function SourceItem({
  isActive,
  onSelect,
  source,
}: {
  isActive: boolean;
  onSelect: (source: StreamWithAddon) => void;
  source: StreamWithAddon;
}) {
  const { t } = useTranslation();
  const lines = getStreamLines(source);
  const appOnly = needsPlaybackHeaders(source);
  const select = () => {
    if (!appOnly) {
      onSelect(source);
    }
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: clickable list item needs div for layout
    <div
      aria-disabled={appOnly || undefined}
      className={cn(
        "relative rounded-lg border p-2.5 text-left outline-none transition-[border-color,box-shadow,filter]",
        appOnly ? "cursor-not-allowed opacity-50" : "cursor-pointer",
        isActive
          ? "border-primary/60 bg-accent"
          : "border-border/50 bg-background",
        !(isActive || appOnly) && "hover:border-primary/40"
      )}
      data-dpad-focusable
      onClick={select}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          select();
        }
      }}
      role="button"
      tabIndex={0}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 max-w-full flex-1 space-y-1 overflow-hidden">
          {/* La calidad la resuelve el servidor y es la que manda en el orden
              de esta lista; se muestra aparte para que se pueda leer de un
              vistazo sin buscarla dentro del texto del addon. */}
          {(source.quality || source.cached || appOnly) && (
            <div className="flex flex-wrap items-center gap-1">
              {source.quality && (
                <Badge variant="secondary">
                  {QUALITY_LABELS[source.quality]}
                </Badge>
              )}
              {/* El addon confirmó que la fuente arranca sin esperar una
                  descarga del debrid. */}
              {source.cached && <Badge variant="outline">{t("En caché")}</Badge>}
              {appOnly && <Badge variant="outline">{t("Solo en la app")}</Badge>}
            </div>
          )}
          {lines.map((line, index) => (
            <p
              className={cn(
                "min-w-0 max-w-full overflow-hidden wrap-break-word whitespace-pre-line text-xs leading-relaxed",
                index === 0
                  ? "line-clamp-2 font-medium text-foreground"
                  : "text-muted-foreground"
              )}
              key={index}
            >
              {line}
            </p>
          ))}
        </div>
        {isActive && (
          <CheckIcon className="mt-0.5 size-4 shrink-0 text-foreground" />
        )}
      </div>
    </div>
  );
}

/**
 * Panel para cambiar el medio (fuente de video) sin salir del player. Lista
 * los mismos medios que el detalle, pidiéndolos al mismo endpoint, dentro del
 * Drawer lateral del proyecto. Se monta ya dentro del player, así que la
 * carga arranca apenas se renderiza y no al abrir el panel: para cuando el
 * usuario lo abre, la lista casi siempre ya está (o está a punto).
 */
export function StreamSourcePicker({
  variant = "icon",
  activeSource,
  contentId,
  contentType,
  initialSources = null,
  onSelect,
}: StreamSourcePickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [sources, setSources] = useState<StreamWithAddon[]>([]);
  const [selectedServer, setSelectedServer] = useState("all");
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const servers = useMemo(() => {
    const map = new Map<string, { count: number; name: string }>();
    for (const source of sources) {
      const current = map.get(source.addonId);
      if (current) {
        current.count += 1;
      } else {
        map.set(source.addonId, {
          count: 1,
          name: source.addonName?.trim() || source.addonId,
        });
      }
    }
    return [...map.entries()]
      .map(([id, value]) => ({ id, ...value }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [sources]);

  const activeServer =
    selectedServer === "all" ||
    servers.some((server) => server.id === selectedServer)
      ? selectedServer
      : "all";
  const activeServerName = servers.find(
    (server) => server.id === activeServer
  )?.name;
  const visibleSources = useMemo(
    () =>
      activeServer === "all"
        ? sources
        : sources.filter((source) => source.addonId === activeServer),
    [activeServer, sources]
  );

  const load = useCallback(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setFailed(false);
    fetch("/api/stream/sources", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Con las cabeceras, el servidor también entrega las fuentes que solo
      // la app puede abrir. La lista las muestra desactivadas.
      body: JSON.stringify({
        id: contentId,
        playbackHeaders: ["referer", "user-agent"],
        type: contentType,
      }),
      signal: controller.signal,
    })
      .then((res) =>
        res.ok
          ? (res.json() as Promise<{ sources?: StreamWithAddon[] }>)
          : Promise.reject(new Error(String(res.status)))
      )
      .then((data: { sources?: StreamWithAddon[] }) => {
        setSources(data.sources ?? []);
        setLoaded(true);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setLoaded(true);
        setFailed(true);
        setLoading(false);
      });
  }, [contentId, contentType]);

  // No pedir la lista completa hasta que el usuario abre el panel: el
  // reproductor solo necesita la primera fuente para arrancar. Si ya tenemos
  // una lista en memoria (p. ej. tras un error de reproducción), se reutiliza.
  useEffect(() => {
    if (!open || loaded) {
      return;
    }
    if (initialSources) {
      setSources(initialSources);
      setLoaded(true);
      setLoading(false);
      setFailed(false);
      return;
    }
    load();
  }, [initialSources, load, loaded, open]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    []
  );

  const handleSelect = (source: StreamWithAddon) => {
    setOpen(false);
    if (source.url !== activeSource?.url) {
      onSelect(source);
    }
  };

  return (
    <>
      {variant === "menu" ? (
        <PlayerMenuRow
          icon={<SwitchesIcon className="size-4" />}
          label="Fuentes"
          onClick={() => setOpen((value) => !value)}
        />
      ) : (
        <PlayerTooltip
          label="Cambiar medio"
          trigger={
            <button
              aria-label="Cambiar medio"
              className="flex shrink-0 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur-sm transition-colors hover:bg-white/20"
              style={playerControlStyle}
              onClick={() => setOpen(true)}
              type="button"
            />
          }
        >
          <LayersIcon style={playerControlIconStyle} />
        </PlayerTooltip>
      )}

      <Drawer onOpenChange={setOpen} open={open} swipeDirection="right">
        <DrawerContent>
          <DrawerHeader>
            <div className="flex items-center justify-between gap-3">
              <DrawerTitle>Medios</DrawerTitle>
              {!loading && !failed && servers.length > 1 && (
                <Select
                  onValueChange={(value) => {
                    setSelectedServer(value || "all");
                  }}
                  value={activeServer}
                >
                  <SelectTrigger
                    aria-label="Filtrar por fuente"
                    className="h-8 w-auto min-w-0 max-w-44 rounded-lg bg-background px-2.5 text-xs"
                  >
                    <SelectValue>
                      {activeServer === "all"
                        ? "Todas las fuentes"
                        : activeServerName}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent
                    align="end"
                    className="max-h-64 w-auto min-w-44 rounded-lg"
                    side="bottom"
                  >
                    <SelectItem
                      className="rounded-md py-1.5 text-xs"
                      value="all"
                    >
                      Todas las fuentes
                    </SelectItem>
                    {servers.map((server) => (
                      <SelectItem
                        className="rounded-md py-1.5 text-xs"
                        key={server.id}
                        value={server.id}
                      >
                        {server.name} ({server.count})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          </DrawerHeader>
          <div className="no-scrollbar min-h-0 flex-1 space-y-1.5 overflow-y-auto px-4 pt-3 pb-4">
            {loading && (
              <div
                aria-busy="true"
                className="space-y-1.5"
                role="status"
              >
                <span className="sr-only">Cargando medios…</span>
                {["a", "b", "c", "d"].map((key) => (
                  <div
                    className="rounded-lg border border-border/50 bg-background p-2.5"
                    key={key}
                  >
                    <div className="space-y-2">
                      <div className="flex items-center gap-1">
                        <Skeleton className="h-4 w-12 rounded-md" />
                        <Skeleton className="h-4 w-16 rounded-md" />
                      </div>
                      <Skeleton className="h-3 w-4/5 rounded-md" />
                      <Skeleton className="h-3 w-3/5 rounded-md" />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {!loading && failed && (
              <div className="flex flex-col items-center gap-2 py-6">
                <p className="text-muted-foreground text-xs">
                  No se pudieron cargar los medios.
                </p>
                <button
                  className="rounded-md bg-muted px-3 py-1.5 text-foreground text-xs transition-colors hover:bg-accent"
                  onClick={load}
                  type="button"
                >
                  Reintentar
                </button>
              </div>
            )}

            {!loading && !failed && sources.length === 0 && (
              <div className="rounded-lg border border-border/50 bg-muted/50 p-3">
                <p className="text-muted-foreground text-xs">
                  No hay otros medios disponibles.
                </p>
                <a
                  className="mt-2 inline-flex rounded-md bg-muted px-3 py-1.5 text-foreground text-xs transition-colors hover:bg-accent"
                  href="/home/account"
                >
                  {t("Configurar")}
                </a>
              </div>
            )}

            {!loading &&
              !failed &&
              visibleSources.map((source) => (
                <SourceItem
                  isActive={source.url === activeSource?.url}
                  key={`${source.addonId}-${source.sourceIndex}`}
                  onSelect={handleSelect}
                  source={source}
                />
              ))}
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
