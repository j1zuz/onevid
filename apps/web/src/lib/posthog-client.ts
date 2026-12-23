import type { CaptureResult } from "posthog-js";

// Messages a `fetch` rejection carries when the request is torn down rather than
// failing for real — a dropped connection, or a request still in flight when we
// unmount the player. mediabunny's `UrlSource` fires these Range reads deep
// inside the library (see use-mediabunny.ts), so an unmount-time failure escapes
// to `unhandledrejection` as a bare, stack-less error. A genuine playback
// failure is re-thrown by that hook as an `Error` with a real message and stack,
// so it never matches the shape below.
const ABORT_FETCH_MESSAGES = [
  "NetworkError when attempting to fetch resource", // Firefox
  "Failed to fetch", // Chromium
  "Load failed", // Safari
  "The network connection was lost", // Safari
  "The operation was aborted", // AbortError
];

function isAbortShapedFetchException(exception: {
  type?: string;
  value?: string;
  stacktrace?: { frames?: unknown[] };
}): boolean {
  const type = exception.type ?? "";
  const value = exception.value ?? "";
  const frames = exception.stacktrace?.frames;
  const hasStack = Array.isArray(frames) && frames.length > 0;
  const abortShaped =
    type === "AbortError" ||
    (type === "TypeError" &&
      ABORT_FETCH_MESSAGES.some((message) => value.includes(message)));
  // Only drop the bare, stack-less rejections. Anything carrying frames — every
  // real playback error — is left to report as usual.
  return abortShaped && !hasStack;
}

// A crash on a developer's machine is dev noise, not a production defect. Each
// dev rebuild also carries a fresh Turbopack chunk name in the stack, so the
// same crash splits into a new issue every time. Keep exception capture off for
// any loopback host so local crashes never reach the production project.
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "0.0.0.0"]);
const isLocalHost =
  typeof window !== "undefined" && LOCAL_HOSTS.has(window.location.hostname);

type PostHogClient = typeof import("posthog-js").default;

let posthogPromise: Promise<PostHogClient> | null = null;
let initScheduled = false;
// Consentimiento pendiente de aplicar cuando PostHog termine de inicializarse.
let pendingConsent: boolean | null = null;

/**
 * Carga e inicializa PostHog bajo demanda. `posthog-js` pesa ~340 KB y no debe
 * competir con el hero ni con la hidratación de /home.
 */
export function loadPosthog(): Promise<PostHogClient> {
  if (!posthogPromise) {
    posthogPromise = import("posthog-js").then(({ default: posthog }) => {
      posthog.init(process.env.NEXT_PUBLIC_POSTHOG_TOKEN as string, {
        api_host: "/ingest",
        ui_host: "https://us.posthog.com",
        defaults: "2026-01-30",
        capture_exceptions: !isLocalHost,
        debug: process.env.NODE_ENV === "development",
        disable_surveys: true,
        disable_conversations: true,
        // Session Replay APAGADO para Onevid en web (incluye LG webOS y Tizen, que
        // abren esta misma web en el navegador del TV). La captura de screenshots
        // añade CPU/memoria y en TVs de gama baja se nota. Los eventos siguen igual.
        disable_session_recording: true,
        opt_out_capturing_by_default: true,
        opt_out_persistence_by_default: true,
        before_send: (event: CaptureResult | null) => {
          if (event?.event === "$exception") {
            const list = event.properties?.$exception_list;
            if (
              Array.isArray(list) &&
              list.length > 0 &&
              list.every(isAbortShapedFetchException)
            ) {
              return null;
            }
          }
          return event;
        },
      });
      if (pendingConsent === true) {
        posthog.opt_in_capturing();
      } else if (pendingConsent === false) {
        posthog.opt_out_capturing();
      }
      return posthog;
    });
  }
  return posthogPromise;
}

/**
 * Inicializa PostHog después del evento `load`/idle: los web vitals y eventos
 * de la carga inicial se capturan igual, pero el bundle y sus scripts de
 * autocapture no retrasan FCP/LCP.
 */
export function schedulePosthogInit(): void {
  if (typeof window === "undefined" || initScheduled || posthogPromise) {
    return;
  }
  initScheduled = true;
  const run = () => {
    void loadPosthog().catch(() => {
      /* analytics no debe romper la app */
    });
  };
  const scheduleIdle = () => {
    const idle = (
      window as Window & {
        requestIdleCallback?: (
          cb: () => void,
          options?: { timeout: number }
        ) => number;
      }
    ).requestIdleCallback;
    if (typeof idle === "function") {
      idle(run, { timeout: 3000 });
    } else {
      window.setTimeout(run, 1200);
    }
  };
  if (document.readyState === "complete") {
    scheduleIdle();
  } else {
    window.addEventListener("load", scheduleIdle, { once: true });
  }
}

/**
 * Registra la decisión del banner de cookies sin forzar la descarga del SDK:
 * se aplica en cuanto PostHog se inicialice en idle (o al instante si ya cargó).
 */
export function setPosthogConsent(accepted: boolean): void {
  pendingConsent = accepted;
  if (posthogPromise) {
    void posthogPromise
      .then((posthog) => {
        if (accepted) {
          posthog.opt_in_capturing();
        } else {
          posthog.opt_out_capturing();
        }
      })
      .catch(() => {
        /* ignore */
      });
    return;
  }
  schedulePosthogInit();
}
