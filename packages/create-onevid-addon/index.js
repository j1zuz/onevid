#!/usr/bin/env node
import {
  cpSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Copia `template/` en una carpeta nueva y pone el nombre del addon. Solo usa
 * módulos de Node: `npm create onevid-addon` no instala nada más.
 */

const TEMPLATE = join(dirname(fileURLToPath(import.meta.url)), "template");
const PLACEHOLDER = "onevid-addon";
/** Los archivos de la plantilla que llevan el nombre del addon. */
const NAMED_FILES = [
  "package.json",
  "cloudflare.config.ts",
  "src/index.ts",
  "README.md",
];
/** Mismo límite que Cloudflare Workers para el nombre de un Worker. */
const NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

const USAGE = `Usage: npm create onevid-addon <directory>

Creates a Onevid addon for Cloudflare Workers in a new directory.
The directory name is the name of the addon: lowercase letters, digits
and hyphens.`;

function fail(message) {
  console.error(`${message}\n\n${USAGE}`);
  process.exit(1);
}

const args = process.argv.slice(2);
if (args.includes("-h") || args.includes("--help")) {
  console.log(USAGE);
  process.exit(0);
}
if (args.length !== 1) {
  fail("Give one directory.");
}

const target = resolve(args[0]);
const name = basename(target);
if (!NAME_PATTERN.test(name)) {
  fail(`"${name}" is not a valid addon name.`);
}
if (existsSync(target) && readdirSync(target).length > 0) {
  fail(`${target} is not empty.`);
}

cpSync(TEMPLATE, target, { recursive: true });
// npm quita los `.gitignore` de un paquete publicado.
renameSync(join(target, "gitignore"), join(target, ".gitignore"));
for (const file of NAMED_FILES) {
  const path = join(target, file);
  writeFileSync(
    path,
    readFileSync(path, "utf8").replaceAll(PLACEHOLDER, name)
  );
}

const agent = process.env.npm_config_user_agent ?? "";
const manager = ["pnpm", "yarn", "bun"].find((pm) => agent.startsWith(pm)) ?? "npm";
const fromHere = relative(process.cwd(), target);
const dir = fromHere.startsWith("..") ? target : fromHere || ".";

console.log(`Created ${name} in ${target}

Next steps:
  cd ${dir}
  ${manager} install
  ${manager} run dev
  ${manager} run check   (in a second terminal)
`);
