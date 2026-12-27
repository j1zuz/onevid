import { Skeleton } from "@workspace/ui/components/skeleton";

export const LIBRARY_GRID_CLASS =
  "onevid-grid-5 grid grid-cols-2 gap-4 sm:grid-cols-4";
export const LIBRARY_VIEW_ALL_GRID_CLASS =
  "onevid-grid-5 grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4";
export const LIBRARY_PREVIEW_SKELETON_COUNT = 8;

/**
 * Tarjeta de biblioteca en carga: mismo marco, borde y medidas que
 * `PosterCard` horizontal (favoritos / ver después), con las dos líneas de
 * título debajo. El marco replica el borde de las cards del hero.
 */
export function LibraryCardSkeleton() {
  return (
    <div className="min-w-0">
      <div className="relative aspect-video w-full rounded-(--radius) border border-border/70 bg-muted/40 p-1">
        <Skeleton className="h-full w-full rounded-[calc(var(--radius)-4px)]" />
      </div>
      <div className="space-y-1 px-1 pt-2 pb-1 text-center">
        <Skeleton className="mx-auto h-3.5 w-4/5 rounded-sm" />
        <Skeleton className="mx-auto h-3.5 w-1/2 rounded-sm" />
      </div>
    </div>
  );
}

export function LibraryGridSkeleton({
  count = LIBRARY_PREVIEW_SKELETON_COUNT,
}: {
  count?: number;
}) {
  return (
    <div aria-hidden="true" className={LIBRARY_GRID_CLASS}>
      {Array.from({ length: count }, (_, index) => (
        <LibraryCardSkeleton key={index} />
      ))}
    </div>
  );
}

export function LibraryViewAllSkeleton() {
  return (
    <div aria-hidden="true" className={LIBRARY_VIEW_ALL_GRID_CLASS}>
      {Array.from({ length: 8 }, (_, index) => (
        <LibraryCardSkeleton key={index} />
      ))}
    </div>
  );
}
