import { hashPassword, verifyPassword } from "better-auth/crypto";
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import {
  oneVidProfile,
  oneVidProfileProgress,
  oneVidProfileSaved,
  verification,
} from "@/lib/auth-schema";
import { db } from "@/lib/db";
import {
  readProfileToken,
  readProfileTokenProfileId,
  verifyProfileToken,
} from "@/lib/profile-token";
import type { MediaMeta } from "@/lib/tmdb";
import {
  refreshTmdbMetadata,
  TMDB_METADATA_TTL_MS,
} from "@/lib/tmdb-metadata-refresh";

export * from "@/lib/onevid-avatars";

export const MAX_PROFILES = 5;

const PIN_RE = /^\d{4}$/;

export interface Profile {
  avatar: string;
  createdAt: Date;
  id: string;
  isKids: boolean;
  name: string;
}

export function buildId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function isValidPin(value: unknown): value is string {
  return typeof value === "string" && PIN_RE.test(value);
}

export async function hashPin(pin: string): Promise<string> {
  return await hashPassword(pin);
}

export async function verifyPin(hash: string, pin: string): Promise<boolean> {
  return await verifyPassword({ hash, password: pin });
}

export type PinCheck = "ok" | "pin_required" | "pin_invalid";

const PIN_MAX_ATTEMPTS = 5;
const PIN_LOCK_MS = 15 * 60 * 1000;

async function getPrimaryProfilePin(userId: string): Promise<{
  id: string;
  hash: string | null;
  lockedUntil: Date | null;
} | null> {
  const [row] = await db
    .select({
      id: oneVidProfile.id,
      pinHash: oneVidProfile.pinHash,
      pinLockedUntil: oneVidProfile.pinLockedUntil,
    })
    .from(oneVidProfile)
    .where(eq(oneVidProfile.userId, userId))
    .orderBy(oneVidProfile.createdAt)
    .limit(1);
  return row
    ? {
        id: row.id,
        hash: row.pinHash ?? null,
        lockedUntil: row.pinLockedUntil ?? null,
      }
    : null;
}

/**
 * PIN hash of the primary (first-created) profile, which acts as the parent /
 * owner profile. null when there is no profile or it has no lock.
 */
export async function getPrimaryProfilePinHash(
  userId: string
): Promise<string | null> {
  return (await getPrimaryProfilePin(userId))?.hash ?? null;
}

/** Registra un PIN incorrecto; al llegar a 5 bloquea el perfil 15 minutos. */
export async function registerProfilePinFailure(
  profileId: string
): Promise<{ locked: boolean; lockedUntil: Date | null }> {
  const [row] = await db
    .select({
      attempts: oneVidProfile.pinFailedAttempts,
      lockedUntil: oneVidProfile.pinLockedUntil,
    })
    .from(oneVidProfile)
    .where(eq(oneVidProfile.id, profileId))
    .limit(1);
  const attempts = (row?.attempts ?? 0) + 1;
  const locked = attempts >= PIN_MAX_ATTEMPTS;
  const lockedUntil = locked
    ? new Date(Date.now() + PIN_LOCK_MS)
    : (row?.lockedUntil ?? null);
  await db
    .update(oneVidProfile)
    .set({
      pinFailedAttempts: locked ? 0 : attempts,
      pinLockedUntil: lockedUntil,
    })
    .where(eq(oneVidProfile.id, profileId));
  return { locked, lockedUntil };
}

export async function resetProfilePinFailures(profileId: string): Promise<void> {
  await db
    .update(oneVidProfile)
    .set({ pinFailedAttempts: 0, pinLockedUntil: null })
    .where(eq(oneVidProfile.id, profileId));
}

/**
 * Gate for managing profiles (create / edit / delete). When the primary
 * (first-created) profile has a PIN, the caller must supply THAT profile's PIN;
 * otherwise management is unrestricted. The primary profile's PIN is the master
 * key, so a child cannot create an unlocked profile to bypass parental controls.
 * Los intentos fallidos se cuentan y bloquean igual que en /verify.
 */
