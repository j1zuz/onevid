"use client";

import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@workspace/ui/components/drawer";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { cn } from "@workspace/ui/lib/utils";
import { CaptionsOffIcon } from "@videojs/react/icons";
import { CheckIcon, LanguagesIcon } from "lucide-react";
import { useState } from "react";
import {
  playerControlIconStyle,
  playerControlStyle,
} from "@/components/stream/player-control-size";
import { PlayerMenuRow } from "@/components/stream/player-menu-row";
import { PlayerTooltip } from "@/components/stream/player-tooltip";
import type { MediaTrackOption } from "@/hooks/use-media-tracks";

interface StreamTrackPickerProps {
  activeAudioId: string | null;
  /** `null` = subtítulos desactivados. */
  activeSubtitleId: string | null;
  audioTracks: MediaTrackOption[];
  /** La lectura de subtítulos incrustados está en curso. */
  embeddedStatus?: "error" | "idle" | "ready" | "scanning";
  onSelectAudio: (id: string) => void;
  onSelectSubtitle: (id: string | null) => void;
  subtitleTracks: MediaTrackOption[];
  /** "menu" = fila dentro del menú de ajustes del player. */
  variant?: "icon" | "menu";
}

function TrackRow({
  isActive,
  label,
  onSelect,
}: {
  isActive: boolean;
  label: string;
  onSelect: () => void;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: custom TV-friendly radio row built on a button for D-pad focus.
    <button
      aria-checked={isActive}
      className={cn(
        "flex w-full items-center justify-between gap-3 rounded-lg border p-2.5 text-left outline-none transition-[border-color,box-shadow]",
        isActive
          ? "border-primary/60 bg-accent"
          : "border-border/50 bg-background hover:border-primary/40"
      )}
      data-dpad-focusable
      onClick={onSelect}
      role="radio"
      type="button"
    >
      <span className="min-w-0 flex-1 truncate text-foreground text-xs">
        {label}
      </span>
      {isActive && <CheckIcon className="size-4 shrink-0 text-foreground" />}
    </button>
  );
}

/**
 * Selector de idioma del audio y de subtítulos, en la barra superior del player
 * junto al de medios. Vive aquí y no dentro del skin porque las pistas de audio
 * de la ruta MSE las sirve `useMediaBunny`, no el navegador: al estar los dos
 * selectores en el mismo sitio, el usuario tiene un único lugar donde tocar lo
 * que suena y lo que se lee.
 *
 * El botón está siempre, igual que el de medios, para que el sitio donde se
 * cambia el idioma no dependa de lo que traiga el archivo. Si no hay
 * alternativas, el panel lo dice en lugar de abrirse vacío.
 */
export function StreamTrackPicker({
  variant = "icon",
  activeAudioId,
  activeSubtitleId,
  audioTracks,
  embeddedStatus = "idle",
  onSelectAudio,
  onSelectSubtitle,
  subtitleTracks,
}: StreamTrackPickerProps) {
  const [open, setOpen] = useState(false);
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(
    null
  );
  const showAudio = audioTracks.length > 0;
  const showSubtitles = subtitleTracks.length > 0;

  // En fullscreen, el portal por defecto (document.body) queda FUERA del
  // elemento fullscreen y el drawer se abre invisible. Lo montamos dentro del
  // fullscreen actual para que se vea y reciba los clics.
  const openPicker = () => {
    setPortalContainer(
      typeof document !== "undefined" &&
        document.fullscreenElement instanceof HTMLElement
        ? document.fullscreenElement
        : null
    );
    setOpen(true);
  };

  return (
    <>
      {variant === "menu" ? (
        <PlayerMenuRow
          icon={<CaptionsOffIcon className="size-4" />}
          label="Audio y subtítulos"
          onClick={() => (open ? setOpen(false) : openPicker())}
        />
      ) : (
        <PlayerTooltip
          label="Audio y subtítulos"
          trigger={
            <button
              aria-label="Audio y subtítulos"
              className="flex shrink-0 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur-sm transition-colors hover:bg-white/20"
              style={playerControlStyle}
              onClick={openPicker}
              type="button"
            />
          }
        >
          <LanguagesIcon style={playerControlIconStyle} />
        </PlayerTooltip>
      )}

      <Drawer onOpenChange={setOpen} open={open} swipeDirection="right">
        <DrawerContent container={portalContainer ?? undefined}>
          <DrawerHeader>
            <DrawerTitle>Audio y subtítulos</DrawerTitle>
          </DrawerHeader>
          <div className="no-scrollbar min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pt-3 pb-4">
            {showAudio && (
              <div aria-label="Idioma del audio" role="radiogroup">
                <h3 className="px-0.5 pb-2 font-semibold text-[0.6875rem] text-muted-foreground uppercase tracking-wide">
                  Idioma del audio
                </h3>
                <div className="space-y-1.5">
                  {audioTracks.map((track) => (
                    <TrackRow
                      isActive={track.id === activeAudioId}
                      key={track.id}
                      label={track.label}
                      onSelect={() => {
                        setOpen(false);
                        onSelectAudio(track.id);
                      }}
                    />
                  ))}
                </div>
              </div>
            )}

            {!(showAudio || showSubtitles) && (
              <div className="rounded-lg border border-border/50 bg-muted/50 p-3">
                <p className="text-muted-foreground text-xs">
                  Este medio no trae más idiomas ni subtítulos. Prueba con otro
                  desde el selector de medios.
                </p>
              </div>
            )}

            {(showSubtitles || embeddedStatus === "scanning") && (
              <div
                aria-label="Subtítulos"
                role={showSubtitles ? "radiogroup" : undefined}
              >
                <h3 className="px-0.5 pb-2 font-semibold text-[0.6875rem] text-muted-foreground uppercase tracking-wide">
                  Subtítulos
                </h3>
                <div className="space-y-1.5">
                  <TrackRow
                    isActive={activeSubtitleId === null}
                    label="Desactivados"
                    onSelect={() => {
                      setOpen(false);
                      onSelectSubtitle(null);
                    }}
                  />
                  {subtitleTracks.map((track) => (
                    <TrackRow
                      isActive={track.id === activeSubtitleId}
                      key={track.id}
                      label={track.label}
                      onSelect={() => {
                        setOpen(false);
                        onSelectSubtitle(track.id);
                      }}
                    />
                  ))}
                </div>
                {!showSubtitles && embeddedStatus === "scanning" ? (
                  // Mientras se leen los subtítulos del archivo: las mismas
                  // filas que van a aparecer, sin texto todavía.
                  <div className="space-y-1.5">
                    {[0, 1].map((row) => (
                      <div
                        className="flex w-full items-center justify-between gap-3 rounded-lg border border-border/50 p-2.5"
                        key={row}
                      >
                        <Skeleton
                          className={cn("h-3", row === 0 ? "w-20" : "w-28")}
                        />
                        <Skeleton className="size-4 rounded-full" />
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            )}

            {/* Con audio pero sin subtítulos y sin lectura en curso, el panel
                parecía no haber buscado ninguno; el aviso lo aclara. */}
            {showAudio && !showSubtitles && embeddedStatus !== "scanning" && (
              <div aria-label="Subtítulos">
                <h3 className="px-0.5 pb-2 font-semibold text-[0.6875rem] text-muted-foreground uppercase tracking-wide">
                  Subtítulos
                </h3>
                <div className="rounded-lg border border-border/50 bg-muted/50 p-3">
                  <p className="text-muted-foreground text-xs">
                    Este medio no trae subtítulos disponibles.
                  </p>
                </div>
              </div>
            )}
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
