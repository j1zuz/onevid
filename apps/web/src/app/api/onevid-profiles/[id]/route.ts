import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { oneVidProfile } from "@/lib/auth-schema";
import { db } from "@/lib/db";
import { SUPPORTED_CODES, type SupportedLanguage } from "@/lib/languages";
import {
  checkManageAuth,
  hashPin,
  isValidAvatar,
  isValidPin,
} from "@/lib/onevid-profile";
import { checkRateLimitDb } from "@/lib/rate-limit-db";
import { rateLimitResponse } from "@/lib/rate-limit";

async function ownProfile(userId: string, id: string) {
  const [row] = await db
    .select({
      id: oneVidProfile.id,
      name: oneVidProfile.name,
      avatar: oneVidProfile.avatar,
      isKids: oneVidProfile.isKids,
      pinHash: oneVidProfile.pinHash,
      language: oneVidProfile.language,
      createdAt: oneVidProfile.createdAt,
    })
    .from(oneVidProfile)
    .where(and(eq(oneVidProfile.id, id), eq(oneVidProfile.userId, userId)))
    .limit(1);
  return row;
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return Response.json({ error: "No autorizado" }, { status: 401 });
  }
  const limited = await checkRateLimitDb(
    `profile-manage:${session.user.id}`,
    20,
    60_000
  );
  if (!limited.ok) return rateLimitResponse(limited.retryAfter);
  const { id } = await context.params;

  let body: {
    name?: unknown;
    avatar?: unknown;
    isKids?: unknown;
    language?: unknown;
    lockPin?: unknown;
    authPin?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "Body JSON inválido" }, { status: 400 });
  }

  const pinCheck = await checkManageAuth(
    session.user.id,
    typeof body.authPin === "string" ? body.authPin : undefined
  );
  if (pinCheck !== "ok") {
    return Response.json({ error: pinCheck }, { status: 403 });
  }

  const current = await ownProfile(session.user.id, id);
  if (!current) {
    return Response.json({ error: "invalid_profile" }, { status: 400 });
  }

  const updates: {
    name?: string;
    avatar?: string;
    isKids?: boolean;
    language?: string | null;
    pinHash?: string | null;
    pinFailedAttempts?: number;
    pinLockedUntil?: Date | null;
  } = {};
  if (typeof body.name === "string" && body.name.trim()) {
    const name = body.name.trim();
    if (name.length > 24) {
      return Response.json({ error: "name_too_long" }, { status: 400 });
    }
    updates.name = name;
  }
  if (isValidAvatar(body.avatar)) {
    updates.avatar = body.avatar;
  }
  if (typeof body.isKids === "boolean") {
    updates.isKids = body.isKids;
  }
  // language: código soportado → propio del perfil; null → heredar de la cuenta.
  if (body.language === null) {
    updates.language = null;
  } else if (
    typeof body.language === "string" &&
    (SUPPORTED_CODES as readonly string[]).includes(body.language)
  ) {
    updates.language = body.language as SupportedLanguage;
  } else if (body.language !== undefined) {
    return Response.json({ error: "invalid_language" }, { status: 400 });
  }

  // lockPin: string → set/change this profile's PIN; null → remove the lock;
  // absent → leave the lock untouched.
  if ("lockPin" in body) {
    if (body.lockPin === null) {
      updates.pinHash = null;
    } else if (isValidPin(body.lockPin)) {
      updates.pinHash = await hashPin(body.lockPin);
    } else {
      return Response.json(
        { error: "El PIN debe tener 4 dígitos" },
        { status: 400 }
      );
    }
  }

  // Cambiar, poner o quitar el PIN debe limpiar intentos fallidos y un
  // bloqueo temporal anterior: si no, el PIN nuevo se guarda pero /verify
  // sigue rechazando (429 pin_locked) hasta que venza el bloqueo viejo.
  if ("pinHash" in updates) {
    updates.pinFailedAttempts = 0;
    updates.pinLockedUntil = null;
  }

  if (Object.keys(updates).length > 0) {
    await db.update(oneVidProfile).set(updates).where(eq(oneVidProfile.id, id));
  }

  const pinHash = "pinHash" in updates ? updates.pinHash : current.pinHash;
  return Response.json({
    id: current.id,
    name: updates.name ?? current.name,
    avatar: updates.avatar ?? current.avatar,
    isKids: updates.isKids ?? current.isKids,
    language: "language" in updates ? updates.language : current.language,
    hasPin: Boolean(pinHash),
    createdAt: current.createdAt,
  });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return Response.json({ error: "No autorizado" }, { status: 401 });
  }
  const limited = await checkRateLimitDb(
    `profile-manage:${session.user.id}`,
    20,
    60_000
  );
  if (!limited.ok) return rateLimitResponse(limited.retryAfter);
  const { id } = await context.params;

  // The authorizing PIN (any locked profile's PIN) travels in the X-Profile-Pin
  // header for DELETE, since the request has no body.
  const authPin = (await headers()).get("x-profile-pin");
  const pinCheck = await checkManageAuth(session.user.id, authPin);
  if (pinCheck !== "ok") {
    return Response.json({ error: pinCheck }, { status: 403 });
  }

  const current = await ownProfile(session.user.id, id);
  if (!current) {
    return Response.json({ error: "invalid_profile" }, { status: 400 });
  }

  await db.delete(oneVidProfile).where(eq(oneVidProfile.id, id));

  return Response.json({ ok: true });
}