export async function checkManageAuth(
  userId: string,
  authPin: string | null | undefined
): Promise<PinCheck> {
  const primary = await getPrimaryProfilePin(userId);
  if (!primary?.hash) {
    return "ok";
  }
  if (primary.lockedUntil && primary.lockedUntil.getTime() > Date.now()) {
    return "pin_invalid";
  }
  if (!authPin) {
    return "pin_required";
  }
  if (await verifyPin(primary.hash, authPin)) {
    await resetProfilePinFailures(primary.id);
    return "ok";
  }
  await registerProfilePinFailure(primary.id);
  return "pin_invalid";
}

/**
 * Looks up a single profile's PIN hash, distinguishing a profile that does not
 * belong to the user (found: false) from one that exists but has no lock.
 */
export async function getProfilePinHashById(
  userId: string,
  profileId: string
): Promise<{
  found: boolean;
  hash: string | null;
  lockedUntil: Date | null;
}> {
  const [row] = await db
    .select({
      pinHash: oneVidProfile.pinHash,
      pinLockedUntil: oneVidProfile.pinLockedUntil,
    })
    .from(oneVidProfile)
    .where(
      and(eq(oneVidProfile.id, profileId), eq(oneVidProfile.userId, userId))
    )
    .limit(1);
  if (!row) {
    return { found: false, hash: null, lockedUntil: null };
  }
  return {
    found: true,
    hash: row.pinHash ?? null,
    lockedUntil: row.pinLockedUntil ?? null,
  };
}

/**
 * Reescribe el PIN de un perfil del usuario tras verificar el código enviado al
 * correo de la cuenta (flujo "¿Olvidaste tu PIN?"). Devuelve el hash nuevo para
 * poder acuñar el token de sesión del perfil, o null si el perfil no es suyo.
 * De paso limpia el bloqueo por intentos fallidos.
 */
export async function setProfilePinAfterReset(
  userId: string,
  profileId: string,
  pin: string
): Promise<string | null> {
  const pinHash = await hashPin(pin);
  const rows = await db
    .update(oneVidProfile)
    .set({ pinHash, pinFailedAttempts: 0, pinLockedUntil: null })
    .where(
      and(eq(oneVidProfile.id, profileId), eq(oneVidProfile.userId, userId))
    )
    .returning({ id: oneVidProfile.id });
  return rows.length > 0 ? pinHash : null;
}

/** Removes the lock (pinHash) from the primary (first-created) profile. */
export async function clearPrimaryProfilePin(userId: string): Promise<void> {
  const [row] = await db
    .select({ id: oneVidProfile.id })
    .from(oneVidProfile)
    .where(eq(oneVidProfile.userId, userId))
    .orderBy(oneVidProfile.createdAt)
    .limit(1);
  if (!row) {
    return;
  }
  await db
    .update(oneVidProfile)
    .set({ pinFailedAttempts: 0, pinHash: null, pinLockedUntil: null })
    .where(eq(oneVidProfile.id, row.id));
}

// ─── Primary-profile PIN reset via emailed OTP ───────────────────────

const PIN_RESET_TTL_MS = 10 * 60 * 1000;
const PIN_RESET_PREFIX = "pin-reset:";

/** 6-digit numeric one-time code from a CSPRNG. */
function generateOtp(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return ((buf[0] ?? 0) % 1_000_000).toString().padStart(6, "0");
}

/**
 * Issues a fresh PIN-reset code for the user, replacing any prior one. The code
 * is returned in plaintext (to email) but only its hash is persisted, in the
 * shared `verification` table under a `pin-reset:<userId>` identifier.
 */
export async function createPinResetCode(userId: string): Promise<string> {
  const code = generateOtp();
  const identifier = PIN_RESET_PREFIX + userId;
  const now = new Date();
  await db.delete(verification).where(eq(verification.identifier, identifier));
  await db.insert(verification).values({
    id: buildId(),
    identifier,
    value: await hashPin(code),
    expiresAt: new Date(now.getTime() + PIN_RESET_TTL_MS),
    createdAt: now,
    updatedAt: now,
  });
  return code;
}

/**
 * Comprueba el código de reseteo SIN consumirlo. Lo usa el primer paso del
 * flujo (verificar el código) para no pedir el PIN nuevo hasta que el código
 * sea válido; el consumo real ocurre al guardar el PIN (`confirm`).
 */
