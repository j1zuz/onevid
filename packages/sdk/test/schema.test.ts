// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildJsonSchemas, SCHEMA_DIR } from "../scripts/generate-schema";

/**
 * `schema/*.json` está en git y se publica en npm. Si esta prueba falla, los
 * esquemas zod cambiaron: ejecutar `bun run schema` y revisar el diff.
 */
describe("schema/*.json", () => {
  const expected = buildJsonSchemas();

  test("la carpeta tiene exactamente los archivos generados", () => {
    expect(readdirSync(SCHEMA_DIR).sort()).toEqual(Object.keys(expected).sort());
  });

  for (const [file, text] of Object.entries(expected)) {
    test(`${file} está al día`, () => {
      expect(readFileSync(join(SCHEMA_DIR, file), "utf8")).toBe(text);
    });
  }
});
