import {
  findActiveSkipInterval,
  getOutroInterval,
  getSkipTargetMs,
  nextEpisodeLeadWithOutro,
  type SkipInterval,
  type SkipIntervalType,
} from "./skip-intervals";

type IntervalKind = "intro" | "outro" | "post-credits";
type Position = 0 | 1000 | 2499 | 2999 | 3500 | 4000;
type Duration = 3000 | 4000;
type Lead = 75_000 | 300_000;

let kind: IntervalKind = "intro";
let startMs: 0 | 1000 | 2000 = 1000;
let endMs: 1500 | 3000 | 4000 = 3000;
let positionMs: Position = 1000;
let durationMs: Duration = 4000;
let fallbackLeadMs: Lead = 75_000;
let hasPostCredits = false;

function currentInterval(): SkipInterval {
  return {
    endMs,
    provider: "introdb",
    startMs,
    type: kind as SkipIntervalType,
  };
}

function intervals(): SkipInterval[] {
  const list = [currentInterval()];
  if (hasPostCredits) {
    list.push({
      endMs: 4000,
      provider: "introdb",
      startMs: 3500,
      type: "post-credits",
    });
  }
  return list;
}

export const chooseInterval = (
  nextKind: IntervalKind,
  start: 0 | 1000 | 2000,
  end: 1500 | 3000 | 4000
) => {
  kind = nextKind;
  startMs = start;
  endMs = end;
};

export const seek = (nextPosition: Position) => {
  positionMs = nextPosition;
};

export const setDuration = (nextDuration: Duration) => {
  durationMs = nextDuration;
};

export const setFallbackLead = (nextLead: Lead) => {
  fallbackLeadMs = nextLead;
};

export const togglePostCredits = (next: boolean) => {
  hasPostCredits = next;
};

export const skipButtonNeverTargetsPostCredits = () => {
  const active = findActiveSkipInterval(intervals(), positionMs);
  return active === null || active.type !== "post-credits";
};

export const activeIntervalMatchesPosition = () => {
  const active = findActiveSkipInterval(intervals(), positionMs);
  if (active === null) {
    return true;
  }
  return positionMs >= active.startMs && positionMs < active.endMs - 500;
};

export const skipTargetStaysInsideDuration = () => {
  const target = getSkipTargetMs(currentInterval(), intervals(), durationMs);
  return target === null || (target >= 0 && target <= durationMs);
};

export const outroSkipsToPostCreditsWhenInRange = () => {
  const interval = getOutroInterval(intervals());
  const target = getSkipTargetMs(interval, intervals(), durationMs);
  if (kind === "post-credits") {
    return target === null;
  }
  if (
    kind === "outro" &&
    hasPostCredits &&
    endMs <= 3500 &&
    3500 < durationMs
  ) {
    return target === 3500;
  }
  return true;
};

export const nextEpisodeLeadIsBounded = () => {
  const lead = nextEpisodeLeadWithOutro(
    durationMs,
    getOutroInterval(intervals()),
    fallbackLeadMs
  );
  return lead >= fallbackLeadMs && lead <= 300_000;
};