export async function checkPinResetCode(
  userId: string,
  code: string
): Promise<boolean> {
  const identifier = PIN_RESET_PREFIX + userId;
  const [row] = await db
    .select({ value: verification.value, expiresAt: verification.expiresAt })
    .from(verification)
    .where(eq(verification.identifier, identifier))
    .orderBy(desc(verification.createdAt))
    .limit(1);
  if (!row) {
    return false;
  }
  if (row.expiresAt.getTime() < Date.now()) {
    await db
      .delete(verification)
      .where(eq(verification.identifier, identifier));
    return false;
  }
  return Boolean(code) && (await verifyPin(row.value, code));
}

/**
 * Validates and consumes a PIN-reset code. Returns true only for a matching,
 * non-expired code; the stored code is deleted on success or expiry.
 */
export async function consumePinResetCode(
  userId: string,
  code: string
): Promise<boolean> {
  const identifier = PIN_RESET_PREFIX + userId;
  const [row] = await db
    .select({ value: verification.value, expiresAt: verification.expiresAt })
    .from(verification)
    .where(eq(verification.identifier, identifier))
    .orderBy(desc(verification.createdAt))
    .limit(1);
  if (!row) {
    return false;
  }
  if (row.expiresAt.getTime() < Date.now()) {
    await db
      .delete(verification)
      .where(eq(verification.identifier, identifier));
    return false;
  }
  const ok = Boolean(code) && (await verifyPin(row.value, code));
  if (ok) {
    await db
      .delete(verification)
      .where(eq(verification.identifier, identifier));
  }
  return ok;
}

/**
 * ¿El perfil activo de esta request es infantil? Se usa para filtrar catálogo,
 * búsqueda y feed en servidor. El header es el de la app; la web manda la
 * cookie `onevid-active-profile`. La selección solo se acepta sin token si el
 * perfil no tiene PIN (no hay frontera que saltar); un perfil bloqueado exige
 * el token firmado de `/verify`. Ante una selección inválida o bloqueada sin
 * token, se falla cerrado (modo infantil).
 */
export function activeProfileIdFromRequest(request: Request): string | null {
  const headerId = request.headers.get("x-profile-id")?.trim();
  if (headerId) {
    return headerId;
  }
  const cookie = request.headers.get("cookie");
  const cookieMatch = cookie?.match(
    /(?:^|;\s*)onevid-active-profile=([^;]+)/
  );
  if (!cookieMatch?.[1]) {
    return null;
  }
  try {
    return decodeURIComponent(cookieMatch[1]) || null;
  } catch {
    return null;
  }
}

async function profileIsKidsForSelection(
  userId: string,
  selectedProfileId: string | null | undefined,
  token: string | null | undefined
): Promise<boolean> {
  if (selectedProfileId) {
    const [row] = await db
      .select({
        id: oneVidProfile.id,
        isKids: oneVidProfile.isKids,
        pinHash: oneVidProfile.pinHash,
      })
      .from(oneVidProfile)
      .where(
        and(
          eq(oneVidProfile.id, selectedProfileId),
          eq(oneVidProfile.userId, userId)
        )
      )
      .limit(1);
    if (!row) {
      // Selección inventada/caducada: no se puede asumir "no infantil".
      return true;
    }
    if (!row.pinHash) {
      // Perfil sin PIN: la selección es pública para la cuenta (no hay frontera
      // que saltar). Se ignora cualquier token de otro perfil.
      return row.isKids;
    }
    // Perfil con PIN: exige un token firmado que corresponda a ESTE perfil.
    const tokenProfileId = readProfileTokenProfileId(token, userId);
    if (
      tokenProfileId === row.id &&
      verifyProfileToken(token, userId, row.id, row.pinHash)
    ) {
      return row.isKids;
    }
    return true;
  }

  // Sin selección explícita: si hay token válido de un perfil del usuario, ese
  // perfil es el activo; si no, se usa el primario solo si no está bloqueado.
  const tokenProfileId = readProfileTokenProfileId(token, userId);
  if (tokenProfileId) {
    const [row] = await db
      .select({
        id: oneVidProfile.id,
        isKids: oneVidProfile.isKids,
        pinHash: oneVidProfile.pinHash,
      })
      .from(oneVidProfile)
      .where(
        and(
          eq(oneVidProfile.id, tokenProfileId),
          eq(oneVidProfile.userId, userId)
        )
      )
      .limit(1);
    if (row && verifyProfileToken(token, userId, row.id, row.pinHash ?? "")) {
      return row.isKids;
    }
  }

  const [first] = await db
    .select({
      isKids: oneVidProfile.isKids,
      pinHash: oneVidProfile.pinHash,
    })
    .from(oneVidProfile)
    .where(eq(oneVidProfile.userId, userId))
    .orderBy(oneVidProfile.createdAt)
    .limit(1);
  if (!first) {
    return false;
  }
  return first.pinHash ? true : first.isKids;
}

