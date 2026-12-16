# Debate Tab

Tabulation system for debate tournaments (Asian Parliamentary by default; BP and WSDC via config).
Judges submit ballots from their phones, results and standings update automatically, and the
next round is power-paired.

Design and decisions: [`docs/PROPOSAL.md`](docs/PROPOSAL.md).
**Putting it online (no coding needed): [`docs/DEPLOY.md`](docs/DEPLOY.md).**

## Stack
Next.js (App Router) · TypeScript · Tailwind · Supabase (Postgres, Auth, Realtime) · Vitest.
All scoring, pairing and allocation logic lives in `src/lib/engine` as pure TypeScript.

## Getting started
```bash
npm install
cp .env.example .env.local      # fill in your Supabase project keys
npm run dev
```

Apply the database schema to your Supabase project:
```bash
supabase db push                 # or paste supabase/migrations/*.sql into the SQL editor
```

## Checks
| Command | What it does |
|---|---|
| `npm test` | Engine unit tests (Vitest) |
| `npm run db:test` | Applies migrations to a throwaway local Postgres (with a Supabase shim) and runs SQL assertions in `supabase/tests` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |

## Pages
| Who | Where | What |
|---|---|---|
| Tab director / assistant | `/admin` | Sign in by email link; create tournaments, import, run rounds, edit draws, enter or correct ballots, break, exports, audit log |
| Judge | `/j/<private token>` | Their room, motion and the ballot. Link or QR card from Admin → Participants |
| Public | `/t/<slug>` | Released draws (with "find my room"), motions, standings, speaker tab, break |

## Demo data and end-to-end runs
`npm run seed -- --slug demo-open --teams 24 --rounds 5 [--owner-email you@example.com] [--stop-after N]`
plays a whole tournament (draws, random judge ballots, confirmations, break, elims) through
the same code the app uses. It needs `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`
in `.env.local`.

Without a Supabase project you can run everything against a local stand-in (Postgres +
PostgREST + a tiny auth gateway; test use only):
```bash
POSTGREST_BIN=/path/to/postgrest scripts/dev/local-stack.sh start
scripts/dev/local-stack.sh env > .env.local     # then: npm run build && npm start
node scripts/dev/session-cookie.mjs <user-uuid> <email>   # value for the sb-127-auth-token cookie
scripts/dev/local-stack.sh stop
```

## CSV import
Admin → tournament → **Import**. Import in this order: teams (institutions are created
automatically), judges, rooms, conflicts. Each tab has a **Download template** link; sample
files are in `docs/samples/`. The file is checked first (row-level errors with line numbers);
nothing is written until it is error-free, and each import is applied in one transaction and
recorded in the audit log.
