import { count, desc, eq } from "drizzle-orm";
import { headers } from "next/headers";
import {
  fetchManifest,
  type ManifestResult,
  normalizeBaseUrl,
} from "@/lib/addons/manifest";
import { auth } from "@/lib/auth";
import { oneVidAddon } from "@/lib/auth-schema";
import { db } from "@/lib/db";
import { checkRateLimitDb } from "@/lib/rate-limit-db";
import { rateLimitResponse } from "@/lib/rate-limit";
import { isSafeFetchUrl, safeFetch } from "@/utils/ssrf-guard";

export const runtime = "nodejs";

const MAX_ADDONS_PER_USER = 20;

interface CreatePayload {
  baseUrl?: unknown;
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
      catalogs: oneVidAddon.catalogs,
      createdAt: oneVidAddon.createdAt,
    })
    .from(oneVidAddon)
    .where(eq(oneVidAddon.userId, session.user.id))
    .orderBy(desc(oneVidAddon.createdAt));

  return Response.json({
    items: rows.map((row) => ({ ...row, catalogs: row.catalogs ?? [] })),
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
    return Response.json(
      { error: "`baseUrl` es obligatorio" },
      { status: 400 }
    );
  }

  const safety = isSafeFetchUrl(baseUrl);
  if (!safety.ok) {
    return Response.json({ error: safety.reason }, { status: 400 });
  }

  const [{ value: existingCount }] = await db
    .select({ value: count() })
    .from(oneVidAddon)
    .where(eq(oneVidAddon.userId, session.user.id));

  if (existingCount >= MAX_ADDONS_PER_USER) {
    return Response.json(
      { error: `Límite de ${MAX_ADDONS_PER_USER} complementos alcanzado` },
      { status: 400 }
    );
  }

  let metadata: ManifestResult;
  try {
    metadata = await fetchManifest(safeFetch, baseUrl);
  } catch (error) {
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
    return Response.json(
      { error: "No se pudo guardar el complemento" },
      { status: 500 }
    );
  }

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
        createdAt: now,
      },
    },
    { status: 201 }
  );
}