export async function activeProfileIsKids(
  userId: string,
  request: Request
): Promise<boolean> {
  return profileIsKidsForSelection(
    userId,
    activeProfileIdFromRequest(request),
    readProfileToken(request)
  );
}

/** Igual que `activeProfileIsKids`, para Server Components que leen cookies. */
export async function activeProfileIsKidsForSelection(
  userId: string,
  selectedProfileId: string | null | undefined,
  token: string | null | undefined
): Promise<boolean> {
  return profileIsKidsForSelection(userId, selectedProfileId, token);
}

/**
 * ¿El token firmado acredita la sesión de este perfil?
 *
 * Sin PIN no hace falta token (el perfil está abierto). Con PIN, este es el
 * único criterio que vale para el servidor: la cookie de UI
 * (`onevid-verified-profile-v2`) la escribe el cliente y puede quedar
 * desfasada —token caducado, PIN cambiado o secreto rotado—, y entonces las
 * rutas de datos responden 403 mientras la UI cree que el perfil está
 * verificado.
 */
export function profileSessionVerified(
  token: string | null | undefined,
  userId: string,
  profile: { id: string; pinHash: string | null }
): boolean {
  if (!profile.pinHash) {
    return true;
  }
  return verifyProfileToken(token, userId, profile.id, profile.pinHash);
}

export type ResolvedProfile =
  | { status: "ok"; profile: Profile }
  | { status: "no_profile" }
  | { status: "pin_required" }
  | { status: "invalid_profile" };

/**
 * Resolves the active profile from the X-Profile-Id header. Missing header →
 * "no_profile" (409); a profile that doesn't belong to the account →
 * "invalid_profile" (400); a profile with a PIN whose signed verification token
 * is missing/expired/for another user → "pin_required" (403).
 */
export async function resolveActiveProfile(
  userId: string,
  profileId: string | null | undefined,
  token?: string | null
): Promise<ResolvedProfile> {
  if (!profileId) {
    return { status: "no_profile" };
  }
  const [row] = await db
    .select({
      id: oneVidProfile.id,
      name: oneVidProfile.name,
      avatar: oneVidProfile.avatar,
      isKids: oneVidProfile.isKids,
      pinHash: oneVidProfile.pinHash,
      createdAt: oneVidProfile.createdAt,
    })
    .from(oneVidProfile)
    .where(
      and(eq(oneVidProfile.id, profileId), eq(oneVidProfile.userId, userId))
    )
    .limit(1);
  if (!row) {
    return { status: "invalid_profile" };
  }
  if (row.pinHash && !verifyProfileToken(token, userId, row.id, row.pinHash)) {
    return { status: "pin_required" };
  }
  const { pinHash: _pinHash, ...profile } = row;
  return { status: "ok", profile };
}

// ─── Per-profile favorites / watchlist ───────────────────────────────

export type SavedKind = "favorite" | "watchlist";
export type SavedMediaType = "movie" | "series";
/** Live TV se guarda como un tipo más ("live"), con un id compuesto source::channel. */
export type SavedMediaKind = SavedMediaType | "live";

export interface SavedInput {
  background?: string;
  mediaId: string;
  mediaType: SavedMediaKind;
  name?: string;
  poster?: string;
  year?: string;
}

/** Canal de Live TV guardado en la biblioteca (sin resolver la URL aún). */
export interface SavedLiveChannel {
  background?: string;
  id: string;
  name: string;
  poster?: string;
  type: "live";
}

/**
 * Relee de TMDB la metadata caducada de los favoritos o de la watchlist de un
 * perfil y la vuelve a escribir. Los Términos de la API prohíben conservar su
 * contenido más de 6 meses; sin esto una fila podía quedarse con el póster o el
 * título de hace años.
 */
