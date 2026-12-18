import {
  debridResolvePath,
  normalizeDebridProvider,
  resolveActiveDebridProvider,
} from "./debrid";

type Preferred = "none" | "torbox" | "realdebrid" | "bogus";

let preferred: Preferred = "none";
let hasTorbox = false;
let hasRealDebrid = false;

function preferredValue(): string | null {
  if (preferred === "none") {
    return null;
  }
  return preferred === "bogus" ? "bogus" : preferred;
}

function activeProvider() {
  return resolveActiveDebridProvider({
    hasRealDebrid,
    hasTorbox,
    preferred: preferredValue(),
  });
}

export const setPreferred = (next: Preferred) => {
  preferred = next;
};

export const setHasTorbox = (next: boolean) => {
  hasTorbox = next;
};

export const setHasRealDebrid = (next: boolean) => {
  hasRealDebrid = next;
};

export const neverSelectsProviderWithoutKeyWhenOneExists = () => {
  const provider = activeProvider();
  if (hasTorbox || hasRealDebrid) {
    return provider === "torbox" ? hasTorbox : hasRealDebrid;
  }
  return true;
};

export const honorsPreferredWhenItsKeyExists = () => {
  const normalized = normalizeDebridProvider(preferredValue());
  if (normalized === "torbox" && hasTorbox) {
    return activeProvider() === "torbox";
  }
  if (normalized === "realdebrid" && hasRealDebrid) {
    return activeProvider() === "realdebrid";
  }
  return true;
};

export const torboxWinsTieWithoutValidPreference = () => {
  const normalized = normalizeDebridProvider(preferredValue());
  if (normalized === null && hasTorbox && hasRealDebrid) {
    return activeProvider() === "torbox";
  }
  return true;
};

export const resolvePathMatchesActiveProvider = () => {
  const provider = activeProvider();
  return provider === "torbox"
    ? debridResolvePath(provider) === "/api/torbox/resolve"
    : debridResolvePath(provider) === "/api/real-debrid/resolve";
};
