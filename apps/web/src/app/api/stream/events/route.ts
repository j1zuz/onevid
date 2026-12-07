import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { after } from "next/server";
import { onevidAddonCan } from "@/lib/addons/onevid";
import {
  parsePlaybackEventsInput,
  sendOnevidEvents,
} from "@/lib/addons/onevid-events";
import { auth } from "@/lib/auth";
import { oneVidAddon } from "@/lib/auth-schema";
import { db } from "@/lib/db";
import { posthogServerCapture } from "@/lib/posthog-server";
import { rateLimitResponse } from "@/lib/rate-limit";
import { checkRateLimitDb } from "@/lib/rate-limit-db";
import { safeFetch } from "@/utils/ssrf-guard";

export const runtime = "nodejs";

/**
 * Recibe del reproductor los eventos de una fuente (`started`, `failed`,
 * `played`) y los pasa al addon Onevid que la dio. El addon recibe solo el
 * `id` de su stream, el tipo y la hora: ni token, ni usuario, ni la IP del
 * cliente.
 */
export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = session.user.id;

  const limited = await checkRateLimitDb(
    `stream-events:${userId}`,
    60,
    60_000
  );
  if (!limited.ok) return rateLimitResponse(limited.retryAfter);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request body" }, { status: 400 });
  }
  const input = parsePlaybackEventsInput(body);
  if (!input) {
    return Response.json({ error: "Invalid events" }, { status: 400 });
  }

  const [addon] = await db
    .select({
      baseUrl: oneVidAddon.baseUrl,
      capabilities: oneVidAddon.capabilities,
      supportsOnevid: oneVidAddon.supportsOnevid,
    })
    .from(oneVidAddon)
    .where(
      and(eq(oneVidAddon.id, input.addonId), eq(oneVidAddon.userId, userId))
    )
    .limit(1);
  if (
    !(addon?.supportsOnevid && onevidAddonCan(addon.capabilities, "events"))
  ) {
    return Response.json({ error: "Addon not found" }, { status: 404 });
  }

  // Después de la respuesta: el reproductor no espera al addon.
  after(async () => {
    const ok = await sendOnevidEvents(safeFetch, addon, input.events);
    // Sin URL, sin nombre del addon y sin el id del stream.
    await posthogServerCapture({
      event: "onevid_addon_events_sent",
      distinctId: userId,
      properties: {
        event_count: input.events.length,
        event_types: [...new Set(input.events.map((event) => event.type))].sort(),
        ok,
      },
    });
  });

  return Response.json({ accepted: input.events.length }, { status: 202 });
}