export async function refreshStaleSavedMetadata(
  profileId: string,
  mediaType: "movie" | "series"
): Promise<void> {
  const cutoff = new Date(Date.now() - TMDB_METADATA_TTL_MS);
  const rows = await db
    .select({ mediaId: oneVidProfileSaved.mediaId })
    .from(oneVidProfileSaved)
    .where(
      and(
        eq(oneVidProfileSaved.profileId, profileId),
        eq(oneVidProfileSaved.mediaType, mediaType),
        lt(oneVidProfileSaved.metadataRefreshedAt, cutoff)
      )
    )
    .limit(60);

  const seen = new Set<string>();
  const targets = rows.flatMap((row) => {
    if (seen.has(row.mediaId)) {
      return [];
    }
    seen.add(row.mediaId);
    return [{ id: row.mediaId, type: mediaType }];
  });

  await refreshTmdbMetadata(targets, async (row, patch) => {
    await db
      .update(oneVidProfileSaved)
      .set({ ...patch, metadataRefreshedAt: new Date() })
      .where(
        and(
          eq(oneVidProfileSaved.profileId, profileId),
          eq(oneVidProfileSaved.mediaType, mediaType),
          eq(oneVidProfileSaved.mediaId, row.id)
        )
      );
  });
}

/** Upsert (value=true) or remove (value=false) a saved item for a profile. */
export async function setProfileSaved(
  profileId: string,
  kind: SavedKind,
  input: SavedInput,
  value: boolean
): Promise<void> {
  if (value) {
    await db
      .insert(oneVidProfileSaved)
      .values({
        id: buildId(),
        profileId,
        mediaId: input.mediaId,
        mediaType: input.mediaType,
        kind,
        name: input.name ?? null,
        poster: input.poster ?? null,
        background: input.background ?? null,
        year: input.year ?? null,
        metadataRefreshedAt: new Date(),
        createdAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [
          oneVidProfileSaved.profileId,
          oneVidProfileSaved.mediaType,
          oneVidProfileSaved.mediaId,
          oneVidProfileSaved.kind,
        ],
        set: {
          name: input.name ?? null,
          poster: input.poster ?? null,
          background: input.background ?? null,
          year: input.year ?? null,
          metadataRefreshedAt: new Date(),
        },
      });
    return;
  }

  await db
    .delete(oneVidProfileSaved)
    .where(
      and(
        eq(oneVidProfileSaved.profileId, profileId),
        eq(oneVidProfileSaved.mediaType, input.mediaType),
        eq(oneVidProfileSaved.mediaId, input.mediaId),
        eq(oneVidProfileSaved.kind, kind)
      )
    );
}

/** List a profile's saved items of a given kind/media type as MediaMeta. */
export async function listProfileSaved(
  profileId: string,
  kind: SavedKind,
  mediaType: SavedMediaType
): Promise<MediaMeta[]> {
  const rows = await db
    .select({
      mediaId: oneVidProfileSaved.mediaId,
      name: oneVidProfileSaved.name,
      poster: oneVidProfileSaved.poster,
      background: oneVidProfileSaved.background,
      year: oneVidProfileSaved.year,
    })
    .from(oneVidProfileSaved)
    .where(
      and(
        eq(oneVidProfileSaved.profileId, profileId),
        eq(oneVidProfileSaved.kind, kind),
        eq(oneVidProfileSaved.mediaType, mediaType)
      )
    )
    .orderBy(desc(oneVidProfileSaved.createdAt));

  return rows.map((r) => ({
    id: r.mediaId,
    type: mediaType,
    name: r.name ?? "",
    poster: r.poster ?? undefined,
    background: r.background ?? undefined,
    year: r.year ?? undefined,
  }));
}

/** Lista canales de Live TV guardados (tipo "live"). */
export async function listProfileSavedLive(
  profileId: string,
  kind: SavedKind
): Promise<SavedLiveChannel[]> {
  const rows = await db
    .select({
      mediaId: oneVidProfileSaved.mediaId,
      name: oneVidProfileSaved.name,
      poster: oneVidProfileSaved.poster,
      background: oneVidProfileSaved.background,
    })
    .from(oneVidProfileSaved)
    .where(
      and(
        eq(oneVidProfileSaved.profileId, profileId),
        eq(oneVidProfileSaved.kind, kind),
        eq(oneVidProfileSaved.mediaType, "live")
      )
    )
    .orderBy(desc(oneVidProfileSaved.createdAt));

  return rows.map((row) => ({
    id: row.mediaId,
    type: "live",
    name: row.name ?? "",
    poster: row.poster ?? undefined,
    background: row.background ?? undefined,
  }));
}

