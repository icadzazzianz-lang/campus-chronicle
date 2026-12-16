# Debate Tab

Tabulation system for debate tournaments (Asian Parliamentary by default; BP and WSDC via config).
Judges submit ballots from their phones, results and standings update automatically, and the
next round is power-paired.

Design and decisions: [`docs/PROPOSAL.md`](docs/PROPOSAL.md).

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

## CSV import
Admin → tournament → **Import**. Import in this order: teams (institutions are created
automatically), judges, rooms, conflicts. Each tab has a **Download template** link; sample
files are in `docs/samples/`. The file is checked first (row-level errors with line numbers);
nothing is written until it is error-free, and each import is applied in one transaction and
recorded in the audit log.
