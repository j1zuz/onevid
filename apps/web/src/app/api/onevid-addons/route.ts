import { count, desc, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { type CapabilityName, hasCapability } from "@j1zuz/onevid-sdk";
import { summarizeAddonAuth } from "@/lib/addons/auth";
import {
  AddonManifestError,
  type AddonManifestErrorReason,
  fetchManifest,
  type InstalledManifest,
  normalizeBaseUrl,
} from "@/lib/addons/manifest";
import { auth } from "@/lib/auth";
import { oneVidAddon } from "@/lib/auth-schema";
import { db } from "@/lib/db";
import { posthogServerCapture } from "@/lib/posthog-server";
import { checkRateLimitDb } from "@/lib/rate-limit-db";
import { rateLimitResponse } from "@/lib/rate-limit";
import { isSafeFetchUrl, safeFetch } from "@/utils/ssrf-guard";

export const runtime = "nodejs";

const MAX_ADDONS_PER_USER = 20;

const CAPABILITY_NAMES: CapabilityName[] = [
  "catalogs",
  "events",
  "live",
  "streams",
  "subtitles",
];

type InstallFailureReason =
  | AddonManifestErrorReason
  | "db_error"
  | "invalid_url"
  | "limit_reached";

interface CreatePayload {
  baseUrl?: unknown;
}

// Los eventos no llevan la URL ni el nombre del addon: solo el protocolo, las
// capacidades y un motivo de fallo de una lista fija.
function captureInstallFailed(userId: string, reason: InstallFailureReason) {
  posthogServerCapture({
    event: "onevid_addon_install_failed",
    distinctId: userId,
    properties: { reason },
  }).catch(() => {
    /* ignore */
  });
}

function captureInstalled(userId: string, metadata: InstalledManifest) {
  const { capabilities } = metadata;
  const protocols: string[] = [];
  const capabilityNames: string[] = [];
  if (capabilities) {
    protocols.push("onevid");
    capabilityNames.push(
      ...CAPABILITY_NAMES.filter((name) => hasCapability({ capabilities }, name))
    );
  } else {
    // Los catálogos de estos addons siempre usan el formato Stremio.
    if (metadata.supportsStreams) {
      protocols.push("legacy");
    }
    if (metadata.supportsStremioStreams || metadata.catalogs.length > 0) {
      protocols.push("stremio");
    }
    if (metadata.catalogs.length > 0) {
      capabilityNames.push("catalogs");
    }
    if (metadata.supportsStreams || metadata.supportsStremioStreams) {
      capabilityNames.push("streams");
    }
  }

  posthogServerCapture({
    event: "onevid_addon_installed",
    distinctId: userId,
    properties: {
      capability_names: capabilityNames,
      catalog_count: metadata.catalogs.length,
      protocols,
    },
  }).catch(() => {
    /* ignore */
  });
}

function buildId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function GET() {
  const session = await auth.api.getSession({ headers: await headers() });

  if (!session) {
    return Response.json({ error: "No autorizado" }, { status: 401 });
  }

  const rows = await db
    .select({
      id: oneVidAddon.id,
      baseUrl: oneVidAddon.baseUrl,
      manifestId: oneVidAddon.manifestId,
      manifestName: oneVidAddon.manifestName,
      manifestVersion: oneVidAddon.manifestVersion,
      manifestDescription: oneVidAddon.manifestDescription,
      supportsStreams: oneVidAddon.supportsStreams,
      supportsStremioStreams: oneVidAddon.supportsStremioStreams,
      supportsOnevid: oneVidAddon.supportsOnevid,
      catalogs: oneVidAddon.catalogs,
      createdAt: oneVidAddon.createdAt,
      authToken: oneVidAddon.authToken,
      manifestAuth: oneVidAddon.manifestAuth,
    })
    .from(oneVidAddon)
    .where(eq(oneVidAddon.userId, session.user.id))
    .orderBy(desc(oneVidAddon.createdAt));

  return Response.json({
    // El token cifrado no sale del servidor: el cliente solo ve `hasToken`.
    items: rows.map(({ authToken, manifestAuth, ...row }) => ({
      ...row,
      ...summarizeAddonAuth({ authToken, manifestAuth }),
      catalogs: row.catalogs ?? [],
    })),
  });
}

export async function POST(request: Request) {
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

  let payload: CreatePayload;
  try {
    payload = (await request.json()) as CreatePayload;
  } catch {
    return Response.json({ error: "Body JSON inválido" }, { status: 400 });
  }

  const rawBaseUrl = typeof payload.baseUrl === "string" ? payload.baseUrl : "";
  const baseUrl = normalizeBaseUrl(rawBaseUrl);

  if (!baseUrl) {
    captureInstallFailed(session.user.id, "invalid_url");
    return Response.json(
      { error: "`baseUrl` es obligatorio" },
      { status: 400 }
    );
  }

  const safety = isSafeFetchUrl(baseUrl);
  if (!safety.ok) {
    captureInstallFailed(session.user.id, "invalid_url");
    return Response.json({ error: safety.reason }, { status: 400 });
  }

  const [{ value: existingCount }] = await db
    .select({ value: count() })
    .from(oneVidAddon)
    .where(eq(oneVidAddon.userId, session.user.id));

  if (existingCount >= MAX_ADDONS_PER_USER) {
    captureInstallFailed(session.user.id, "limit_reached");
    return Response.json(
      { error: `Límite de ${MAX_ADDONS_PER_USER} complementos alcanzado` },
      { status: 400 }
    );
  }

  let metadata: InstalledManifest;
  try {
    metadata = await fetchManifest(safeFetch, baseUrl);
  } catch (error) {
    // Un error que no es del manifest viene de la red (tiempo agotado,
    // destino bloqueado, respuesta demasiado grande).
    captureInstallFailed(
      session.user.id,
      error instanceof AddonManifestError ? error.reason : "manifest_unreachable"
    );
    const message =
      error instanceof Error
        ? error.message
        : "No se pudo procesar el manifest";
    return Response.json({ error: message }, { status: 400 });
  }

  const id = buildId();
  const now = new Date();

  try {
    await db.insert(oneVidAddon).values({
      id,
      userId: session.user.id,
      baseUrl: metadata.baseUrl,
      manifestId: metadata.manifestId,
      manifestName: metadata.manifestName,
      manifestVersion: metadata.manifestVersion,
      manifestDescription: metadata.manifestDescription,
      supportsStreams: metadata.supportsStreams,
      supportsStremioStreams: metadata.supportsStremioStreams,
      supportsOnevid: metadata.supportsOnevid,
      capabilities: metadata.capabilities,
      manifestAuth: metadata.auth,
      manifestTtlSeconds: metadata.manifestTtlSeconds,
      catalogs: metadata.catalogs,
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    // Sin esto, un error de DB (p. ej. una columna nueva del schema que
    // todavía no corrió su `drizzle-kit push` contra esta base) tumbaba la
    // ruta sin JSON de respuesta, y el cliente caía al mensaje genérico
    // "Error al añadir el complemento" sin ninguna pista de la causa real.
    // El detalle queda en el log del servidor: nunca se devuelve al cliente.
    console.error("Addon insert failed:", error);
    captureInstallFailed(session.user.id, "db_error");
    return Response.json(
      { error: "No se pudo guardar el complemento" },
      { status: 500 }
    );
  }

  captureInstalled(session.user.id, metadata);

  return Response.json(
    {
      item: {
        id,
        baseUrl: metadata.baseUrl,
        catalogs: metadata.catalogs,
        manifestId: metadata.manifestId,
        manifestName: metadata.manifestName,
        manifestVersion: metadata.manifestVersion,
        manifestDescription: metadata.manifestDescription,
        supportsStreams: metadata.supportsStreams,
        supportsStremioStreams: metadata.supportsStremioStreams,
        supportsOnevid: metadata.supportsOnevid,
        createdAt: now,
        ...summarizeAddonAuth({
          authToken: null,
          manifestAuth: metadata.auth,
        }),
      },
    },
    { status: 201 }
  );
}