/** Favorite/watchlist flags for a single title within a profile. */
export async function getProfileSavedStatus(
  profileId: string,
  mediaType: SavedMediaKind,
  mediaId: string
): Promise<{ favorite: boolean; watchlist: boolean }> {
  const rows = await db
    .select({ kind: oneVidProfileSaved.kind })
    .from(oneVidProfileSaved)
    .where(
      and(
        eq(oneVidProfileSaved.profileId, profileId),
        eq(oneVidProfileSaved.mediaType, mediaType),
        eq(oneVidProfileSaved.mediaId, mediaId)
      )
    );
  return {
    favorite: rows.some((r) => r.kind === "favorite"),
    watchlist: rows.some((r) => r.kind === "watchlist"),
  };
}

/** Favorite/watchlist flags para varios ids a la vez (guía de Live TV). */
export async function listProfileSavedStatuses(
  profileId: string,
  mediaType: SavedMediaKind,
  mediaIds: string[]
): Promise<Record<string, { favorite: boolean; watchlist: boolean }>> {
  const statuses: Record<string, { favorite: boolean; watchlist: boolean }> =
    {};
  for (const id of mediaIds) {
    statuses[id] = { favorite: false, watchlist: false };
  }
  if (mediaIds.length === 0) return statuses;

  const rows = await db
    .select({
      mediaId: oneVidProfileSaved.mediaId,
      kind: oneVidProfileSaved.kind,
    })
    .from(oneVidProfileSaved)
    .where(
      and(
        eq(oneVidProfileSaved.profileId, profileId),
        eq(oneVidProfileSaved.mediaType, mediaType),
        inArray(oneVidProfileSaved.mediaId, mediaIds)
      )
    );

  for (const row of rows) {
    const status = statuses[row.mediaId];
    if (!status) continue;
    if (row.kind === "favorite") status.favorite = true;
    if (row.kind === "watchlist") status.watchlist = true;
  }
  return statuses;
}

// ─── Per-profile watch progress ("Continue watching") ────────────────

/** Only start tracking once the user is meaningfully into the title. */
export const PROGRESS_MIN_SEC = 30;
/** At/after this fraction the title counts as finished and is dropped. */
export const PROGRESS_DONE_RATIO = 0.92;

export interface ProgressInput {
  background?: string;
  durationSec?: number;
  episode?: number;
  logo?: string;
  mediaId: string;
  mediaType: SavedMediaType;
  name?: string;
  poster?: string;
  positionSec: number;
  season?: number;
  year?: string;
}

export interface ContinueWatchingItem {
  background?: string;
  durationSec: number;
  episode: number;
  id: string;
  logo?: string;
  name: string;
  poster?: string;
  positionSec: number;
  season: number;
  type: SavedMediaType;
  year?: string;
}

/**
 * Upsert a title's playback position for a profile. Ignores sub-threshold
 * positions (accidental starts) and keeps completed titles as finished rows so
 * the UI can show them as watched while excluding them from "Continue watching".
 */
/**
 * Suma a la actividad diaria del perfil el tiempo transcurrido desde el último
 * guardado de progreso.
 *
 * El progreso por título no sirve para un calendario ("qué días vi algo"), así
 * que se acumula por día: cada POST de `/api/onevid-progress` (~60 s) suma el
 * delta desde `last_seen_at`, con tope de 2 min para no contar pausas largas ni
 * pestañas dormidas. Alimenta el heatmap de estadísticas (día/mes).
 */
export async function addProfileActivity(profileId: string): Promise<void> {
  await db.execute(sql`
    INSERT INTO onevid_profile_activity (profile_id, day, seconds, last_seen_at)
    VALUES (${profileId}, CURRENT_DATE, 0, now())
    ON CONFLICT (profile_id, day) DO UPDATE
    SET seconds = onevid_profile_activity.seconds
        + LEAST(
            GREATEST(
              EXTRACT(EPOCH FROM (now() - onevid_profile_activity.last_seen_at)),
              0
            ),
            120
          )::int,
        last_seen_at = now()
  `);
}

