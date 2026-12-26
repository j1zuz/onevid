export interface SubtitleTextRun {
  bold: boolean;
  italic: boolean;
  text: string;
  underline: boolean;
}

const MAX_DECODE_PASSES = 3;
const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lrm: "\u200e",
  lt: "<",
  nbsp: " ",
  quot: '"',
  rlm: "\u200f",
};
const ENTITY_RE = /&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi;
const KARAOKE_TIMESTAMP_RE = /<\d{1,2}:\d{2}(?::\d{2})?\.\d{3}>/g;
const TAG_RE = /<(\/?)([a-zA-Z][^\s<>/]*)(?:\s[^<>]*)?\/?>/g;

function decodeEntitiesOnce(value: string): string {
  return value.replace(ENTITY_RE, (entity, body: string) => {
    if (body.startsWith("#")) {
      const hex = body[1]?.toLowerCase() === "x";
      const codePoint = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (
        Number.isInteger(codePoint) &&
        codePoint > 0 &&
        codePoint <= 0x10ffff &&
        !(codePoint >= 0xd800 && codePoint <= 0xdfff)
      ) {
        return String.fromCodePoint(codePoint);
      }
      return entity;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
  });
}

/**
 * Decodifica entidades HTML del texto de un subtítulo. Repite unas pocas
 * pasadas para tolerar archivos que llegan doblemente escapados
 * (`&amp;lt;i&amp;gt;`).
 */
export function decodeSubtitleEntities(value: string): string {
  let decoded = value;
  for (let pass = 0; pass < MAX_DECODE_PASSES; pass++) {
    const next = decodeEntitiesOnce(decoded);
    if (next === decoded) {
      break;
    }
    decoded = next;
  }
  return decoded;
}

function styleTag(name: string): name is "b" | "i" | "u" {
  return name === "b" || name === "i" || name === "u";
}

/**
 * Convierte el texto crudo de una cue (WebVTT) en tramos con formato seguro:
 * decodifica entidades, interpreta solo `<i>`, `<b>` y `<u>` y descarta el
 * resto de etiquetas. No devuelve HTML: la UI lo pinta como nodos de React.
 */
export function parseSubtitleText(raw: string): SubtitleTextRun[] {
  const text = decodeSubtitleEntities(raw).replace(KARAOKE_TIMESTAMP_RE, "");
  const runs: SubtitleTextRun[] = [];
  const open = { b: 0, i: 0, u: 0 };

  const pushText = (value: string) => {
    if (!value) {
      return;
    }
    const style = {
      bold: open.b > 0,
      italic: open.i > 0,
      underline: open.u > 0,
    };
    const last = runs.at(-1);
    if (
      last &&
      last.bold === style.bold &&
      last.italic === style.italic &&
      last.underline === style.underline
    ) {
      last.text += value;
      return;
    }
    runs.push({ ...style, text: value });
  };

  let cursor = 0;
  for (const match of text.matchAll(TAG_RE)) {
    const index = match.index ?? 0;
    pushText(text.slice(cursor, index));
    cursor = index + match[0].length;

    const closing = match[1] === "/";
    const name = match[2].toLowerCase();
    if (name === "br") {
      if (!closing) {
        pushText("\n");
      }
      continue;
    }
    if (!styleTag(name)) {
      continue;
    }
    if (closing) {
      open[name] = Math.max(0, open[name] - 1);
    } else if (!match[0].endsWith("/>")) {
      open[name] += 1;
    }
  }
  pushText(text.slice(cursor));

  return runs;
}
