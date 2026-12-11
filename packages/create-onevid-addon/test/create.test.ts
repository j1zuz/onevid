// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runConformance } from "@j1zuz/onevid-sdk/testing";
import template from "../template/src/index";

const CLI = resolve(dirname(fileURLToPath(import.meta.url)), "../index.js");

let workDir: string | undefined;

function newWorkDir() {
  workDir = mkdtempSync(join(tmpdir(), "create-onevid-addon-"));
  return workDir;
}

function create(dir: string, ...args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: dir,
    encoding: "utf8",
  });
}

afterEach(() => {
  if (workDir) {
    rmSync(workDir, { force: true, recursive: true });
    workDir = undefined;
  }
});

describe("create-onevid-addon", () => {
  test("copia la plantilla y pone el nombre del addon", () => {
    const dir = newWorkDir();
    const result = create(dir, "my-addon");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("cd my-addon");

    const addon = join(dir, "my-addon");
    expect(existsSync(join(addon, ".gitignore"))).toBe(true);
    expect(existsSync(join(addon, "gitignore"))).toBe(false);

    const pkg = JSON.parse(readFileSync(join(addon, "package.json"), "utf8"));
    expect(pkg.name).toBe("my-addon");
    expect(pkg.dependencies["@j1zuz/onevid-sdk"]).toBe("^0.1.1");
    expect(readFileSync(join(addon, "cloudflare.config.ts"), "utf8")).toContain(
      'name: "my-addon"'
    );
    const source = readFileSync(join(addon, "src/index.ts"), "utf8");
    expect(source).toContain('id: "com.example.my-addon"');
    expect(source).toContain('name: "my-addon"');
    expect(source).not.toContain("onevid-addon");
  });

  test("acepta una carpeta vacía que ya existe", () => {
    const dir = newWorkDir();
    mkdirSync(join(dir, "empty"));
    expect(create(dir, "empty").status).toBe(0);
    expect(existsSync(join(dir, "empty/src/index.ts"))).toBe(true);
  });

  test("rechaza una carpeta con archivos", () => {
    const dir = newWorkDir();
    mkdirSync(join(dir, "busy"));
    writeFileSync(join(dir, "busy/notes.txt"), "keep");
    const result = create(dir, "busy");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("is not empty");
    expect(existsSync(join(dir, "busy/package.json"))).toBe(false);
  });

  test("rechaza un nombre inválido", () => {
    const dir = newWorkDir();
    const result = create(dir, "My_Addon");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("not a valid addon name");
    expect(existsSync(join(dir, "My_Addon"))).toBe(false);
  });

  test("pide una carpeta", () => {
    const result = create(newWorkDir());
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Usage:");
  });
});

describe("plantilla", () => {
  test("pasa la suite de conformidad", async () => {
    const report = await runConformance(
      (url, init) => template.fetch(new Request(url, init)),
      "https://addon.test"
    );
    const failed = report.badges.filter((badge) => badge.status === "fail");
    expect(failed).toEqual([]);
    expect(
      report.badges
        .filter((badge) => badge.status === "pass")
        .map((badge) => badge.badge)
    ).toEqual(expect.arrayContaining(["manifest", "catalogs", "streams"]));
  });
});