export async function setProfileProgress(
  profileId: string,
  input: ProgressInput
): Promise<void> {
  const season = input.season ?? 0;
  const episode = input.episode ?? 0;
  const positionSec = Math.max(0, Math.floor(input.positionSec));
  const durationSec = Math.max(0, Math.floor(input.durationSec ?? 0));
  const finished =
    durationSec > 0 && positionSec / durationSec >= PROGRESS_DONE_RATIO;

  if (!finished && positionSec < PROGRESS_MIN_SEC) {
    return;
  }

  await db
    .insert(oneVidProfileProgress)
    .values({
      id: buildId(),
      profileId,
      mediaId: input.mediaId,
      mediaType: input.mediaType,
      season,
      episode,
      positionSec,
      durationSec,
      finished,
      name: input.name ?? null,
      poster: input.poster ?? null,
      background: input.background ?? null,
      logo: input.logo ?? null,
      year: input.year ?? null,
      metadataRefreshedAt: new Date(),
      updatedAt: new Date(),
      createdAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [
        oneVidProfileProgress.profileId,
        oneVidProfileProgress.mediaType,
        oneVidProfileProgress.mediaId,
        oneVidProfileProgress.season,
        oneVidProfileProgress.episode,
      ],
      set: {
        positionSec,
        durationSec,
        // La marca de "visto" es pegajosa: si el título ya estaba terminado,
        // volver a empezarlo (para repetir la película o un capítulo) no debe
        // desmarcarlo. Solo se pasa a `true` cuando se completa; el progreso
        // de la nueva reproducción se sigue guardando igual.
        finished: sql`${oneVidProfileProgress.finished} OR ${finished}`,
        // La metadata es opcional en cada POST: si el cliente no la manda (p.
        // ej. reanudar desde un deep link, "Ver juntos" o un player abierto sin
        // carátula), conservamos la ya guardada en vez de borrarla. Antes un
        // POST parcial ponía poster/background en NULL y la tarjeta de
        // "Continuar viendo" quedaba gris para siempre.
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.poster !== undefined ? { poster: input.poster } : {}),
        ...(input.background !== undefined
          ? { background: input.background }
          : {}),
        ...(input.logo !== undefined ? { logo: input.logo } : {}),
        ...(input.year !== undefined ? { year: input.year } : {}),
        metadataRefreshedAt: new Date(),
        updatedAt: new Date(),
      },
    });
}

/**
 * List a profile's in-progress titles, most-recent first. Collapses multiple
 * episodes of the same series to its latest-watched entry.
 *
 * El límite es deliberado: el GET enriquece cada fila con 1-2 llamadas TMDB y
 * sin tope un perfil podía acumular miles de filas y amplificar el token del
 * operador en cada carga.
 */
const MAX_PROGRESS_ROWS = 50;

export async function listProfileProgress(
  profileId: string
): Promise<ContinueWatchingItem[]> {
  const rows = await db
    .select({
      mediaId: oneVidProfileProgress.mediaId,
      mediaType: oneVidProfileProgress.mediaType,
      season: oneVidProfileProgress.season,
      episode: oneVidProfileProgress.episode,
      positionSec: oneVidProfileProgress.positionSec,
      durationSec: oneVidProfileProgress.durationSec,
      name: oneVidProfileProgress.name,
      poster: oneVidProfileProgress.poster,
      background: oneVidProfileProgress.background,
      logo: oneVidProfileProgress.logo,
      year: oneVidProfileProgress.year,
    })
    .from(oneVidProfileProgress)
    .where(
      and(
        eq(oneVidProfileProgress.profileId, profileId),
        eq(oneVidProfileProgress.finished, false)
      )
    )
    .orderBy(desc(oneVidProfileProgress.updatedAt))
    .limit(MAX_PROGRESS_ROWS);

  const seen = new Set<string>();
  const items: ContinueWatchingItem[] = [];
  for (const r of rows) {
    if (seen.has(r.mediaId)) {
      continue;
    }
    seen.add(r.mediaId);
    items.push({
      id: r.mediaId,
      type: r.mediaType as SavedMediaType,
      season: r.season,
      episode: r.episode,
      positionSec: r.positionSec,
      durationSec: r.durationSec,
      name: r.name ?? "",
      poster: r.poster ?? undefined,
      background: r.background ?? undefined,
      logo: r.logo ?? undefined,
      year: r.year ?? undefined,
    });
  }
  return items;
}

