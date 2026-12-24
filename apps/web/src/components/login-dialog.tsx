"use client";

import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@workspace/ui/components/alert";
import { Button } from "@workspace/ui/components/button";
import { Skeleton } from "@workspace/ui/components/skeleton";
import {
  Dialog,
  DialogContent,
  DialogTrigger,
} from "@workspace/ui/components/dialog";
import {
  ArrowLeftIcon,
  CheckIcon,
  CopyIcon,
  LoaderIcon,
  MonitorSmartphoneIcon,
  SplinePointer,
  TimerIcon,
} from "lucide-react";
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { usePathname } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { safeNextPath } from "@/lib/safe-next";
import {
  type DeviceCodeData,
  pollDeviceToken,
  requestDeviceCode,
} from "@/lib/tv-auth";

// Al autenticarse, entrar directo a la experiencia onevid (o a la página que
// pidió el login). La sesión vive en la misma base de datos que hackw, así que
// también queda válida en hackw.tech.
const DEFAULT_CALLBACK_URL = "/home";

// Cada cuánto rotamos el código (5 min) para que nunca se muestre uno a punto de expirar.
const REFRESH_SECONDS = 300;

/** "N72DAH3S" → "N72D-AH3S" para leerlo fácil. */
function formatUserCode(code: string): string {
  if (code.length <= 4) return code;
  const mid = Math.ceil(code.length / 2);
  return `${code.slice(0, mid)}-${code.slice(mid)}`;
}

/** Segundos → "m:ss". */
function formatCountdown(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

type Step = "main" | "code";
type CodeStatus = "loading" | "waiting" | "approved" | "error";

type OpenLogin = (callbackURL?: string) => void;

const LoginPromptContext = createContext<OpenLogin | null>(null);

function currentURL(): string {
  if (typeof window === "undefined") {
    return DEFAULT_CALLBACK_URL;
  }
  return window.location.pathname + window.location.search;
}

/**
 * Monta UN diálogo de login para toda la app y expone `useLoginPrompt()`.
 *
 * Así las acciones que necesitan cuenta (reproducir, guardar, favoritos…)
 * abren el diálogo encima de la página actual en vez de mandar al visitante a
 * otra ruta y perder el contexto. Al entrar, se vuelve a la misma URL.
 */
export function LoginPromptProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [callbackURL, setCallbackURL] = useState<string | undefined>();

  const openLogin = useCallback<OpenLogin>((url) => {
    setCallbackURL(url ?? currentURL());
    setOpen(true);
  }, []);

  return (
    <LoginPromptContext.Provider value={openLogin}>
      {children}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="gap-6 sm:max-w-sm" aria-label="Iniciar sesión">
          {open ? <LoginFlow callbackURL={callbackURL} /> : null}
        </DialogContent>
      </Dialog>
    </LoginPromptContext.Provider>
  );
}

/** Devuelve la función que abre el diálogo de login. */
export function useLoginPrompt(): OpenLogin {
  const ctx = use(LoginPromptContext);
  return (
    ctx ??
    ((callbackURL) => {
      if (typeof window === "undefined") {
        return;
      }
      const target = callbackURL ?? currentURL();
      window.location.href = `/login?next=${encodeURIComponent(target)}`;
    })
  );
}

/**
 * Pasos del login (Google + código de dispositivo) sin ningún contenedor:
 * lo mismo se usa dentro del diálogo del header y en la página /login.
 * El estado se reinicia solo al desmontar (cerrar el diálogo), así que no
 * hace falta limpiarlo a mano.
 */
