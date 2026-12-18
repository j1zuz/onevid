import {
  normalizeQualityPref,
  sortSourcesByQuality,
  type QualityPref,
} from "./stream-quality";

type Quality = "1080" | "720" | "480" | "unknown";
type PrefPreset =
  | "default"
  | "only1080"
  | "disabledUnknown"
  | "allDisabled";
type SourceSet = "mixed" | "sameTier" | "onlyDisabled";

interface Source {
  cached: boolean;
  id: "a" | "b" | "c";
  quality: Quality;
}

let prefPreset: PrefPreset = "default";
let sourceSet: SourceSet = "mixed";

function prefsFor(preset: PrefPreset): QualityPref[] {
  if (preset === "only1080") {
    return normalizeQualityPref([
      { enabled: true, tier: "1080" },
      { enabled: false, tier: "720" },
      { enabled: false, tier: "480" },
      { enabled: false, tier: "unknown" },
    ]);
  }
  if (preset === "disabledUnknown") {
    return normalizeQualityPref([
      { enabled: true, tier: "1080" },
      { enabled: true, tier: "720" },
      { enabled: true, tier: "480" },
      { enabled: false, tier: "unknown" },
    ]);
  }
  if (preset === "allDisabled") {
    return normalizeQualityPref([
      { enabled: false, tier: "1080" },
      { enabled: false, tier: "720" },
      { enabled: false, tier: "480" },
      { enabled: false, tier: "unknown" },
    ]);
  }
  return normalizeQualityPref(null);
}

function sourcesFor(set: SourceSet): Source[] {
  if (set === "sameTier") {
    return [
      { cached: true, id: "a", quality: "1080" },
      { cached: false, id: "b", quality: "1080" },
      { cached: true, id: "c", quality: "1080" },
    ];
  }
  if (set === "onlyDisabled") {
    return [
      { cached: false, id: "a", quality: "720" },
      { cached: true, id: "b", quality: "unknown" },
    ];
  }
  return [
    { cached: false, id: "a", quality: "720" },
    { cached: true, id: "b", quality: "1080" },
    { cached: false, id: "c", quality: "unknown" },
  ];
}

function isDisabled(source: Source, pref: QualityPref[]): boolean {
  return pref.some((entry) => entry.tier === source.quality && !entry.enabled);
}

export const choosePreset = (next: PrefPreset) => {
  prefPreset = next;
};

export const chooseSourceSet = (next: SourceSet) => {
  sourceSet = next;
};

export const sortingNeverDropsEverything = () => {
  const sources = sourcesFor(sourceSet);
  const result = sortSourcesByQuality(sources, prefsFor(prefPreset));
  return sources.length === 0 || result.length > 0;
};

export const sortingIsStableWithinTierAndCachedFirst = () => {
  const sources = sourcesFor(sourceSet);
  const pref = prefsFor(prefPreset);
  const result = sortSourcesByQuality(sources, pref);
  for (let i = 0; i < result.length; i++) {
    for (let j = i + 1; j < result.length; j++) {
      if (result[i].quality === result[j].quality) {
        if (!result[i].cached && result[j].cached) {
          return false;
        }
        if (result[i].cached === result[j].cached) {
          const originalI = sources.findIndex((s) => s.id === result[i].id);
          const originalJ = sources.findIndex((s) => s.id === result[j].id);
          if (originalI > originalJ) {
            return false;
          }
        }
      }
    }
  }
  return true;
};

export const disabledTiersOnlyRemainAsLastResort = () => {
  const sources = sourcesFor(sourceSet);
  const pref = prefsFor(prefPreset);
  const result = sortSourcesByQuality(sources, pref);
  return (
    result.every((source) => !isDisabled(source, pref)) ||
    result.length === sources.length
  );
};

export const normalizeAlwaysReturnsEveryTierOnce = () => {
  const normalized = prefsFor(prefPreset);
  const tiers = normalized.map((entry) => entry.tier);
  return (
    normalized.length === 6 &&
    tiers.filter((tier) => tier === "1080").length === 1 &&
    tiers.filter((tier) => tier === "720").length === 1 &&
    tiers.filter((tier) => tier === "480").length === 1 &&
    tiers.filter((tier) => tier === "unknown").length === 1
  );
};