/**
 * Relee de TMDB la metadata caducada de "Continuar viendo". No toca
 * `updated_at`: eso subiría el título al principio de la lista solo por
 * refrescar la carátula.
 */
export async function refreshStaleProgressMetadata(
  profileId: string
): Promise<void> {
  const cutoff = new Date(Date.now() - TMDB_METADATA_TTL_MS);
  const rows = await db
    .select({
      mediaId: oneVidProfileProgress.mediaId,
      mediaType: oneVidProfileProgress.mediaType,
    })
    .from(oneVidProfileProgress)
    .where(
      and(
        eq(oneVidProfileProgress.profileId, profileId),
        eq(oneVidProfileProgress.finished, false),
        lt(oneVidProfileProgress.metadataRefreshedAt, cutoff)
      )
    )
    .limit(120);

  const seen = new Set<string>();
  const targets = rows.flatMap((row) => {
    if (row.mediaType !== "movie" && row.mediaType !== "series") {
      return [];
    }
    const key = `${row.mediaType}:${row.mediaId}`;
    if (seen.has(key)) {
      return [];
    }
    seen.add(key);
    return [{ id: row.mediaId, type: row.mediaType as "movie" | "series" }];
  });

  await refreshTmdbMetadata(targets, async (row, patch) => {
    await db
      .update(oneVidProfileProgress)
      .set({
        ...patch,
        metadataRefreshedAt: new Date(),
        updatedAt: sql`${oneVidProfileProgress.updatedAt}`,
      })
      .where(
        and(
          eq(oneVidProfileProgress.profileId, profileId),
          eq(oneVidProfileProgress.mediaType, row.type),
          eq(oneVidProfileProgress.mediaId, row.id)
        )
      );
  });
}

export interface WatchStateItem {
  durationSec: number;
  episode: number;
  finished: boolean;
  mediaId: string;
  mediaType: SavedMediaType;
  positionSec: number;
  season: number;
}

/**
 * Todo el estado de visionado del perfil, en crudo y sin enriquecer con TMDB:
 * lo consumen las carátulas (marca de "visto") y las listas de episodios (check
 * o barra de progreso por capítulo). Va aparte de `listProfileProgress` porque
 * aquella colapsa por título y descarta lo terminado — justo lo contrario de lo
 * que hace falta aquí.
 */
export async function listProfileWatchState(
  profileId: string
): Promise<WatchStateItem[]> {
  const rows = await db
    .select({
      mediaId: oneVidProfileProgress.mediaId,
      mediaType: oneVidProfileProgress.mediaType,
      season: oneVidProfileProgress.season,
      episode: oneVidProfileProgress.episode,
      positionSec: oneVidProfileProgress.positionSec,
      durationSec: oneVidProfileProgress.durationSec,
      finished: oneVidProfileProgress.finished,
    })
    .from(oneVidProfileProgress)
    .where(eq(oneVidProfileProgress.profileId, profileId))
    .orderBy(desc(oneVidProfileProgress.updatedAt));

  return rows.map((row) => ({
    mediaId: row.mediaId,
    mediaType: row.mediaType as SavedMediaType,
    season: row.season,
    episode: row.episode,
    positionSec: row.positionSec,
    durationSec: row.durationSec,
    finished: row.finished,
  }));
}

/** Saved position for a single title/episode within a profile (for resume). */
export async function getProfileProgress(
  profileId: string,
  mediaType: SavedMediaType,
  mediaId: string,
  season = 0,
  episode = 0
): Promise<{ durationSec: number; positionSec: number } | null> {
  const [row] = await db
    .select({
      positionSec: oneVidProfileProgress.positionSec,
      durationSec: oneVidProfileProgress.durationSec,
    })
    .from(oneVidProfileProgress)
    .where(
      and(
        eq(oneVidProfileProgress.profileId, profileId),
        eq(oneVidProfileProgress.mediaType, mediaType),
        eq(oneVidProfileProgress.mediaId, mediaId),
        eq(oneVidProfileProgress.season, season),
        eq(oneVidProfileProgress.episode, episode),
        // Un título terminado no debe reanudarse en el final al volver a
        // abrirlo desde el detalle: sin progreso activo, empieza de cero.
        eq(oneVidProfileProgress.finished, false)
      )
    )
    .limit(1);
  if (!row) {
    return null;
  }
  return { positionSec: row.positionSec, durationSec: row.durationSec };
}
