import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Genera `dist/`, que es lo único que se publica en npm. Dentro del monorepo
 * nadie usa `dist/`: las apps importan el código fuente.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const ENTRIES = {
  ".": "index",
  "./client": "client/index",
  "./server": "server/index",
  "./testing": "testing/index",
};
/** El binario `onevid-check`. No es una entrada: al importarlo se ejecuta. */
const BIN = "testing/cli";

function run(args: string[]) {
  const result = spawnSync(process.execPath, args, {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

/**
 * `tsc` copia los imports relativos sin extensión. Node no los resuelve, así
 * que aquí se les añade `.js`, en el código y en las declaraciones.
 */
function fixRelativeImports(dir: string) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      fixRelativeImports(path);
      continue;
    }
    if (!name.endsWith(".js") && !name.endsWith(".d.ts")) {
      continue;
    }
    const source = readFileSync(path, "utf8");
    const fixed = source.replace(
      /(from\s+|import\(\s*)(["'])(\.{1,2}\/[^"']+)\2/g,
      (_match, lead: string, quote: string, specifier: string) => {
        const target = resolve(dirname(path), specifier);
        let suffix = "";
        if (existsSync(`${target}.d.ts`)) {
          suffix = ".js";
        } else if (existsSync(join(target, "index.d.ts"))) {
          suffix = "/index.js";
        }
        return `${lead}${quote}${specifier}${suffix}${quote}`;
      }
    );
    if (fixed !== source) {
      writeFileSync(path, fixed);
    }
  }
}

rmSync(DIST, { force: true, recursive: true });

// Un archivo de salida por archivo fuente, sin empaquetar. Así las tres
// entradas comparten una sola instancia de los esquemas.
// TypeScript 7 ya no expone `typescript/bin/tsc` en sus `exports`: se resuelve
// el `package.json` y se usa el binario declarado en `bin.tsc`.
const require = createRequire(import.meta.url);
const tsPackagePath = require.resolve("typescript/package.json");
const tsPackage = JSON.parse(readFileSync(tsPackagePath, "utf8")) as {
  bin: { tsc: string };
};
run([
  join(dirname(tsPackagePath), tsPackage.bin.tsc),
  "-p",
  "tsconfig.build.json",
]);
fixRelativeImports(DIST);

run(["scripts/generate-schema.ts"]);
chmodSync(join(DIST, `${BIN}.js`), 0o755);
cpSync(join(ROOT, "schema"), join(DIST, "schema"), { recursive: true });
cpSync(join(ROOT, "README.md"), join(DIST, "README.md"));
cpSync(join(ROOT, "LICENSE"), join(DIST, "LICENSE"));

const source = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const manifest = {
  name: source.name,
  version: source.version,
  description: source.description,
  license: source.license,
  keywords: ["onevid", "addon", "sdk", "streaming"],
  type: "module",
  sideEffects: false,
  bin: { "onevid-check": `${BIN}.js` },
  exports: {
    ...Object.fromEntries(
      Object.entries(ENTRIES).map(([subpath, entry]) => [
        subpath,
        { types: `./${entry}.d.ts`, default: `./${entry}.js` },
      ])
    ),
    "./schema/*.json": "./schema/*.json",
  },
  peerDependencies: source.peerDependencies,
  publishConfig: { access: "public" },
};
writeFileSync(
  join(DIST, "package.json"),
  `${JSON.stringify(manifest, null, 2)}\n`
);

// Lo publicado debe exportar lo mismo que el código fuente.
for (const entry of Object.values(ENTRIES)) {
  const built = Object.keys(await import(join(DIST, `${entry}.js`))).sort();
  const expected = Object.keys(await import(join(ROOT, "src", `${entry}.ts`))).sort();
  if (built.join() !== expected.join()) {
    console.error(`dist/${entry}.js does not export the same names as src/${entry}.ts`);
    process.exit(1);
  }
}
