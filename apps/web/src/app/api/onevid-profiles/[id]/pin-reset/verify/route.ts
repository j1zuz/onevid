import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { checkPinResetCode, getProfilePinHashById } from "@/lib/onevid-profile";
import { checkRateLimitDb } from "@/lib/rate-limit-db";
import { rateLimitResponse } from "@/lib/rate-limit";

// Primer paso de "¿Olvidaste tu PIN?": comprueba el código enviado al correo
// SIN consumirlo, para no pedir el PIN nuevo hasta que sea correcto. El segundo
// paso (`confirm`) lo consume y escribe el PIN.
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return Response.json({ error: "No autorizado" }, { status: 401 });
  }

  const limited = await checkRateLimitDb(
    `pin-reset-verify:${session.user.id}`,
    10,
    60_000
  );
  if (!limited.ok) return rateLimitResponse(limited.retryAfter);

  const { id } = await context.params;

  let code: string;
  try {
    const body = (await request.json()) as { code?: unknown };
    code = typeof body.code === "string" ? body.code : "";
  } catch {
    return Response.json({ error: "Body JSON inválido" }, { status: 400 });
  }

  const { found } = await getProfilePinHashById(session.user.id, id);
  if (!found) {
    return Response.json({ error: "invalid_profile" }, { status: 400 });
  }

  const ok = await checkPinResetCode(session.user.id, code);
  if (!ok) {
    return Response.json({ error: "code_invalid" }, { status: 403 });
  }

  return Response.json({ ok: true });
}
