import { Skeleton } from "@workspace/ui/components/skeleton";
import { CalendarDaysIcon } from "lucide-react";

const SLOT_COUNT = 6;
const ROW_COUNT = 10;

// Bloques de programación de ejemplo por fila, en tramos de 30 min sobre las
// 3 horas visibles. Solo dan la textura de la guía real (tarjetas de distintos
// anchos) sin inventar datos: los huecos siguen siendo un skeleton.
const PROGRAMME_SLOTS: ReadonlyArray<
  ReadonlyArray<readonly [start: number, span: number]>
> = [
  [
    [0, 2],
    [2, 1],
    [3, 3],
  ],
  [
    [0, 1],
    [1, 2],
    [3, 2],
    [5, 1],
  ],
  [
    [0, 3],
    [3, 2],
    [5, 1],
  ],
  [
    [0, 2],
    [2, 3],
    [5, 1],
  ],
  [
    [0, 1],
    [1, 3],
    [4, 2],
  ],
];

/**
 * Tarjetas de programa en carga para una fila de la guía. Comparten medidas
 * con los botones de programa reales (`h-15`, `rounded-md`, borde y 12 px de
 * margen superior) para que al llegar los datos no salte el layout.
 */
export function GuideProgrammeSkeletons({
  rowIndex = 0,
}: {
  rowIndex?: number;
}) {
  const slots = PROGRAMME_SLOTS[rowIndex % PROGRAMME_SLOTS.length];
  return (
    <>
      {slots.map(([start, span], index) => (
        <div
          className="absolute h-15 min-w-0 rounded-md border border-border bg-card px-2 py-2"
          key={`${start}:${span}:${index}`}
          style={{
            left: `calc(${(start / SLOT_COUNT) * 100}% + 2px)`,
            top: 12,
            width: `max(0px, calc(${(span / SLOT_COUNT) * 100}% - 4px))`,
          }}
        >
          <Skeleton className="h-3 w-4/5 rounded-sm" />
          <Skeleton className="mt-2 h-2.5 w-1/2 rounded-sm" />
        </div>
      ))}
    </>
  );
}

interface LiveTvGuideSkeletonProps {
  channelLabel: string;
  statusLabel: string;
  titleLabel: string;
}

/**
 * Skeleton completo de la Guía de Live TV: replica la barra superior, la
 * cabecera de horarios, la columna fija de canales, la rejilla de 3 horas y
 * el pie de paginación con los mismos bordes y radios que la guía real.
 */
export function LiveTvGuideSkeleton({
  channelLabel,
  statusLabel,
  titleLabel,
}: LiveTvGuideSkeletonProps) {
  return (
    <div
      aria-busy="true"
      className="min-w-0 max-w-full overflow-hidden rounded-(--radius) border border-border/70 bg-card text-card-foreground"
      role="status"
    >
      <span className="sr-only">{statusLabel}</span>
      <div aria-hidden="true">
        <div className="flex flex-col gap-2 border-b border-border p-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:p-3">
          <h2 className="flex shrink-0 items-center gap-2 text-sm font-semibold">
            <CalendarDaysIcon className="size-4 text-muted-foreground" />
            {titleLabel}
          </h2>
          <div className="flex min-w-0 items-center gap-2">
            <Skeleton className="h-8 w-20 rounded-full" />
            <Skeleton className="h-8 w-36 rounded-full" />
            <Skeleton className="size-8 rounded-md" />
            <Skeleton className="h-8 w-14 rounded-md" />
            <Skeleton className="size-8 rounded-md" />
            <Skeleton className="size-8 rounded-md" />
          </div>
        </div>

        <div className="h-[min(65vh,36rem)] w-full min-w-0 [--channel-width:150px] sm:[--channel-width:180px]">
          <div className="relative h-full w-full overflow-hidden">
            <div className="relative w-[calc(var(--channel-width)+960px)] min-w-full pb-3">
              <div className="sticky top-0 z-30 flex h-12 border-b border-border bg-muted">
                <div className="sticky left-0 z-40 flex w-(--channel-width) shrink-0 items-center gap-1 overflow-hidden border-r border-border bg-muted px-2 text-xs font-semibold">
                  <span>{channelLabel}</span>
                  <Skeleton className="ml-auto h-4 w-12 shrink-0 rounded-full" />
                </div>
                <div className="relative min-w-0 flex-1">
                  {Array.from({ length: SLOT_COUNT }, (_, index) => (
                    <div
                      className={`absolute inset-y-0 px-2 py-1${index === 0 ? "" : " border-l border-border"}`}
                      key={index}
                      style={{
                        left: `${(index / SLOT_COUNT) * 100}%`,
                        width: `${100 / SLOT_COUNT}%`,
                      }}
                    >
                      <Skeleton className="h-3 w-12 rounded-sm" />
                      <Skeleton className="mt-1 h-2.5 w-16 rounded-sm" />
                    </div>
                  ))}
                </div>
              </div>

              {Array.from({ length: ROW_COUNT }, (_, rowIndex) => (
                <div
                  className="flex border-b border-border"
                  key={rowIndex}
                  style={{ height: 84 }}
                >
                  <div className="sticky left-0 z-20 flex w-(--channel-width) shrink-0 items-center border-r border-border bg-card">
                    <div className="flex h-full min-w-0 flex-1 items-center justify-center">
                      <Skeleton className="h-full w-full rounded-md border border-border/70" />
                    </div>
                    <div className="flex w-8 shrink-0 flex-col items-center justify-center gap-1.5">
                      <Skeleton className="size-4 rounded-sm" />
                      <Skeleton className="size-4 rounded-sm" />
                    </div>
                  </div>
                  <div className="relative min-w-0 flex-1 bg-muted/20">
                    <div className="pointer-events-none absolute inset-0 flex">
                      {Array.from({ length: SLOT_COUNT }, (_, col) => (
                        <div
                          className={`h-full flex-1${col === 0 ? "" : " border-l border-border/60"}`}
                          key={col}
                        />
                      ))}
                    </div>
                    <GuideProgrammeSkeletons rowIndex={rowIndex} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <nav className="flex items-center justify-between gap-2 border-t border-border p-3">
          <Skeleton className="h-8 w-24 rounded-md" />
          <div className="flex flex-col items-center gap-1">
            <Skeleton className="h-3 w-10 rounded-sm" />
            <Skeleton className="h-2.5 w-16 rounded-sm" />
          </div>
          <Skeleton className="h-8 w-24 rounded-md" />
        </nav>
      </div>
    </div>
  );
}
