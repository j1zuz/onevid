import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import {
  getPrimaryProfilePinHash,
} from "@/lib/onevid-profile";
import { sendPinResetCode } from "@/lib/pin-reset-email";
import { checkRateLimitDb } from "@/lib/rate-limit-db";
import { rateLimitResponse } from "@/lib/rate-limit";

// Emails a one-time code to the account owner to reset the primary profile PIN.
export async function POST() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return Response.json({ error: "No autorizado" }, { status: 401 });
  }

  // Un endpoint autenticado que manda email no puede ser un grifo gratis.
  const limited = await checkRateLimitDb(
    `pin-reset-request:${session.user.id}`,
    3,
    60 * 60 * 1000
  );
  if (!limited.ok) return rateLimitResponse(limited.retryAfter);

  const email = session.user.email;
  if (!email) {
    return Response.json({ error: "no_email" }, { status: 400 });
  }

  // Nothing to reset unless the primary profile is actually locked.
  const hash = await getPrimaryProfilePinHash(session.user.id);
  if (!hash) {
    return Response.json({ error: "no_pin" }, { status: 400 });
  }

  const { sent, devCode } = await sendPinResetCode(session.user.id, email);
  if (!sent) {
    return Response.json({ error: "email_failed" }, { status: 502 });
  }

  return Response.json(devCode ? { ok: true, devCode } : { ok: true });
}