export function LoginFlow({
  callbackURL = DEFAULT_CALLBACK_URL,
}: {
  callbackURL?: string;
}) {
  const [step, setStep] = useState<Step>("main");
  const safeCallbackURL = safeNextPath(callbackURL);

  // ── Paso "main" ──────────────────────────────────────────────────────────────
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);

  async function handleGoogle() {
    setGoogleError(null);
    setGoogleLoading(true);
    try {
      await authClient.signIn.social({
        provider: "google",
        callbackURL: safeCallbackURL,
        newUserCallbackURL: safeCallbackURL,
      });
      // En éxito el navegador redirige a Google; el loader queda visible.
    } catch {
      setGoogleLoading(false);
      setGoogleError("No se pudo iniciar sesión con Google.");
    }
  }

  // ── Paso "code" (device login) ───────────────────────────────────────────────
  const [codeStatus, setCodeStatus] = useState<CodeStatus>("loading");
  const [codeData, setCodeData] = useState<DeviceCodeData | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(REFRESH_SECONDS);
  const [copied, setCopied] = useState(false);
  const runIdRef = useRef(0);
  const refreshAtRef = useRef(0);

  const startDeviceFlow = useCallback(async () => {
    const runId = ++runIdRef.current;
    setCodeStatus("loading");
    setCodeError(null);
    setCodeData(null);

    let code: DeviceCodeData;
    try {
      code = await requestDeviceCode();
    } catch (e) {
      if (runId !== runIdRef.current) return;
      setCodeError(e instanceof Error ? e.message : "No se pudo generar el código.");
      setCodeStatus("error");
      return;
    }
    if (runId !== runIdRef.current) return;

    setCodeData(code);
    setCodeStatus("waiting");
    refreshAtRef.current = Date.now() + REFRESH_SECONDS * 1000;
    setSecondsLeft(REFRESH_SECONDS);

    let intervalMs = Math.max(code.interval, 1) * 1000;
    const deadline = Date.now() + code.expires_in * 1000;

    const tick = async () => {
      if (runId !== runIdRef.current) return;
      if (Date.now() >= deadline) {
        setCodeError("El código expiró. Genera uno nuevo.");
        setCodeStatus("error");
        return;
      }
      const outcome = await pollDeviceToken(code.device_code);
      if (runId !== runIdRef.current) return;
      switch (outcome.kind) {
        case "approved":
          setCodeStatus("approved");
          // pollDeviceToken ya intercambió el Bearer por cookie de sesión.
          window.location.replace(safeCallbackURL);
          return;
        case "pending":
          intervalMs += outcome.intervalDelta * 1000;
          break;
        case "denied":
          setCodeError("Rechazaste el acceso. Genera un código nuevo.");
          setCodeStatus("error");
          return;
        case "expired":
          setCodeError("El código expiró. Genera uno nuevo.");
          setCodeStatus("error");
          return;
        case "error":
          setCodeError(outcome.message);
          setCodeStatus("error");
          return;
      }
      window.setTimeout(tick, intervalMs);
    };
    window.setTimeout(tick, intervalMs);
  }, [safeCallbackURL]);

  // Cuenta regresiva y rotación automática del código
  useEffect(() => {
    if (step !== "code" || codeStatus !== "waiting") return;
    const id = window.setInterval(() => {
      const left = Math.max(0, Math.round((refreshAtRef.current - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left <= 0) startDeviceFlow();
    }, 1000);
    return () => window.clearInterval(id);
  }, [step, codeStatus, startDeviceFlow]);

  // Arrancar el flujo al entrar al paso "code"; cancelar el polling al salir
  // o al desmontar (cerrar el diálogo).
  useEffect(() => {
    if (step === "code") {
      startDeviceFlow();
    } else {
      runIdRef.current++;
    }
    return () => {
      runIdRef.current++;
    };
  }, [step, startDeviceFlow]);

  const copyCode = useCallback(async () => {
    if (!codeData) return;
    try {
      await navigator.clipboard.writeText(codeData.user_code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* portapapeles bloqueado; el código sigue visible */
    }
  }, [codeData]);

  return (
    <>
      {/* ── Paso principal ── */}
      {step === "main" ? (
        <>
          <div className="flex flex-col items-center gap-3 text-center">
            <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-card">
              {/* biome-ignore lint/performance/noImgElement: logo SVG estático local */}
              <img
                alt="Onevid"
                className="size-8 rounded-md object-cover"
                height={32}
                src="/onevid-pwa-512.png"
                width={32}
              />
            </div>
            <div className="flex flex-col gap-1">
              <h2 className="font-semibold text-base">Iniciar sesión</h2>
              <p className="text-muted-foreground text-sm">
                Continúa para iniciar sesión o crear una cuenta.
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-4">
            <Button
              className="w-full"
              disabled={googleLoading}
              onClick={handleGoogle}
              translate="no"
              type="button"
              variant="outline"
            >
              {googleLoading ? (
                <LoaderIcon className="size-4 animate-spin" data-icon="inline-start" />
              ) : (
                // biome-ignore lint/performance/noImgElement: ícono SVG estático local
                <img
                  alt=""
                  className="size-4"
                  data-icon="inline-start"
                  height={16}
                  src="/google.svg"
                  width={16}
                />
              )}
              <span>Continuar con Google</span>
            </Button>

            {googleError ? (
              <Alert className="w-full" variant="destructive">
                <AlertTitle>No se pudo continuar</AlertTitle>
                <AlertDescription>{googleError}</AlertDescription>
              </Alert>
            ) : null}

            {/* Separador "o" */}
            <div className="flex items-center gap-3 text-muted-foreground text-xs">
              <span className="h-px flex-1 bg-border" />
              <span>o</span>
              <span className="h-px flex-1 bg-border" />
            </div>

            {/* Activar por código */}
            <Button
              className="w-full"
              onClick={() => setStep("code")}
              type="button"
              variant="ghost"
            >
              <MonitorSmartphoneIcon className="size-4" data-icon="inline-start" />
              <span>Activar por código</span>
            </Button>
          </div>
        </>
      ) : null}

      {/* ── Paso: generar código ── */}
      {step === "code" ? (
        <>
          <div className="flex flex-col items-center gap-3 text-center">
            <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-card">
              {/* biome-ignore lint/performance/noImgElement: logo SVG estático local */}
              <img
                alt="Onevid"
                className="size-8 rounded-md object-cover"
                height={32}
                src="/onevid-pwa-512.png"
                width={32}
              />
            </div>
            <div className="flex flex-col gap-1">
              <h2 className="font-semibold text-base">Activar por código</h2>
              <p className="text-muted-foreground text-sm">
                Usa este código en otro dispositivo para iniciar sesión.
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            {/* Estado: cargando */}
            {codeStatus === "loading" ? (
              <div className="flex w-full flex-col items-center gap-2 rounded-xl border border-border bg-muted/40 px-4 py-5">
                <Skeleton className="h-7 w-40 rounded-md" />
                <Skeleton className="h-3 w-24 rounded" />
              </div>
            ) : null}

            {/* Estado: código listo */}
            {codeStatus === "waiting" && codeData ? (
              <>
                {/* Card del código — estilo similar al "Link sent!" de hackw */}
                <button
                  className="group flex w-full flex-col items-center gap-2 rounded-xl border border-border bg-muted/40 px-4 py-5 text-center transition-colors hover:border-foreground/20 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={copyCode}
                  type="button"
                >
                  <span className="pl-[0.2em] font-mono text-2xl font-semibold tracking-[0.2em] text-foreground">
                    {formatUserCode(codeData.user_code)}
                  </span>
                  <span className="flex items-center gap-1.5 text-muted-foreground text-xs transition-colors group-hover:text-foreground/70">
                    {copied
                      ? <CheckIcon className="size-3.5 text-primary" />
                      : <CopyIcon className="size-3.5" />
                    }
                    <span>{copied ? "Código copiado" : "Toca para copiar"}</span>
                  </span>
                </button>

                {/* Cuenta regresiva */}
                <div className="flex items-center justify-center gap-1.5 text-muted-foreground text-xs">
                  <TimerIcon className="size-3.5" />
                  <span>Nuevo código en {formatCountdown(secondsLeft)}</span>
                </div>
              </>
            ) : null}

            {/* Estado: aprobado */}
            {codeStatus === "approved" ? (
              <div className="flex flex-col items-center gap-2 rounded-xl border border-border bg-muted/40 px-4 py-5 text-center">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <LoaderIcon className="size-4 animate-spin" />
                </span>
                <div className="flex flex-col gap-0.5">
                  <span className="font-medium text-foreground text-sm">¡Activado!</span>
                  <span className="text-muted-foreground text-xs">Entrando a tu cuenta…</span>
                </div>
              </div>
            ) : null}

            {/* Estado: error */}
            {codeStatus === "error" ? (
              <div className="flex flex-col gap-3">
                <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-4">
                  <p className="text-center text-destructive text-sm">{codeError}</p>
                </div>
                <Button className="w-full" onClick={startDeviceFlow} type="button" variant="outline">
                  Generar código nuevo
                </Button>
              </div>
            ) : null}

            {/* Volver */}
            <Button
              className="w-full"
              onClick={() => setStep("main")}
              type="button"
              variant="ghost"
            >
              <ArrowLeftIcon className="size-4" data-icon="inline-start" />
              <span>Volver</span>
            </Button>
          </div>
        </>
      ) : null}
    </>
  );
}

/**
 * Diálogo de login del header: botón "Iniciar sesión" que abre los pasos.
 * Al terminar, vuelve a la página en la que estaba (o a `callbackURL`).
 */
export function LoginDialog({
  callbackURL,
}: {
  callbackURL?: string;
} = {}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  // Vuelve a la URL completa actual (con ?surface=… etc.) tras el login; en
  // SSR solo se conoce el pathname, pero el valor real se calcula al pulsar.
  const target =
    callbackURL ??
    (typeof window === "undefined"
      ? (pathname ?? DEFAULT_CALLBACK_URL)
      : window.location.pathname + window.location.search);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button className="btn-primary" translate="no" type="button">
            <SplinePointer data-icon="inline-start" />
            <span>Iniciar sesión</span>
          </Button>
        }
      />
      <DialogContent className="gap-6 sm:max-w-sm" aria-label="Iniciar sesión">
        {open ? <LoginFlow callbackURL={target} /> : null}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Variante sin diálogo para la página /login (y puertas de secciones que
 * requieren cuenta): el mismo login dentro de una tarjeta.
 */
export function LoginCard({
  callbackURL,
}: {
  callbackURL?: string;
} = {}) {
  return (
    <div className="flex w-full max-w-sm flex-col gap-6 rounded-4xl bg-popover p-6 text-popover-foreground text-sm shadow-xl ring-1 ring-foreground/5">
      <LoginFlow callbackURL={callbackURL ?? DEFAULT_CALLBACK_URL} />
    </div>
  );
}
