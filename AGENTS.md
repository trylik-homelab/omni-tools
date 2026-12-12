# AGENTS.md — omni-tools (convert.trylik.pl)

Essential instructions for any agent (Claude Code, Codex, …) working in this repo.
`CLAUDE.md` just imports this file, so keep everything here.

## What this is

Marek's fork of [iib0011/omni-tools](https://github.com/iib0011/omni-tools): a
client-side toolbox (image/video/audio/PDF/text/JSON/CSV/XML/date/math tools).
**Every file is processed in the browser**, and there is no backend. It is served at
**https://convert.trylik.pl** for family and friends, with **Polish as the default language**.

- Repo: `trylik-homelab/omni-tools` (public fork). The upstream remote is `iib0011/omni-tools`.
- Board: planik project **OMNI**: https://planik.trylik.pl (keys `OMNI-<n>`).
- Kucharz floor: `omni-tools`, main desk `main-omni-tools`.
- Public on purpose, with **no auth** (Marek's decision, 2026-06-17). nginx rate limiting is the only guard.

## Stack and layout

React 19 + TypeScript 7 + Vite 8 + MUI 9, i18next, Vitest 5 (happy-dom), Playwright, ESLint 10 + Prettier.
Node 26 in development, CI and the Dockerfile: the major lives in `.nvmrc`, the Dockerfile pins an exact
version of it, and `src/node-version.test.ts` fails when they disagree. See `docs/maintenance/OMNI-29.md`
for compiler API compatibility and the ONNX runtime asset adapter.

- `src/pages/tools/<category>/<tool>/`: one folder per tool, with `index.tsx` (UI), `meta.ts`
  (`defineTool` registration), `service.ts` (pure logic), and `*.test.ts` / `*.e2e.spec.ts`.
  Each category has an `index.ts` that lists its tools. Add new tools there.
- `src/tools/`: the tool registry (`defineTool.tsx`, `index.ts`). `src/components/`: shared UI.
- `src/i18n/index.ts`: languages, `fallbackLng: 'pl'`, language detection from localStorage only.
- `public/locales/<lang>/<namespace>.json`: translations. **`pl/` is ours** and not upstream's.
- `scripts/create-tool.mjs`: scaffolds a tool. `Dockerfile`: node build → nginx:alpine.
- Path aliases: `@tools/*`, `@components/*`, `@utils/*`, `@assets/*` (see `tsconfig.json`).

## Commands

```bash
npm ci                     # install the committed npm lockfile (Node 26)
npm test -- --maxWorkers=4  # unit tests, one-shot; bound workers on shared dev hosts
npm run typecheck          # tsc --noEmit, clean, ~17s
npm run build              # tsc && vite build → dist/ (gitignored), ~50s
npm run serve              # preview dist/ → http://localhost:4173
npm run dev                # vite dev server → http://localhost:5173
```

- `npm test` runs once. `npm run test:ui` opens the interactive Vitest UI.
  Add a path to run one tool's tests, e.g. `npm test -- src/pages/tools/json`.
- **Lint is not clean on `main`, and CI doesn't run it.** `npx eslint src --max-warnings=0` reports
  225 problems, mostly `no-unused-vars` from upstream. `npm run lint` has `--fix` **baked in and
  rewrites files**, so don't run it across `src/`. Lint only the files you touched:
  `npx eslint <files> --max-warnings=0`.
- **`npm run script:create:tool` is broken on Linux.** It rebuilds the absolute path relative to
  the cwd, which creates a stray `./home/…` tree, then crashes with ENOENT. Instead, copy a sibling
  tool folder (e.g. `src/pages/tools/json/minify/`), rename it, and register its `meta.ts` in the
  category `index.ts`. If you do run the script, `rm -rf ./home` afterwards.
- `npx playwright test` (e2e: builds and serves on :4173 itself, three browsers, and needs
  `npx playwright install`) was **not run locally**. It's heavy, and CI runs it. To check one
  tool's e2e, run `npx playwright test <path> --project=chromium`.
- Ports: when you stop a server, free it with `fuser -k 4173/tcp` rather than `pkill -f vite`,
  because `pkill -f` also matches the invoking shell's own command line.

## CI (`.github/workflows/ci.yml`, `e2e.yml`, `ci-escalate.yml`)

Runs on every PR to `main` and on push to `main`. It uses **GitHub-hosted `ubuntu-latest` /
`ubuntu-24.04` on purpose**: the repo is public, and the org's self-hosted runner group blocks
public repos (HOMEL-354/355). Don't move it to `[self-hosted, homelab]`.

- `test-and-build` in `ci.yml` (`npm run test` + `npm run build`) runs in full on every PR.
- Browser tests run under the **two-path CI standard** (HOMEL-516 / OMNI-3) in `e2e.yml`, driven by
  `.github/ci-paths.json` (pinned by `src/ci-paths.test.ts`). Because this repo is public and
  cannot call private `trylik-homelab/homelab/actions/*`, the five shared actions (`_lib`,
  `ci-path`, `e2e-shard-report`, `e2e-merge`, `nightly-report`, `ci-escalate`) are copied into
  `.github/actions/`.
  - `CI path` labels each PR `ci-path:short` or `ci-path:long`. Adding `ci:long` triggers
    `ci-escalate.yml` to re-run `e2e.yml` on the long path.
  - `shards: 1` is chosen by measurement: the full Playwright test run is ~70–95s while
    `playwright install --with-deps` dominates wall-clock time on GitHub-hosted runners.
  - Read the single check **`E2E result`** for the browser verdict.
  - Nightly runs (`schedule` / `workflow_dispatch` on `main`) run the full suite and gate the short
    path.
- `deploy` (Netlify) is an upstream leftover and a **no-op**: the secrets are unset, and the log
  says "Netlify credentials not provided, not deployable". A green `deploy` does **not** mean shipped.

## Deploy (manual, and not automated)

convert.trylik.pl runs on **ubuntuDocker (192.168.0.247)** as container `omni-tools`, from the
locally built image `omni-tools:trylik`, on port `8092:80`. Caddy (CT 103) proxies the domain to it.
The compose file is `/home/trylik/apps/omni-tools/docker-compose.yml`. It bind-mounts
`default.conf` (the nginx config: SPA fallback, `limit_req` zone `convert`, immutable `/assets/`
caching; see HOMEL-384 for the 429 fix).

**Merging to `main` does not deploy.** A deploy means rebuilding
`omni-tools:trylik` from the merged default branch on ubuntuDocker, passing
`--build-arg COMMIT_SHA=<merged commit>`, and `docker compose up -d` in that directory.
Verify `/version.json` returns that exact `COMMIT_SHA` before handing off.
Take `homelab-lock acquire ubuntudocker-apps` first and keep the bind-mounted `default.conf`.
SSH credentials: vault item `ubuntuDocker trylik SSH`. No other secrets are involved.

## Conventions

- Conventional commits (`commitlint` config-conventional). The husky pre-commit hook runs `lint-staged` (Prettier).
- Prettier: single quotes, no trailing commas.
- **Translations:** every user-facing string goes through i18next. When you add or change a key in
  `public/locales/en/*.json`, add the **Polish** text to `public/locales/pl/` too, with the same keys
  and `{{placeholders}}`. Other languages may lag behind.
- Keep the fork's customisations when pulling from upstream: the Polish locale and default, the navbar
  with the upstream Discord/GitHub/"Hire me" links removed, and Swetrix analytics in `index.html`
  (`stats.trylik.pl`; the pid is not a secret).
- Third-party code copied into the repo goes in a `vendor/` folder (`src/lib/ghostscript/vendor/`,
  `public/assets/vendor/`) and is not edited. Code analysis skips those folders.
- Randomness comes from `src/utils/random.ts` (Web Crypto), never `Math.random()`. Patterns typed by the
  user go through `userRegExp` in `src/utils/regex.ts`.
- Keep **one** konva version: `overrides` in `package.json` makes the image editor share ours. Two copies
  crash it (`_getFillType is not a function`).
- Tools must stay **client-side only**. Never add a server call that uploads user files.

## Gotchas

- **`gh` defaults to the upstream repo.** Always pass `-R trylik-homelab/omni-tools`
  (`gh pr create -R …`, `gh pr checks -R …`), or you'll open PRs against iib0011's project.
- Local `main` goes stale easily. Run `git pull --ff-only origin main` before branching.
- npm can print `Exit handler never called!` and still **exit 0** with a half-installed
  `node_modules`. Check that `node_modules/.bin/vite` exists before trusting an install.
  `xlsx` resolves from `cdn.sheetjs.com`, not npm, and has failed installs with `EIDLETIMEOUT`.
  It's transient, so just retry `npm ci`.
- `.env.example` has only `LOCIZE_API_KEY`, which the `i18n:*` scripts use for upstream's Locize
  project. We don't use it. Edit the JSON locale files directly.

## Links

- Live site: https://convert.trylik.pl · analytics: https://stats.trylik.pl (Swetrix)
- Board: planik OMNI · framework: `~/.claude/skills/trylik-framework/SKILL.md`
- Homelab CI policy: `~/loop-runner-live/CICD_STANDARDS.md` (Runner policy section)
