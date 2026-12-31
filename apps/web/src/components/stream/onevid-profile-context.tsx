"use client";

import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  clearPlaybackHandoff,
  clearPwaPageCache,
} from "@/lib/pwa-cache";
import { ACTIVE_PROFILE_COOKIE } from "@/lib/active-profile";
import { type SupportedLanguage, SUPPORTED_CODES } from "@/lib/languages";
import { persistLocaleCookie } from "@/lib/locale-cookie";
import { useTranslation } from "@/lib/onevid-i18n-context";
import { useRouter } from "next/navigation";
import { OneVidProfileGate } from "./onevid-profile-gate";

export { ACTIVE_PROFILE_COOKIE } from "@/lib/active-profile";

export interface OneVidProfile {
  avatar: string;
  createdAt?: string;
  hasPin: boolean;
  id: string;
  isKids: boolean;
  /**
   * Idioma propio del perfil. `null`/ausente → el perfil no impone idioma y se
   * mantiene el de la cuenta (cookie NEXT_LOCALE).
   */
  language?: string | null;
  name: string;
  /**
   * Solo lo devuelve `GET /api/onevid-profiles`: si el token firmado de este
   * perfil sigue siendo válido. `undefined` en los perfiles que llegan por SSR.
   */
  tokenValid?: boolean;
}

export interface ProfileInput {
  avatar: string;
  isKids: boolean;
  /** Código de idioma del perfil; null → heredar el de la cuenta. */
  language?: string | null;
  // string → set/change this profile's lock PIN; null → remove the lock;
  // undefined → leave the lock untouched.
  lockPin?: string | null;
  name: string;
}

export interface MutationResult {
  /** Código de reseteo devuelto en desarrollo (no hay proveedor de correo). */
  devCode?: string;
  error?: string;
  ok: boolean;
  /** HTTP status de la respuesta fallida, para distinguir 429/403 en la UI. */
  status?: number;
}

interface OneVidProfileContextValue {
  activeProfile: OneVidProfile | null;
  activeProfileId: string | null;
  // Confirms the emailed OTP, clearing the primary profile's PIN on success.
  confirmPinReset: (code: string) => Promise<MutationResult>;
  // Confirms the emailed OTP and writes a NEW PIN for one profile (the
  // "¿Olvidaste tu PIN?" flow of the lock screen).
  confirmProfilePinReset: (
    id: string,
    code: string,
    pin: string
  ) => Promise<MutationResult>;
  createProfile: (
    input: ProfileInput,
    authPin?: string
  ) => Promise<MutationResult>;
  deleteProfile: (id: string, authPin?: string) => Promise<MutationResult>;
  // Forces the "¿Quién está viendo?" gate back open to pick a different
  // profile, regardless of whether the current one is locked. No-op (visibly)
  // on pages with `disableGate` — check `gateEnabled` before relying on it.
  exitProfile: () => void;
  // Whether this page's provider can ever show the gate (false on pages
  // mounted with `disableGate`, e.g. /home/account). Callers of `exitProfile`
  // that need the gate to actually appear should navigate to a gated page
  // (e.g. /home) when this is false.
  gateEnabled: boolean;
  // True when the active profile is locked and hasn't been verified in this
  // browser session yet — the provider renders the profile gate instead of
  // `children` while this is true.
  isGateOpen: boolean;
  // Whether managing profiles requires a PIN (i.e. the primary/first profile is
  // locked). The required PIN is that primary profile's PIN.
  managePinRequired: boolean;
  max: number;
  profiles: OneVidProfile[];
  refresh: () => Promise<void>;
  // Emails an OTP to the account owner to reset the primary profile's PIN.
  requestPinReset: () => Promise<MutationResult>;
  // Emails an OTP to the account owner to reset one profile's PIN.
  requestProfilePinReset: (id: string) => Promise<MutationResult>;
  // Checks the emailed OTP WITHOUT consuming it (first step of the reset).
  verifyProfilePinResetCode: (
    id: string,
    code: string
  ) => Promise<MutationResult>;
  setActiveProfileId: (id: string) => void;
  updateProfile: (
    id: string,
    input: Partial<ProfileInput>,
    authPin?: string
  ) => Promise<MutationResult>;
  // Verifies a locked profile's PIN at selection time.
  verifyProfilePin: (id: string, pin: string) => Promise<boolean>;
}

const OneVidProfileContext = createContext<OneVidProfileContextValue | null>(
  null
);

