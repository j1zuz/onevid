type Messages = Record<string, string>;

const interpolationRegexCache = new Map<string, RegExp>();
function getInterpolationRegex(key: string): RegExp {
  let regex = interpolationRegexCache.get(key);
  if (!regex) {
    regex = new RegExp(`\\{\\{\\s*${key}\\s*\\}\\}`, "g");
    interpolationRegexCache.set(key, regex);
  }
  return regex;
}

export function translateMessage(
  messages: Messages,
  fallback: Messages,
  key: string,
  opts?: unknown
): string {
  let result = messages[key] ?? fallback[key] ?? key;
  if (opts && typeof opts === "object") {
    for (const [k, v] of Object.entries(opts as Record<string, unknown>)) {
      result = result.replace(getInterpolationRegex(k), String(v));
    }
  }
  return result;
}
