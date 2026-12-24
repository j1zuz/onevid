"use client";

import { buttonVariants } from "@workspace/ui/components/button";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { cn } from "@workspace/ui/lib/utils";
import { TransitionLink } from "glimm/next";
import { TvIcon } from "lucide-react";
import { useEffect, useState } from "react";
import type { LiveTvChannel } from "@/lib/live-tv";
import { useTranslation } from "@/lib/onevid-i18n-context";
import type { FeedSection } from "@/lib/onevid-feed-sections";
import {
  POSTER_ROW_CLASS,
  POSTER_ROW_ITEM_CLASS,
} from "@/lib/poster-row-classes";
import {
  FluidHoverItem,
  FluidHoverList,
} from "./fluid-hover-list";

const LIVE_ROW_CHANNEL_LIMIT = 4;

function safeLogo(logo?: string): string | undefined {
  try {
    const url = new URL(logo ?? "");
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

function ChannelCard({
  channel,
  sourceId,
}: {
  channel: LiveTvChannel;
  sourceId?: string;
}) {
  const logo = safeLogo(channel.logo);
  const query = new URLSearchParams({
    surface: "live",
    source: sourceId ?? "",
    channel: channel.id,
  });
  if (channel.group) query.set("group", channel.group);
  const href = `/home?${query.toString()}`;
  return (
    <TransitionLink
      className="group/channel block w-full text-left outline-none"
      data-dpad-focusable
      href={href}
    >
      <span className="relative block aspect-video w-full rounded-(--radius) border border-border/70 bg-muted/40 p-1 transition-[border-color,box-shadow,filter] duration-200 group-hover/channel:border-primary group-focus-visible/channel:border-primary">
        <span className="flex h-full w-full items-center justify-center overflow-hidden rounded-[calc(var(--radius)-4px)] border border-border/60 bg-card">
          {logo ? (
            // Provider logos are remote and must not pass through the image optimizer.
            // biome-ignore lint/performance/noImgElement: provider logos are remote and bypass the Next.js image optimizer.
            <img
              alt=""
              className="size-full object-contain p-2"
              height={90}
              loading="lazy"
              referrerPolicy="no-referrer"
              src={logo}
              width={160}
            />
          ) : (
            <TvIcon aria-hidden="true" className="size-6 text-muted-foreground" />
          )}
        </span>
      </span>
      <span className="block space-y-1 px-1 pt-2 pb-1 text-center">
        <span className="line-clamp-2 font-medium text-sm leading-tight md:text-base">
          {channel.name}
        </span>
      </span>
    </TransitionLink>
  );
}

/** Carrusel de canales de Live TV para las filas del feed de Inicio/Descubrir. */
export function LiveTvFeedRow({ section }: { section: FeedSection }) {
  const { t: rawT } = useTranslation();
  const t = (key: string) => rawT(key as never) as unknown as string;
  const [channels, setChannels] = useState<LiveTvChannel[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const sourceId = section.liveSourceId;
    if (!sourceId) {
      setFailed(true);
      return;
    }
    const group = section.liveGroup;
    const controller = new AbortController();
    let active = true;
    // El catálogo de canales de un Xtream grande puede tardar: no dejamos la
    // fila en skeleton para siempre si el servidor no responde.
    const timeout = window.setTimeout(() => controller.abort(), 45_000);
    setChannels(null);
    setFailed(false);
    const query = new URLSearchParams({ sourceId });
    if (group) query.set("group", group);
    query.set("limit", String(LIVE_ROW_CHANNEL_LIMIT));
    fetch(`/api/onevid-live-tv/channels?${query.toString()}`, {
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    })
      .then((response) => {
        if (!response.ok) throw new Error("Live TV unavailable");
        return response.json() as Promise<{ channels?: LiveTvChannel[] }>;
      })
      .then((data: { channels?: LiveTvChannel[] }) => {
        if (!active) return;
        if (!Array.isArray(data.channels)) {
          setFailed(true);
          return;
        }
        setChannels(data.channels.slice(0, LIVE_ROW_CHANNEL_LIMIT));
      })
      .catch(() => {
        // `active` es false solo cuando el efecto se limpió (unmount/cambio de
        // fila): eso no es un fallo visible. Timeout o error real sí.
        if (active) setFailed(true);
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [section.liveGroup, section.liveSourceId]);

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-semibold text-lg md:text-xl">{section.title}</h2>
        {section.href ? (
          <TransitionLink
            className={cn(
              buttonVariants({ size: "xs" }),
              "btn-primary shrink-0",
            )}
            data-dpad-focusable
            href={section.href}
          >
            {t("Ver todo")}
          </TransitionLink>
        ) : null}
      </div>

      {failed ? (
        <p className="px-1 text-muted-foreground text-sm">
          {t("No se pudieron cargar los canales de Live TV.")}
        </p>
      ) : channels === null ? (
        <div className={POSTER_ROW_CLASS}>
          {Array.from({ length: 4 }, (_, index) => (
            <div className={POSTER_ROW_ITEM_CLASS} key={index}>
              <div className="space-y-1.5">
                <Skeleton className="aspect-video w-full rounded-(--radius)" />
                <Skeleton className="mx-auto h-4 w-3/4 rounded-md" />
              </div>
            </div>
          ))}
        </div>
      ) : channels.length === 0 ? (
        <p className="px-1 text-muted-foreground text-sm">
          {t("Esta fuente no tiene canales.")}
        </p>
      ) : (
        <FluidHoverList
          axis="x"
          className={POSTER_ROW_CLASS}
          followScroll
          highlightClassName="rounded-(--radius)"
        >
          {channels.map((channel, index) => (
            <FluidHoverItem
              className={POSTER_ROW_ITEM_CLASS}
              index={index}
              key={channel.id}
            >
              <ChannelCard
                channel={channel}
                sourceId={section.liveSourceId}
              />
            </FluidHoverItem>
          ))}
        </FluidHoverList>
      )}
    </section>
  );
}
