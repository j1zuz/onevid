#!/usr/bin/env node
import { runCommand } from "./command";

// Binario `onevid-check`. La lógica está en `command.ts` para poder probarla.
process.exitCode = await runCommand(process.argv.slice(2), {
  env: process.env,
  fetch: (url, init) => fetch(url, init),
  write: (text) => {
    process.stdout.write(text);
  },
  writeError: (text) => {
    process.stderr.write(text);
  },
});
