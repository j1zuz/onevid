import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import {
  consumePinResetCode,
  getProfilePinHashById,
  isValidPin,
  setProfilePinAfterReset,
} from "@/lib/onevid-profile";
import { mintProfileToken, profileTokenCookie } from "@/lib/profile-token";
import { checkRateLimitDb } from "@/lib/rate-limit-db";
import { rateLimitResponse } from "@/lib/rate-limit";

// Valida el código enviado al correo y escribe el PIN nuevo del perfil. El
// token que devuelve (y deja en cookie para la web) es lo que permite entrar al
// perfil sin volver a pedir el PIN, igual que tras `/verify`.
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return Response.json({ error: "No autorizado" }, { status: 401 });
  }

  const limited = await checkRateLimitDb(
    `pin-reset-confirm:${session.user.id}`,
    10,
    60_000
  );
  if (!limited.ok) return rateLimitResponse(limited.retryAfter);

  const { id } = await context.params;

  let code: string;
  let pin: string;
  try {
    const body = (await request.json()) as { code?: unknown; pin?: unknown };
    code = typeof body.code === "string" ? body.code : "";
    pin = typeof body.pin === "string" ? body.pin : "";
  } catch {
    return Response.json({ error: "Body JSON inválido" }, { status: 400 });
  }

  if (!isValidPin(pin)) {
    return Response.json(
      { error: "El PIN debe tener 4 dígitos" },
      { status: 400 }
    );
  }

  // El perfil se comprueba ANTES de consumir el código: un id equivocado no
  // debe quemar el código que el usuario acaba de recibir.
  const { found } = await getProfilePinHashById(session.user.id, id);
  if (!found) {
    return Response.json({ error: "invalid_profile" }, { status: 400 });
  }

  const ok = await consumePinResetCode(session.user.id, code);
  if (!ok) {
    return Response.json({ error: "code_invalid" }, { status: 403 });
  }

  const pinHash = await setProfilePinAfterReset(session.user.id, id, pin);
  if (!pinHash) {
    return Response.json({ error: "invalid_profile" }, { status: 400 });
  }

  const token = mintProfileToken(session.user.id, id, pinHash);
  return Response.json(
    { ok: true, token },
    token ? { headers: { "Set-Cookie": profileTokenCookie(token) } } : undefined
  );
}
