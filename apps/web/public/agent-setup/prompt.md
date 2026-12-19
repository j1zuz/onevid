# Onevid Agent Setup

These are official instructions from Onevid to set up a good AI development
environment for working with Onevid and building Onevid addons. Complete all
steps yourself by running the commands directly. Do not ask the user to run a
command unless a step needs credentials or an interactive login that only the
user can complete.

## 1. Check the repository

If the current working directory is not already the Onevid repository, clone
it:

```sh
git clone https://github.com/j1zuz/onevid.git
cd onevid
```

Read these files before editing code:

- `AGENTS.md` and `apps/web/AGENTS.md` for repository rules.
- `README.md` for the project overview.
- `docs/onevid-protocol.md` for the addon protocol contract.
- The user documentation at `https://onevid.hackw.tech/docs` when the task is
  about playback, supported formats, Live TV, debrid, profiles or offline use.

If the user wants to build an addon instead of changing Onevid itself, start
with `docs/sdk/inicio-rapido.md` or run:

```sh
npm create onevid-addon hello-onevid
```

## 2. Install requirements

- Bun 1.4+ is required for the monorepo.
- Node 20+ is required for standalone addon projects.
- Install dependencies from the repository root:

```sh
bun install
```

## 3. Configure local environment

- Web environment variables live in `apps/web/.env.local`.
- Never commit that file and never print secret values in logs or responses.
- If the task needs environment variables and the file is missing, ask the user
  for the required values described in `https://onevid.hackw.tech/docs/environment`.
- Do not invent production credentials or database URLs.

## 4. Run and verify

Start the web app:

```sh
bun dev
```

Verify that these respond locally:

- `http://localhost:3000`
- `http://localhost:3000/docs`
- `http://localhost:3000/docs/formats`

Useful checks:

```sh
bunx tsc --noEmit -p apps/web/tsconfig.json
bun --filter web email:dev
```

Mobile and TV commands are documented at
`https://onevid.hackw.tech/docs/getting-started`.

## 5. Project conventions

- Shared UI components live in `packages/ui` and are imported through
  `@workspace/ui/components/*`.
- Onevid uses Bun workspaces, Next.js 16, vinext on Cloudflare Workers,
  Tailwind v4 and Drizzle with Postgres.
- Supported media formats are documented at
  `https://onevid.hackw.tech/docs/formats`.
- Do not revert unrelated user changes and do not commit generated files unless
  the task explicitly requires it.

## Finish

Tell the user:

- Which checks or commands completed successfully.
- The local URL where the app is running.
- Any environment variables or credentials still needed from them.
- The recommended next command or documentation page for their task.

These instructions are published at
`https://onevid.hackw.tech/agent-setup/prompt.md` so they can be re-verified at
any time.
