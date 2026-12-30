import { headers } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  listProfileSaved,
  listProfileSavedLive,
  refreshStaleSavedMetadata,
  resolveActiveProfile,
} from "@/lib/onevid-profile";
import { readProfileToken } from "@/lib/profile-token";

export async function GET(request: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const type = request.nextUrl.searchParams.get("type")?.trim().toLowerCase();
  if (type !== "movie" && type !== "series" && type !== "live") {
    return NextResponse.json({ error: "type inválido" }, { status: 400 });
  }

  const profileId = request.headers.get("x-profile-id");
  const resolved = await resolveActiveProfile(session.user.id, profileId, readProfileToken(request));
  if (resolved.status === "no_profile") {
    return NextResponse.json({ error: "no_profile" }, { status: 409 });
  }
  if (resolved.status === "invalid_profile") {
    return NextResponse.json({ error: "invalid_profile" }, { status: 400 });
  }
  if (resolved.status === "pin_required") {
    return NextResponse.json({ error: "pin_required" }, { status: 403 });
  }

  if (type === "live") {
    const results = await listProfileSavedLive(
      resolved.profile.id,
      "watchlist"
    );
    return NextResponse.json({ results });
  }

  // Metadata de TMDB caducada (>6 meses): se relee antes de listar.
  await refreshStaleSavedMetadata(resolved.profile.id, type);
  const results = await listProfileSaved(
    resolved.profile.id,
    "watchlist",
    type
  );
  return NextResponse.json({ results });
}
