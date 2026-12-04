# Cluevoyance — instructions for AI sessions

This is the single source of starting context for any AI tool working in this
repository (`AGENTS.md` points here). Keep it short and keep it true: a command
belongs here only if someone ran it and recorded the result.

## What the game is

Cluevoyance is a daily word puzzle by Sting Ray Games: the player places and
rotates word cards on a small board so the words line up with the clues, with
three lives and four difficulty levels that add extra decoy cards. Besides the
Daily puzzle and its Archive there is Unlimited (generated boards and a pilot
beta) and Friends (players make puzzles for each other).

It is a React 19 + Vite app in plain JavaScript, with Supabase for content,
accounts and plays, and Vercel functions for link previews.

## Studio rules (these override anything else you read)

- The founder is the game designer and the puzzle author. Do not write, alter,
  select, schedule or publish puzzles, clues, answers, word lists or scoring
  rules. Difficulty extras and the three lives in `src/game/shared.js` are
  product decisions, not code details.
- Never reveal unreleased answers in a pull request, issue, commit or log.
- Draft pull requests only. No merge and no deploy without founder approval.
- Do not change player-facing wording or visual design unless the founder
  approved the exact wording or design.
- Never touch hosted or production data, the live site, or real player
  accounts. Use the offline sample or fictional fixtures.
- Never weaken a valid test (no deleting, skipping or loosening) to get green.
- Content under `data/unlimited/` is reference material. Nothing there is
  approved for release because a file is named "final"; do not restart
  generation or import candidates (see `README.md`).

## Commands

Results below were recorded on `main` at `b7ff159` on 2026-11-29, with
Node 22.23 and npm 10.9, in a clean checkout with no `.env` file and no Docker.

| Purpose | Command | Result on `main` |
|---|---|---|
| Install | `npm ci` | OK |
| Typecheck | none | There is no typecheck script and no TypeScript config |
| Unit tests | `npm run test:unit` | PASS: 19 files, 217 tests (about 33 s; re-run on `main` at `752ae4e`, 2026-12-04) |
| Lint | `npm run lint` | FAIL: 4 errors, 8 warnings, all in `src/App.jsx` |
| Build | `npm run build` | OK (prints a large-chunk warning for Unlimited) |
| Dev server | `npm run dev` | OK: serves the app in offline sample mode |
| Content-tool tests | `node --test scripts/unlimited/*.test.mjs` | PASS: 115 tests |
| Daily rotation test | `node --test tests/daily-rotation.test.mjs` | PASS: 4 tests |
| Everything | `npm test` | Unit part passes, then FAILS without Docker |

Notes:

- `npm test` is `test:unit`, then `test:db`, then `test:friends`. The last two
  need the local Supabase stack, which needs a Docker daemon (`npm run
  db:start`, then `npm run db:reset`). Without Docker they fail with "failed to
  connect to the docker API". They were not run to completion for this file.
- The lint failure exists on `main`. Do not fix it as a side effect of other
  work, and do not add new lint errors. Compare your count with the baseline.
- With no Supabase values set, `src/game/config.js` deliberately runs the app
  offline on its built-in sample puzzle. That is the safe way to look at the UI.
- The two `node --test` rows are not wired into any npm script, so `npm test`
  does not cover them. Run them yourself if you touch those areas.

## Never run these

They reach hosted services, need credentials, or call the live site:

- `npm run workos` (`tools/workos.mjs`) — changes sign-in wiring in WorkOS and
  Supabase.
- `tools/hosted.mjs` — reads and can change the hosted Supabase project.
- `tools/workos-user.mjs` — reads and can change a WorkOS user.
- `tools/preview-check.mjs` — calls a deployed preview or the live site.
- `tests/unlimited/live-check.mjs`, `live-random-check.mjs`,
  `live-v1-resume.mjs` — drive the deployed site.
- Anything in `supabase/ops/hosted/` — SQL written for the hosted database.

Do not run these without the founder asking, because they rewrite puzzle
content files:

- `npm run pilot-beta:build` and the non-test scripts in `scripts/unlimited/`.

Not run for this file (they need Docker or a browser plus the local stack):
`db:start`, `db:stop`, `db:reset`, `db:status`, `test:db`, `test:friends*`,
`friends:setup`, `friends:dev`, `preview`. Read the script before using one.

## Where things live

- `src/App.jsx` — the Daily game, Archive, tutorial and admin screens (one
  large file, about 5,500 lines).
- `src/game/` — shared rules: board geometry, difficulty, judging, daily
  number, results, word bank, and `config.js` (environment and offline mode).
- `src/home/` — the front page and its state-dependent wording.
- `src/unlimited/` — Unlimited boards and generator; `beta/` is the pilot.
- `src/friends/` — friend puzzles: create, play, results, replay, streaks.
- `src/account/` — shared sign-in and play history; start with its `README.md`.
- `api/` — Vercel functions for share links and preview images.
- `supabase/` — local stack config, migrations, seed, push function, SQL tests.
- `tests/` — database, Friends, home and Unlimited tests and browser scripts.
- `scripts/unlimited/`, `data/unlimited/` — content pipeline and its records.
- `tools/` — local setup, asset builders, and the hosted tools listed above.
- `docs/` — `CONFIG-INVENTORY.md`, `WORKOS-SMOKE.md`, `friend-exchange.md`,
  `friend-streak-timing.md`.

Database schema, sign-in, accounts and player data are sensitive areas: do not
change them, or add migration files, unless the task explicitly asks for it.

## Definition of done

1. The change does only what the task asked, inside the files it allowed.
2. `npm run test:unit` and `npm run build` pass; lint is no worse than the
   baseline above; any other check you could not run is named as not run.
3. No test was weakened, and no puzzle content, answers, player-facing wording
   or visual design changed without quoted founder approval.
4. Nothing hosted was touched and nothing was deployed.
5. The work is one draft pull request, written so a non-engineer can follow
   it: what changed, the evidence, how to check it, and how to undo it.
6. If you ran a command and got a different result from the table above,
   update the table in the same pull request.