// Persistent cookies (not localStorage/sessionStorage): they're read
// server-side (see the `cookies()` reads in home/page.tsx, the detail page,
// etc.) so the very first SSR render already knows the right active profile
// and whether its PIN was verified — otherwise the server would always
// default to the primary profile and flash the gate before an effect could
// read client-only storage and correct it after hydration.
//
// A `Max-Age` keeps the choice across a full browser close: session cookies got
// dropped on restart/tab-restore, so the detail page fell back to the primary
// (locked) profile and reopened the "¿Quién está viendo?" gate even though the
// user had already picked. 30 days mirrors how consumer streaming apps remember
// who's watching on a personal device.
export const VERIFIED_PROFILE_COOKIE = "onevid-verified-profile-v2";
const PROFILE_COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 días, en segundos

function writeProfileCookie(name: string, id: string) {
  if (typeof document !== "undefined") {
    // biome-ignore lint/suspicious/noDocumentCookie: persisting the active profile across reloads is intentional.
    document.cookie = `${name}=${encodeURIComponent(id)}; path=/; max-age=${PROFILE_COOKIE_MAX_AGE}; samesite=lax`;
  }
}

function clearProfileCookie(name: string) {
  if (typeof document !== "undefined") {
    // biome-ignore lint/suspicious/noDocumentCookie: clearing the profile cookie on exit is intentional.
    document.cookie = `${name}=; path=/; max-age=0`;
  }
}

/** Lee una cookie de perfil del navegador (cliente). `null` si no existe. */
function readProfileCookie(name: string): string | null {
  if (typeof document === "undefined") {
    return null;
  }
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  if (!match) {
    return null;
  }
  try {
    return decodeURIComponent(match[1]) || null;
  } catch {
    return match[1] || null;
  }
}

const MAX_PROFILES = 5;

async function readError(res: Response): Promise<string> {
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  return data.error ?? "error";
}

