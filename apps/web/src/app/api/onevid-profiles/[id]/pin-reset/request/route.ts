import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getProfilePinHashById } from "@/lib/onevid-profile";
import { sendPinResetCode } from "@/lib/pin-reset-email";
import { checkRateLimitDb } from "@/lib/rate-limit-db";
import { rateLimitResponse } from "@/lib/rate-limit";

// Envía al correo de la cuenta el código para restablecer el PIN de un perfil
// concreto (flujo "¿Olvidaste tu PIN?" del gate / la pantalla de perfiles).
export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return Response.json({ error: "No autorizado" }, { status: 401 });
  }

  // Mismo presupuesto que el reset del perfil principal: un email por intento,
  // tres por hora y cuenta.
  const limited = await checkRateLimitDb(
    `pin-reset-request:${session.user.id}`,
    3,
    60 * 60 * 1000
  );
  if (!limited.ok) return rateLimitResponse(limited.retryAfter);

  const { id } = await context.params;
  const { found, hash } = await getProfilePinHashById(session.user.id, id);
  if (!found) {
    return Response.json({ error: "invalid_profile" }, { status: 400 });
  }
  // Sin PIN no hay nada que restablecer (y no se manda correo).
  if (!hash) {
    return Response.json({ error: "no_pin" }, { status: 400 });
  }

  const email = session.user.email;
  if (!email) {
    return Response.json({ error: "no_email" }, { status: 400 });
  }

  const { sent, devCode } = await sendPinResetCode(session.user.id, email);
  if (!sent) {
    return Response.json({ error: "email_failed" }, { status: 502 });
  }

  return Response.json(devCode ? { ok: true, devCode } : { ok: true });
}
