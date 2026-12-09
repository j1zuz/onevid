import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import DetailLoading from "@/app/home/detail/[type]/[id]/loading";
import { MovieDetailPage } from "@/components/explore-movie-dialog";
import { DetailScrollContainer } from "@/components/stream/detail-scroll-container";
import { OneVidHeader } from "@/components/stream/onevid-header";
import {
  ACTIVE_PROFILE_COOKIE,
  OneVidProfileProvider,
} from "@/components/stream/onevid-profile-context";
import { parseAddonMediaId } from "@/lib/addon-media";
import { auth } from "@/lib/auth";
import { oneVidProfile } from "@/lib/auth-schema";
import { db } from "@/lib/db";
import { profileSessionVerified } from "@/lib/onevid-profile";
import { PROFILE_TOKEN_COOKIE } from "@/lib/profile-token";
import { getTmdbReadToken } from "@/lib/onevid-tmdb";
import { getServerT } from "@/lib/server-t";
import {
  fetchMovieDetail,
  fetchTvDetail,
  getTmdbLocale,
  isKidsSafeMedia,
  isTmdbReleasedDate,
  type MediaMeta,
} from "@/lib/tmdb";

type Params = Promise<{
  type: string;
  id: string;
}>;

type CatalogType = "movie" | "series";

export async function generateMetadata(_props: {
  params: Params;
}): Promise<Metadata> {
  return { title: "Detalle" };
}

/**
 * Thin shell: only does auth + redirect (fast — reads a cookie/JWT).
 * The TMDB fetch lives in <StreamDetailContent> inside <Suspense> so
 * Next.js can prefetch the loading.tsx shell on <Link> hover.
 */
export default function StreamDetailPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<{ season?: string }>;
}) {
  return (
    <Suspense fallback={<DetailLoading />}>
      <StreamDetailContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function StreamDetailContent({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<{ season?: string }>;
}) {
  const session = await auth.api.getSession({ headers: await headers() });
  const userId = session?.user?.id ?? null;
  const isGuest = !userId;

  const { type: typeParam, id: rawId } = await params;
  const { season: seasonParam } = await searchParams;
  const initialSeason = Number(seasonParam) > 0 ? Number(seasonParam) : undefined;
  const id = decodeURIComponent(rawId);
  const { locale: appLocale } = await getServerT();
  const tmdbLocale = getTmdbLocale(appLocale);

  const contentType: CatalogType = typeParam === "series" ? "series" : "movie";

  // Los items de catálogos de addons con ids propios no tienen metadatos TMDB: se
  // reproducen directamente, sin pasar por la página de detalle.
  if (parseAddonMediaId(contentType === "series" ? id.split(":")[0] : id)) {
    redirect(`/home/player/${contentType}/${encodeURIComponent(id)}`);
  }

  const profileRows = userId
    ? await db
        .select({
          id: oneVidProfile.id,
          name: oneVidProfile.name,
          avatar: oneVidProfile.avatar,
          isKids: oneVidProfile.isKids,
          pinHash: oneVidProfile.pinHash,
          language: oneVidProfile.language,
        })
        .from(oneVidProfile)
        .where(eq(oneVidProfile.userId, userId))
        .orderBy(oneVidProfile.createdAt)
    : [];

  const detailCookies = await cookies();
  const activeProfileId =
    detailCookies.get(ACTIVE_PROFILE_COOKIE)?.value ?? null;
  const activeProfileRow =
    profileRows.find((profile) => profile.id === activeProfileId) ??
    profileRows[0] ??
    null;
  const kids = activeProfileRow?.isKids === true;

  const tmdbToken = getTmdbReadToken();

  if (!tmdbToken) {
    redirect("/home");
  }
  const baseId = contentType === "series" ? id.split(":")[0] : id;

  let meta: MediaMeta | null = null;
  try {
    meta =
      contentType === "movie"
        ? await fetchMovieDetail(tmdbToken, baseId, tmdbLocale)
        : await fetchTvDetail(tmdbToken, baseId, tmdbLocale);
  } catch (error) {
    console.error("Failed to fetch movie detail:", error);
  }

  if (!meta) {
    redirect("/home");
  }

  // Un título anunciado con fecha futura no está disponible todavía: no
  // exponemos su detalle aunque alguien entre por un link directo.
  if (meta.releaseDate && !isTmdbReleasedDate(meta.releaseDate)) {
    notFound();
  }
  // Un perfil infantil no puede abrir por URL directa un título fuera de la
  // allowlist de géneros (Animation/Family/Kids).
  if (kids && !isKidsSafeMedia(meta)) {
    notFound();
  }

  // Verificación derivada del token firmado (HttpOnly), no de la cookie de UI:
  // si el token caducó o el PIN cambió, el gate tiene que volver a pedir el PIN.
  const verifiedProfileId =
    userId &&
    activeProfileRow &&
    profileSessionVerified(
      detailCookies.get(PROFILE_TOKEN_COOKIE)?.value ?? null,
      userId,
      activeProfileRow
    )
      ? activeProfileRow.id
      : null;
  // El provider de abajo sigue usando activeProfileId; el cookieStore local ya
  // no hace falta.

  return (
    <main className="mx-auto flex h-dvh w-full max-w-7xl flex-1 flex-col overflow-hidden border-border border-x border-solid bg-background px-4 pt-0 pb-6 md:px-6">
      <OneVidProfileProvider
        initialActiveProfileId={activeProfileId}
        initialProfiles={profileRows.map(({ pinHash, ...profile }) => ({
          ...profile,
          hasPin: Boolean(pinHash),
        }))}
        initialVerifiedProfileId={verifiedProfileId}
      >
        <div className="flex h-full min-h-0 flex-1 flex-col">
          <OneVidHeader
            addons={[]}
            debrid={{ hasTorbox: false, hasRealDebrid: false, provider: "torbox" }}
            discoverRows={[]}
            feedConfigured={false}
            feedRows={[]}
            isGuest={isGuest}
            setupCompleted={true}
          />
          <DetailScrollContainer>
            <MovieDetailPage
              initialSeason={initialSeason}
              isGuest={isGuest}
              movie={meta}
            />
          </DetailScrollContainer>
        </div>
      </OneVidProfileProvider>
    </main>
  );
}
