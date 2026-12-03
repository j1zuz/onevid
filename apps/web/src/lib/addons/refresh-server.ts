import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { after } from "next/server";
import { oneVidAddon } from "@/lib/auth-schema";
import { db } from "@/lib/db";
import { posthogServerCapture } from "@/lib/posthog-server";
import { safeFetch } from "@/utils/ssrf-guard";
import {
  manifestIsStale,
  type RefreshableAddon,
  refreshOnevidManifest,
} from "./refresh";

// Un usuario tiene como máximo 20 addons. Este límite evita muchas lecturas
// a la vez después de una sola respuesta.
const MAX_REFRESH_PER_REQUEST = 5;

async function refreshOne(
  userId: string,
  addon: RefreshableAddon & { id: string }
) {
  const now = new Date();
  // Reserva la lectura: la marca cambia solo si aún tiene el valor que se
  // leyó. Si otra petición ya la cambió, no se llama al addon dos veces. La
  // marca queda aunque el addon falle, así que el intento siguiente espera un
  // tiempo de vida completo.
  const claimed = await db
    .update(oneVidAddon)
    .set({ manifestCheckedAt: now })
    .where(
      and(
        eq(oneVidAddon.id, addon.id),
        addon.manifestCheckedAt
          ? eq(oneVidAddon.manifestCheckedAt, addon.manifestCheckedAt)
          : isNull(oneVidAddon.manifestCheckedAt)
      )
    )
    .returning({ id: oneVidAddon.id });
  if (claimed.length === 0) {
    return;
  }

  const refresh = await refreshOnevidManifest(safeFetch, addon);
  if (refresh) {
    await db
      .update(oneVidAddon)
      .set({ ...refresh, updatedAt: now })
      .where(eq(oneVidAddon.id, addon.id));
  }
  // Sin URL ni nombre del addon: solo el resultado.
  await posthogServerCapture({
    event: "onevid_addon_manifest_refreshed",
    distinctId: userId,
    properties: { ok: refresh !== null },
  });
}

/**
 * Programa, para después de la respuesta, la lectura de los manifests Onevid
 * del usuario que ya pasaron su tiempo de vida. No bloquea ni hace fallar la
 * petición que la llama.
 */
export function scheduleManifestRefresh(userId: string): void {
  after(async () => {
    try {
      const addons = await db
        .select({
          baseUrl: oneVidAddon.baseUrl,
          createdAt: oneVidAddon.createdAt,
          id: oneVidAddon.id,
          manifestCheckedAt: oneVidAddon.manifestCheckedAt,
          manifestId: oneVidAddon.manifestId,
          manifestTtlSeconds: oneVidAddon.manifestTtlSeconds,
        })
        .from(oneVidAddon)
        .where(
          and(
            eq(oneVidAddon.userId, userId),
            eq(oneVidAddon.supportsOnevid, true)
          )
        );
      const stale = addons
        .filter((addon) => manifestIsStale(addon))
        .slice(0, MAX_REFRESH_PER_REQUEST);
      await Promise.allSettled(
        stale.map((addon) => refreshOne(userId, addon))
      );
    } catch {
      /* la lectura se intenta de nuevo en la petición siguiente */
    }
  });
}
