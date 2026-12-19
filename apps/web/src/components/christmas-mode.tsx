"use client";

import { Button } from "@workspace/ui/components/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@workspace/ui/components/tooltip";
import { cn } from "@workspace/ui/lib/utils";
import { PauseIcon, PlayIcon } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

const STORAGE_KEY = "onevid-christmas-mode";
const AUDIO_SRC = "/christmas-music.mp3";
const AUDIO_VOLUME = 0.55;

interface ChristmasModeContextValue {
  enabled: boolean;
  audioPlaying: boolean;
  setEnabled: (enabled: boolean) => void;
  toggle: () => void;
  toggleAudio: () => void;
}

const ChristmasModeContext = createContext<ChristmasModeContextValue | null>(
  null
);

export function ChristmasModeProvider({ children }: { children: ReactNode }) {
  const [enabled, setEnabledState] = useState(false);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const ensureAudio = useCallback(() => {
    if (typeof window === "undefined") {
      return null;
    }
    if (!audioRef.current) {
      const audio = new Audio(AUDIO_SRC);
      audio.loop = true;
      audio.preload = "auto";
      audio.volume = AUDIO_VOLUME;
      audio.addEventListener("play", () => setAudioPlaying(true));
      audio.addEventListener("pause", () => setAudioPlaying(false));
      audio.addEventListener("error", () => setAudioPlaying(false));
      audioRef.current = audio;
    }
    return audioRef.current;
  }, []);

  const playAudio = useCallback(async () => {
    const audio = ensureAudio();
    if (!audio) {
      return;
    }
    try {
      await audio.play();
      setAudioPlaying(true);
    } catch {
      // El navegador puede bloquear el autoplay tras recargar sin gesto.
      setAudioPlaying(false);
    }
  }, [ensureAudio]);

  const pauseAudio = useCallback(() => {
    audioRef.current?.pause();
    setAudioPlaying(false);
  }, []);

  useEffect(() => {
    try {
      if (localStorage.getItem(STORAGE_KEY) === "1") {
        setEnabledState(true);
        void playAudio();
      }
    } catch {
      /* almacenamiento bloqueado */
    }

    const onStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY) {
        return;
      }
      const next = event.newValue === "1";
      setEnabledState(next);
      if (!next) {
        pauseAudio();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [pauseAudio, playAudio]);

  useEffect(
    () => () => {
      audioRef.current?.pause();
      audioRef.current = null;
    },
    []
  );

  const setEnabled = useCallback(
    (next: boolean) => {
      setEnabledState(next);
      try {
        localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
      } catch {
        /* almacenamiento bloqueado */
      }
      if (next) {
        void playAudio();
      } else {
        pauseAudio();
      }
    },
    [pauseAudio, playAudio]
  );

  const toggle = useCallback(() => {
    setEnabled(!enabled);
  }, [enabled, setEnabled]);

  const toggleAudio = useCallback(() => {
    if (!enabled) {
      return;
    }
    const audio = ensureAudio();
    if (!audio) {
      return;
    }
    if (audio.paused) {
      void playAudio();
    } else {
      pauseAudio();
    }
  }, [enabled, ensureAudio, pauseAudio, playAudio]);

  const value = useMemo(
    () => ({
      enabled,
      audioPlaying,
      setEnabled,
      toggle,
      toggleAudio,
    }),
    [enabled, audioPlaying, setEnabled, toggle, toggleAudio]
  );

  return (
    <ChristmasModeContext.Provider value={value}>
      {children}
    </ChristmasModeContext.Provider>
  );
}

export function useChristmasMode(): ChristmasModeContextValue {
  const context = useContext(ChristmasModeContext);
  if (!context) {
    throw new Error(
      "useChristmasMode must be used inside <ChristmasModeProvider>"
    );
  }
  return context;
}

export function ChristmasAudioToggle({ className }: { className?: string }) {
  const { enabled, audioPlaying, toggleAudio } = useChristmasMode();
  if (!enabled) {
    return null;
  }
  const label = audioPlaying
    ? "Pausar música navideña"
    : "Reproducir música navideña";

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              aria-label={label}
              aria-pressed={audioPlaying}
              className={cn(
                "size-9 shrink-0 rounded-none p-0 text-emerald-300 hover:bg-emerald-400/15 hover:text-emerald-100",
                className
              )}
              data-dpad-focusable
              onClick={toggleAudio}
              size="icon"
              type="button"
              variant="ghost"
            />
          }
        >
          {audioPlaying ? (
            <PauseIcon aria-hidden="true" className="size-4 fill-current" />
          ) : (
            <PlayIcon
              aria-hidden="true"
              className="size-4 translate-x-px fill-current"
            />
          )}
        </TooltipTrigger>
        <TooltipContent align="end" className="max-w-xs" side="bottom">
          {label}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export function ChristmasControls({ className }: { className?: string }) {
  const { enabled } = useChristmasMode();

  return (
    <div
      className={cn(
        "flex shrink-0 items-center overflow-hidden rounded-full border bg-background transition-all",
        enabled
          ? "border-emerald-400/50 bg-emerald-500/10 shadow-[0_0_16px_rgba(74,222,128,0.28)]"
          : "border-border/80",
        className
      )}
      data-christmas-controls
    >
      {enabled ? (
        <>
          <ChristmasAudioToggle />
          <span
            aria-hidden="true"
            className="h-5 w-px shrink-0 bg-emerald-400/30"
          />
        </>
      ) : null}
      <ChristmasModeToggle />
    </div>
  );
}

export function ChristmasModeToggle({ className }: { className?: string }) {
  const { enabled, toggle } = useChristmasMode();
  const label = enabled ? "Desactivar modo navidad" : "Activar modo navidad";

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              aria-label={label}
              aria-pressed={enabled}
              className={cn(
                "relative size-9 shrink-0 overflow-hidden rounded-none p-0 transition-all hover:bg-emerald-400/15",
                className
              )}
              data-dpad-focusable
              onClick={toggle}
              size="icon"
              type="button"
              variant="ghost"
            />
          }
        >
          {/* biome-ignore lint/performance/noImgElement: icono SVG estático local */}
          <img
            alt=""
            aria-hidden="true"
            className={cn(
              "size-8 object-cover transition-transform duration-200",
              enabled ? "scale-105" : "opacity-95"
            )}
            height={32}
            src="/christmas-mode.svg"
            width={32}
          />
        </TooltipTrigger>
        <TooltipContent align="end" className="max-w-xs" side="bottom">
          {label}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
