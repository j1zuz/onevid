import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { parseAddonTokenInput } from "@/lib/addons/auth";
import { auth } from "@/lib/auth";
import { oneVidAddon } from "@/lib/auth-schema";
import { db } from "@/lib/db";
import { posthogServerCapture } from "@/lib/posthog-server";
import { rateLimitResponse } from "@/lib/rate-limit";
import { checkRateLimitDb } from "@/lib/rate-limit-db";
import { encryptionAvailable, encryptSecret } from "@/lib/secret-box";

export const runtime = "nodejs";

interface UpdatePayload {
  token?: unknown;
}

/**
 * Guarda o borra el token Bearer de un addon Onevid. El token se guarda
 * cifrado y la respuesta solo dice si hay token: el valor no vuelve al cliente.
 */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });

  if (!session) {
    return Response.json({ error: "No autorizado" }, { status: 401 });
  }

  const limited = await checkRateLimitDb(
    `onevid-addons:${session.user.id}`,
    10,
    60_000
  );
  if (!limited.ok) return rateLimitResponse(limited.retryAfter);

  const { id } = await context.params;
  if (!id) {
    return Response.json({ error: "ID requerido" }, { status: 400 });
  }

  let payload: UpdatePayload;
  try {
    payload = (await request.json()) as UpdatePayload;
  } catch {
    return Response.json({ error: "Body JSON inválido" }, { status: 400 });
  }

  const token = parseAddonTokenInput(payload?.token);
  if (token === undefined) {
    return Response.json({ error: "Token inválido" }, { status: 400 });
  }
  if (token && !encryptionAvailable()) {
    return Response.json(
      { error: "El servidor no puede guardar tokens ahora" },
      { status: 503 }
    );
  }

  // Solo el protocolo Onevid usa token. Los otros protocolos no lo reciben.
  const result = await db
    .update(oneVidAddon)
    .set({
      authToken: token ? encryptSecret(token) : null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(oneVidAddon.id, id),
        eq(oneVidAddon.userId, session.user.id),
        eq(oneVidAddon.supportsOnevid, true)
      )
    )
    .returning({ id: oneVidAddon.id });

  if (result.length === 0) {
    return Response.json({ error: "No encontrado" }, { status: 404 });
  }

  const hasToken = token !== null;
  posthogServerCapture({
    event: "onevid_addon_token_updated",
    distinctId: session.user.id,
    properties: { has_token: hasToken },
  }).catch(() => {
    /* ignore */
  });

  return Response.json({ ok: true, hasToken });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });

  if (!session) {
    return Response.json({ error: "No autorizado" }, { status: 401 });
  }

  const { id } = await context.params;
  if (!id) {
    return Response.json({ error: "ID requerido" }, { status: 400 });
  }

  const result = await db
    .delete(oneVidAddon)
    .where(and(eq(oneVidAddon.id, id), eq(oneVidAddon.userId, session.user.id)))
    .returning({ id: oneVidAddon.id });

  if (result.length === 0) {
    return Response.json({ error: "No encontrado" }, { status: 404 });
  }

  return Response.json({ ok: true });
}
