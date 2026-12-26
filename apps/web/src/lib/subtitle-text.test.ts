// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";
import { decodeSubtitleEntities, parseSubtitleText } from "./subtitle-text";

describe("decodeSubtitleEntities", () => {
  test("decodifica entidades con nombre y numéricas", () => {
    expect(
      decodeSubtitleEntities(
        "Tom &amp; Jerry &lt;3 &#34;hola&#34; &#x27;x&#x27;"
      )
    ).toBe(`Tom & Jerry <3 "hola" 'x'`);
  });

  test("tolera entidades doblemente escapadas", () => {
    expect(decodeSubtitleEntities("&amp;lt;i&amp;gt;Hola&amp;lt;/i&amp;gt;")).toBe(
      "<i>Hola</i>"
    );
  });
});

describe("parseSubtitleText", () => {
  test("convierte etiquetas escapadas en cursivas", () => {
    expect(
      parseSubtitleText(
        "&lt;i&gt;Era una pregunta común para Yancy.&lt;/i&gt;"
      )
    ).toEqual([
      {
        bold: false,
        italic: true,
        text: "Era una pregunta común para Yancy.",
        underline: false,
      },
    ]);
  });

  test("respeta las etiquetas seguras anidadas", () => {
    expect(parseSubtitleText("<b>Hola <i>mundo</i></b> <u>sub</u>")).toEqual([
      { bold: true, italic: false, text: "Hola ", underline: false },
      { bold: true, italic: true, text: "mundo", underline: false },
      { bold: false, italic: false, text: " ", underline: false },
      { bold: false, italic: false, text: "sub", underline: true },
    ]);
  });

  test("decodifica entidades dentro del texto", () => {
    expect(parseSubtitleText("&lt;b&gt;R&amp;B &amp;amp; más&lt;/b&gt;")).toEqual([
      { bold: true, italic: false, text: "R&B & más", underline: false },
    ]);
  });

  test("elimina las etiquetas no permitidas y conserva su contenido", () => {
    expect(
      parseSubtitleText(
        '<font color="#fff"><i>Hola</i></font><script>alerta</script><c.yellow>!</c>'
      )
    ).toEqual([
      { bold: false, italic: true, text: "Hola", underline: false },
      { bold: false, italic: false, text: "alerta!", underline: false },
    ]);
  });

  test("limpia etiquetas de voz, clase y tiempos de WebVTT", () => {
    expect(
      parseSubtitleText(
        "<v Roger><c.yellow>Hola</c> <00:01.500>mundo</v>"
      )
    ).toEqual([
      { bold: false, italic: false, text: "Hola mundo", underline: false },
    ]);
  });

  test("conserva comparaciones que no son etiquetas", () => {
    expect(parseSubtitleText("2 < 3 y 5 > 4")).toEqual([
      { bold: false, italic: false, text: "2 < 3 y 5 > 4", underline: false },
    ]);
  });

  test("interpreta br como salto de línea", () => {
    expect(parseSubtitleText("Línea 1<br/>Línea 2")).toEqual([
      { bold: false, italic: false, text: "Línea 1\nLínea 2", underline: false },
    ]);
  });
});