export function OneVidProfileProvider({
  children,
  initialProfiles,
  // The "¿Quién está viendo?" gate protects content viewing (/home and the
  // detail page), not account management: /home/account must stay reachable
  // without it, both because managing/renaming a profile doesn't need to
  // know who's watching, and because resetting a forgotten PIN (via email
  // OTP, see requestPinReset) lives in there — gating it would lock users
  // out of their own recovery path.
  disableGate = false,
  // Both resolved server-side from the cookies above, so the very first
  // render (SSR, before any client JS runs) already knows the right active
  // profile and whether this session passed the gate — otherwise it would
  // always default to the primary profile and flash the gate before an
  // effect could read client-only storage and correct it after hydration.
  initialActiveProfileId = null,
  initialVerifiedProfileId = null,
}: {
  children: ReactNode;
  disableGate?: boolean;
  initialActiveProfileId?: string | null;
  initialProfiles: OneVidProfile[];
  initialVerifiedProfileId?: string | null;
}) {
  const router = useRouter();
  const { language, setLanguage } = useTranslation();
  const [profiles, setProfiles] = useState<OneVidProfile[]>(initialProfiles);
  const [activeProfileId, setActiveProfileIdState] = useState<string | null>(
    initialActiveProfileId &&
      initialProfiles.some((p) => p.id === initialActiveProfileId)
      ? initialActiveProfileId
      : (initialProfiles[0]?.id ?? null)
  );
  // Which profile id was explicitly selected (and PIN-verified, if locked) in
  // this browser session.
  const [verifiedProfileId, setVerifiedProfileIdState] = useState<
    string | null
  >(initialVerifiedProfileId);
  // Set by `exitProfile()` to force the gate open even for an unlocked active
  // profile; cleared again the moment a profile is (re)selected.
  const [forcedOpen, setForcedOpen] = useState(false);
  // `false` hasta que el cliente leyó las cookies vivas. Mientras tanto NO se
  // pinta el gate (solo un fondo neutro): el render del servidor a veces no ve la
  // cookie recién escrita y, sin esta guarda, un perfil ya verificado veía el PIN
  // parpadear antes de que la reconciliación lo cerrara.
  const [reconciled, setReconciled] = useState(false);

  // Reconcilia con las cookies VIVAS del navegador al montar. El servidor pasa
  // las cookies que vio al renderizar; si una cookie recién escrita en el
  // cliente no alcanzó ese render (se escribió justo antes de navegar, o el
  // render vino de un prefetch/caché previo), el gate quedaría abierto aunque el
  // navegador ya tenga el perfil verificado correcto — y volvería a pedir el PIN
  // sin motivo. Leer `document.cookie` acá cierra esa brecha sin re-preguntar.
  //
  // Solo se adopta la verificación de perfiles SIN PIN: en uno con PIN esa
  // cookie de UI no prueba nada (el token firmado es HttpOnly), y fiarse de
  // ella dejaba la sesión en 403 cuando el token caducaba o cambiaba el PIN.
  // Para esos perfiles la verdad la da el servidor en el efecto de abajo.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reconcile once on mount with the cookies the server rendered, not on every profile change.
  useEffect(() => {
    const cookieVerified = readProfileCookie(VERIFIED_PROFILE_COOKIE);
    if (
      cookieVerified &&
      cookieVerified !== verifiedProfileId &&
      profiles.some((p) => p.id === cookieVerified && !p.hasPin)
    ) {
      setVerifiedProfileIdState(cookieVerified);
    }
    const cookieActive = readProfileCookie(ACTIVE_PROFILE_COOKIE);
    if (
      cookieActive &&
      cookieActive !== activeProfileId &&
      profiles.some((p) => p.id === cookieActive)
    ) {
      setActiveProfileIdState(cookieActive);
    }
    // El estado inicial viene del servidor y ya está derivado del token (home y
    // detalle lo calculan con `profileSessionVerified`), así que aquí no hay
    // nada ambiguo que esperar: se pinta de inmediato para no enseñar un fondo
    // neutro en cada navegación. El efecto de abajo revalida por si algo cambió.
    setReconciled(true);
    // Solo al montar: cada página monta su propio provider, así que esto corre
    // en cada navegación entrante (home → detalle, player → detalle…).
  }, []);

  // If the current active profile disappears (e.g. deleted by another tab's
  // `refresh()`), fall back to the primary one.
  useEffect(() => {
    if (!profiles.some((p) => p.id === activeProfileId)) {
      setActiveProfileIdState(profiles[0]?.id ?? null);
    }
  }, [profiles, activeProfileId]);

  // Only ever called after a profile is known-safe to activate (unlocked, or
  // its PIN was just verified by the gate/switcher) — so it also marks the
  // profile verified for the rest of this browser session.
  const setActiveProfileId = useCallback((id: string) => {
    setActiveProfileIdState(id);
    setVerifiedProfileIdState(id);
    setForcedOpen(false);
    writeProfileCookie(ACTIVE_PROFILE_COOKIE, id);
    writeProfileCookie(VERIFIED_PROFILE_COOKIE, id);
    // Las páginas cacheadas por el SW pertenecen al perfil anterior.
    void clearPwaPageCache();
    clearPlaybackHandoff();
    // /home resuelve el hero y sus filas en el servidor con el perfil de las
    // cookies. Al elegir otro perfil hay que volver a pedir ese contenido.
    router.refresh();
  }, [router]);

  // "Salir del perfil": clears this session's verification (and, for future
  // loads, the cookies) so the gate opens on the current profile too, not
  // just unverified locked ones.
  const exitProfile = useCallback(() => {
    setVerifiedProfileIdState(null);
    setForcedOpen(true);
    clearProfileCookie(ACTIVE_PROFILE_COOKIE);
    clearProfileCookie(VERIFIED_PROFILE_COOKIE);
    void clearPwaPageCache();
    clearPlaybackHandoff();
  }, []);

  const refresh = useCallback(async () => {
    const res = await fetch("/api/onevid-profiles", { cache: "no-store" });
    if (!res.ok) {
      return;
    }
    const data = (await res.json()) as {
      profiles: OneVidProfile[];
    };
    setProfiles(data.profiles);
    // El servidor acaba de decir si el token firmado de este perfil sigue
    // valiendo. Si no vale, la "verificación" local es mentira (token
    // caducado, PIN cambiado o secreto rotado) y hay que reabrir el gate en vez
    // de acumular 403 en todas las rutas de datos. Si vale, se cierra (cubre
    // que el render del servidor no viera la cookie recién escrita).
    const current = data.profiles.find((p) => p.id === activeProfileId);
    if (current?.hasPin) {
      if (current.tokenValid === false) {
        setVerifiedProfileIdState(null);
        clearProfileCookie(VERIFIED_PROFILE_COOKIE);
      } else if (current.tokenValid) {
        setVerifiedProfileIdState(current.id);
      }
    }
  }, [activeProfileId]);

  // Revalida el token del perfil activo al montar y al cambiarlo. Para un
  // perfil con PIN, la cookie de UI no prueba nada: si el token dejó de valer
  // (caducó, cambió el PIN, cambió el secreto), esto reabre el gate y se pide
  // el PIN otra vez. Antes la UI seguía creyendo al perfil verificado y las
  // rutas de datos respondían 403 hasta borrar las cookies del sitio.
  // Idioma propio del perfil activo: se aplica al entrar con él (UI + cookie
  // para el catálogo TMDB de los Server Components).
  const activeLanguage =
    profiles.find((p) => p.id === activeProfileId)?.language ?? null;
  useEffect(() => {
    if (!activeLanguage || activeLanguage === language) {
      return;
    }
    if (!(SUPPORTED_CODES as readonly string[]).includes(activeLanguage)) {
      return;
    }
    persistLocaleCookie(activeLanguage as SupportedLanguage);
    const apply = async () => {
      await setLanguage(activeLanguage as SupportedLanguage);
      router.refresh();
    };
    void apply();
  }, [activeLanguage, language, setLanguage, router]);

  const activeHasPin =
    profiles.find((p) => p.id === activeProfileId)?.hasPin === true;
  useEffect(() => {
    // Si el servidor ya dijo "verificado", el token era válido en ESTE render:
    // no hace falta otra consulta (antes se hacía en cada navegación).
    //
    // Solo se revalida cuando el SSR dejó el perfil sin verificar, que es el
    // único caso ambiguo: el RSC puede venir de un prefetch anterior a la
    // verificación del PIN (o de un render que no vio la cookie recién
    // escrita), y ahí el token sí vale aunque el payload diga que no. Así el
    // gate se cierra solo en vez de volver a pedir el PIN.
    if (!activeHasPin || verifiedProfileId === activeProfileId) {
      return;
    }
    void refresh().catch(() => undefined);
  }, [activeHasPin, activeProfileId, verifiedProfileId, refresh]);

  const createProfile = useCallback(
    async (input: ProfileInput, authPin?: string): Promise<MutationResult> => {
      const res = await fetch("/api/onevid-profiles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, authPin }),
      });
      if (!res.ok) {
        return { ok: false, error: await readError(res) };
      }
      const created = (await res.json()) as OneVidProfile;
      await refresh();
      if (created.hasPin) {
        // Perfil nuevo con PIN: no hay token que lo acredite todavía, así que
        // NO se marca como verificado (eso dejaba la sesión en 403). Se deja
        // activo y el gate pide el PIN; al verificarlo se acuña el token.
        setActiveProfileIdState(created.id);
        setVerifiedProfileIdState(null);
        setForcedOpen(false);
        writeProfileCookie(ACTIVE_PROFILE_COOKIE, created.id);
        clearProfileCookie(VERIFIED_PROFILE_COOKIE);
        void clearPwaPageCache();
        clearPlaybackHandoff();
      } else {
        setActiveProfileId(created.id);
      }
      return { ok: true };
    },
    [refresh, setActiveProfileId]
  );

  const updateProfile = useCallback(
    async (
      id: string,
      input: Partial<ProfileInput>,
      authPin?: string
    ): Promise<MutationResult> => {
      const res = await fetch(`/api/onevid-profiles/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, authPin }),
      });
      if (!res.ok) {
        return { ok: false, error: await readError(res) };
      }
      await refresh();
      return { ok: true };
    },
    [refresh]
  );

  const deleteProfile = useCallback(
    async (id: string, authPin?: string): Promise<MutationResult> => {
      const res = await fetch(`/api/onevid-profiles/${id}`, {
        method: "DELETE",
        headers: authPin ? { "X-Profile-Pin": authPin } : undefined,
      });
      if (!res.ok) {
        return { ok: false, error: await readError(res) };
      }
      await refresh();
      return { ok: true };
    },
    [refresh]
  );

  const verifyProfilePin = useCallback(
    async (id: string, pin: string): Promise<boolean> => {
      const res = await fetch(`/api/onevid-profiles/${id}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      if (!res.ok) {
        return false;
      }
      const data = (await res.json()) as { ok?: boolean };
      return Boolean(data.ok);
    },
    []
  );

  const requestPinReset = useCallback(async (): Promise<MutationResult> => {
    const res = await fetch("/api/onevid-profiles/pin-reset/request", {
      method: "POST",
    });
    if (!res.ok) {
      return { ok: false, error: await readError(res) };
    }
    return { ok: true };
  }, []);

  const confirmPinReset = useCallback(
    async (code: string): Promise<MutationResult> => {
      const res = await fetch("/api/onevid-profiles/pin-reset/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      if (!res.ok) {
        return { ok: false, error: await readError(res) };
      }
      await refresh();
      return { ok: true };
    },
    [refresh]
  );

  const requestProfilePinReset = useCallback(
    async (id: string): Promise<MutationResult> => {
      const res = await fetch(`/api/onevid-profiles/${id}/pin-reset/request`, {
        method: "POST",
      });
      if (!res.ok) {
        return { ok: false, error: await readError(res), status: res.status };
      }
      const data = (await res.json().catch(() => ({}))) as { devCode?: string };
      return { ok: true, devCode: data.devCode };
    },
    []
  );

  const verifyProfilePinResetCode = useCallback(
    async (id: string, code: string): Promise<MutationResult> => {
      const res = await fetch(`/api/onevid-profiles/${id}/pin-reset/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      if (!res.ok) {
        return { ok: false, error: await readError(res), status: res.status };
      }
      return { ok: true };
    },
    []
  );

  const confirmProfilePinReset = useCallback(
    async (id: string, code: string, pin: string): Promise<MutationResult> => {
      const res = await fetch(`/api/onevid-profiles/${id}/pin-reset/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, pin }),
      });
      if (!res.ok) {
        return { ok: false, error: await readError(res) };
      }
      // El hash del PIN cambió: el perfil ya solo puede acreditarse con el token
      // que acaba de acuñar la respuesta.
      await refresh();
      return { ok: true };
    },
    [refresh]
  );

  const value = useMemo<OneVidProfileContextValue>(() => {
    const activeProfile =
      profiles.find((p) => p.id === activeProfileId) ?? null;
    return {
      profiles,
      activeProfile,
      activeProfileId: activeProfile?.id ?? null,
      isGateOpen: Boolean(
        !disableGate &&
          (forcedOpen ||
            (activeProfile?.hasPin && activeProfile.id !== verifiedProfileId))
      ),
      exitProfile,
      gateEnabled: !disableGate,
      // profiles arrive ordered by createdAt asc, so [0] is the primary profile.
      managePinRequired: Boolean(profiles[0]?.hasPin),
      max: MAX_PROFILES,
      setActiveProfileId,
      refresh,
      createProfile,
      updateProfile,
      deleteProfile,
      verifyProfilePin,
      requestPinReset,
      confirmPinReset,
      requestProfilePinReset,
      verifyProfilePinResetCode,
      confirmProfilePinReset,
    };
  }, [
    profiles,
    activeProfileId,
    verifiedProfileId,
    forcedOpen,
    disableGate,
    exitProfile,
    setActiveProfileId,
    refresh,
    createProfile,
    updateProfile,
    deleteProfile,
    verifyProfilePin,
    requestPinReset,
    confirmPinReset,
    requestProfilePinReset,
    verifyProfilePinResetCode,
    confirmProfilePinReset,
  ]);

  // Mientras no se reconcilió con la cookie viva, un gate "abierto" según el
  // servidor es dudoso (el server a veces no ve la cookie recién escrita): se
  // pinta un fondo neutro en vez del PIN, para que un perfil ya verificado no vea
  // el gate parpadear. Un gate "cerrado" sí se respeta de una (no filtra nada).
  let gateContent: ReactNode;
  if (value.isGateOpen) {
    gateContent = reconciled ? (
      <OneVidProfileGate />
    ) : (
      <div className="fixed inset-0 z-50 bg-background" />
    );
  } else {
    gateContent = children;
  }

  return (
    <OneVidProfileContext.Provider value={value}>
      {gateContent}
    </OneVidProfileContext.Provider>
  );
}

export function useOneVidProfiles(): OneVidProfileContextValue {
  const ctx = use(OneVidProfileContext);
  if (!ctx) {
    throw new Error(
      "useOneVidProfiles must be used within a OneVidProfileProvider"
    );
  }
  return ctx;
}

// Same read, but returns null instead of throwing when no provider is above the
// caller. Use this from components that can mount outside the provider (e.g. the
// player route, which renders the movie dialog with no OneVidProfileProvider)
// and can degrade gracefully without an active profile.
export function useOptionalOneVidProfiles(): OneVidProfileContextValue | null {
  return use(OneVidProfileContext);
}
