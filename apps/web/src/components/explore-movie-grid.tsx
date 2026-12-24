"use client";

import {
  FluidHoverItem,
  FluidHoverList,
} from "@/components/stream/fluid-hover-list";
import {
  PosterCard,
  VIEW_ALL_GRID_CLASS,
} from "@/components/stream/poster-card";
import type { MediaMeta } from "@/lib/tmdb";

interface ExploreMovieGridProps {
  posters: MediaMeta[];
  topTen?: boolean;
  topTenRanks?: Record<string, number>;
}

/** Grilla de la vista "Ver todo" de una fila del catálogo: mismas tarjetas
 * horizontales que su fila de origen en /home. */
export function ExploreMovieGrid({
  posters,
  topTen = false,
  topTenRanks = {},
}: ExploreMovieGridProps) {
  return (
    <div className="flex flex-col gap-8 px-2">
      <FluidHoverList
        as="section"
        axis="xy"
        className={VIEW_ALL_GRID_CLASS}
        data-dpad-poster-grid
        highlightClassName="rounded-(--radius)"
      >
        {posters.map((item, index) => (
          <FluidHoverItem
            index={index}
            key={`${item.type}-${item.id}`}
          >
            <PosterCard
              item={item}
              orientation="horizontal"
              rank={
                topTen ? topTenRanks[`${item.type}-${item.id}`] : undefined
              }
            />
          </FluidHoverItem>
        ))}
      </FluidHoverList>
    </div>
  );
}
