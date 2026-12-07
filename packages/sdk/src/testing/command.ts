import { parseArgs } from "node:util";
import type { ClientFetch } from "../client";
import { describeIssues, stripNulls } from "../parse";
import { type MediaRef, MediaRefSchema } from "../schemas";
import { formatReport, runConformance } from "./index";

const USAGE = `Usage: onevid-check <url> [options]

Checks an Onevid addon against the protocol. The report has one section
for each badge.

Options:
  --token <token>   Token of the addon. Better: the ONEVID_TOKEN variable
  --item <json>     Title for the streams and subtitles requests, for example
                    '{"type":"movie","ids":{"imdb":"tt1727587"}}'
  --timeout <ms>    Time limit of each request (default 20000)
  --json            Print the report as JSON
  -h, --help        Show this text

Exit code: 0 if no check failed, 1 if a check failed, 2 for a usage error.
`;

export interface CommandIo {
  env: Record<string, string | undefined>;
  fetch: ClientFetch;
  write: (text: string) => void;
  writeError: (text: string) => void;
}

/** Lógica de `onevid-check`. Devuelve el código de salida. */
export async function runCommand(
  args: string[],
  io: CommandIo
): Promise<number> {
  const usageError = (message: string) => {
    io.writeError(`${message}\n\n${USAGE}`);
    return 2;
  };

  let parsed: ReturnType<typeof readArgs>;
  try {
    parsed = readArgs(args);
  } catch (error) {
    return usageError(error instanceof Error ? error.message : String(error));
  }
  const { positionals, values } = parsed;
  if (values.help) {
    io.write(USAGE);
    return 0;
  }
  const [url] = positionals;
  if (!url || positionals.length > 1) {
    return usageError("Give one addon URL");
  }
  if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) {
    return usageError(`"${url}" is not an http(s) URL`);
  }

  let item: MediaRef | undefined;
  if (values.item !== undefined) {
    let json: unknown;
    try {
      json = JSON.parse(values.item);
    } catch {
      return usageError("--item is not valid JSON");
    }
    const ref = MediaRefSchema.safeParse(stripNulls(json));
    if (!ref.success) {
      return usageError(
        `--item is not a valid item: ${describeIssues(ref.error, "item").join("; ")}`
      );
    }
    item = ref.data;
  }

  let timeoutMs: number | undefined;
  if (values.timeout !== undefined) {
    timeoutMs = Number(values.timeout);
    if (!(Number.isInteger(timeoutMs) && timeoutMs > 0)) {
      return usageError("--timeout must be a positive number of milliseconds");
    }
  }

  const report = await runConformance(io.fetch, url, {
    item,
    mediaFetch: io.fetch,
    timeoutMs,
    token: values.token || io.env.ONEVID_TOKEN || undefined,
  });
  io.write(
    values.json ? `${JSON.stringify(report, null, 2)}\n` : formatReport(report)
  );
  return report.ok ? 0 : 1;
}

function readArgs(args: string[]) {
  return parseArgs({
    allowPositionals: true,
    args,
    options: {
      help: { short: "h", type: "boolean" },
      item: { type: "string" },
      json: { type: "boolean" },
      timeout: { type: "string" },
      token: { type: "string" },
    },
  });
}
