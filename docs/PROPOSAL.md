# Debate Tab System — Step 1 Proposal: Schema & Folder Structure

Status: **approved** (2026-12-16).

## 1. Key architecture decisions

| Concern | Decision |
|---|---|
| App | Next.js 15 (App Router) + TypeScript (strict) + Tailwind |
| DB / Auth / Live | Supabase Postgres, Auth (admins: email magic link), Realtime (admin ballot board) |
| Judge access | No Supabase account. Private link `/j/<token>` (and QR of it). Token is 32 random bytes, base64url. Server routes look it up with the service-role key; judges never get direct table access. Admin can rotate a token. |
| Business logic | `src/lib/engine/**` is **pure TypeScript**: no Next, no Supabase, no `Date.now()`/`Math.random()` (time and a seeded RNG are passed in). Fully unit-tested with Vitest. |
| DB access | Thin repository layer maps rows ⇄ engine types. Engine never sees SQL. |
| Writes | Server Actions / route handlers only; each mutation that changes results also writes `audit_log` in the same transaction (Postgres function). |
| Format extensibility | `FormatDefinition` objects (`ap`, `bp`, `wsdc`): sides, speakers per team, reply speech yes/no, result type (win/loss vs ranks 3/2/1/0), validation rules. Scoring/pairing code reads the definition, never `if (format === 'ap')`. |
| Pairing algorithm | 2-team formats (AP, WSDC): **minimum-weight perfect matching on a general graph (Edmonds' Blossom)**, because "who debates whom" is not bipartite. Hungarian algorithm is used where the problem *is* bipartite: side/position assignment and judge→room allocation. BP: teams are grouped into rooms within brackets, then positions OG/OO/CG/CO are assigned with Hungarian to balance position history (same approach Tabbycat uses; exact 4-team grouping is NP-hard). |
| Bad internet on judge page | Ballot draft autosaved to `localStorage` on every keystroke; submit is idempotent via a client-generated `client_submission_id` (retry-safe); clear offline/error banners; draft cleared only after the server confirms. |
| Exports | CSV via route handlers; PDF via `@react-pdf/renderer` server-side. |
| Tests | Vitest for engine; one Playwright smoke test for the judge flow. |

## 2. Database schema (Postgres)

Enums
```sql
create type tournament_format as enum ('ap','bp','wsdc');
create type member_role       as enum ('tab_director','tab_assistant');
create type round_stage       as enum ('prelim','elim');
create type round_status      as enum ('draft','released','motion_released','debating','ballots_in','confirmed');
create type draw_method       as enum ('random','seeded','power','elim');
create type side              as enum ('gov','opp','og','oo','cg','co','prop');  -- per format
create type adj_role          as enum ('chair','panellist','trainee');
create type debate_status     as enum ('pending','partial','submitted','conflict','confirmed');
create type ballot_status     as enum ('active','superseded','discarded');
create type conflict_kind     as enum ('institution','personal');
```

Tables (all have `id uuid pk default gen_random_uuid()`, `created_at timestamptz`)

```sql
tournaments(
  slug text unique, name text, format tournament_format,
  config jsonb not null,          -- validated by zod, see §3
  current_round_id uuid null
)

tournament_members(tournament_id, user_id -> auth.users, role member_role,
  primary key (tournament_id, user_id))

institutions(tournament_id, name, code, unique(tournament_id, code))

teams(tournament_id, institution_id null, name, code,
  seed int null,                  -- optional admin seeding for round 1
  is_swing bool default false, active bool default true,
  unique(tournament_id, name))

speakers(team_id, name, email null, categories text[] default '{}',  -- e.g. 'novice','esl'
  order_hint int)

adjudicators(tournament_id, institution_id null, name, email null,
  rating numeric(4,2) not null,   -- admin-set score, e.g. 1.0–10.0
  is_independent bool default false, active bool default true,
  access_token text unique not null,  -- only readable by service role / admins
  token_rotated_at timestamptz)

rooms(tournament_id, name, priority int default 0, active bool default true,
  unique(tournament_id, name))

rounds(tournament_id, seq int, name text, abbreviation text,
  stage round_stage, draw_method draw_method, status round_status,
  is_silent bool default false,
  feedback_open bool default true,
  released_at, motion_released_at, confirmed_at,
  unique(tournament_id, seq))

motions(round_id, seq int, text text, info_slide text null)

debates(round_id, room_id null,
  bracket numeric null,           -- wins/points level of the room
  room_rank int,                  -- 1 = top room (used for judge strength)
  status debate_status default 'pending',
  elim_slot int null,             -- position in elimination bracket
  unique(round_id, room_id))

debate_teams(debate_id, round_id, team_id, side side,
  unique(debate_id, side),
  unique(round_id, team_id))      -- a team debates once per round

debate_adjudicators(debate_id, round_id, adjudicator_id, role adj_role,
  unique(round_id, adjudicator_id))

ballots(debate_id, adjudicator_id null,   -- null = admin-entered consensus/override
  version int not null,                  -- 1, 2, ... (admin edits create new versions)
  status ballot_status default 'active',
  winner_side side null,                 -- AP/WSDC
  ranks jsonb null,                      -- BP: {"og":1,"oo":3,...}
  feedback text null,
  client_submission_id uuid unique,      -- idempotent retries from phones
  submitted_by_user uuid null,           -- admin who entered/edited
  submitted_at timestamptz,
  -- one active ballot per judge per debate:
  unique (debate_id, adjudicator_id) where status = 'active')   -- partial unique index

speaker_scores(ballot_id, side side, position int,   -- 1..n, reply = 0 or n+1 (decide in code via format)
  speaker_id uuid, score numeric(5,2), is_reply bool,
  unique(ballot_id, side, position, is_reply))

-- Materialised results, rewritten whenever a round is (re)computed
debate_team_results(debate_id, round_id, team_id, side,
  points int,             -- AP/WSDC: 1/0 ; BP: 3/2/1/0
  win bool, speaker_total numeric, margin numeric,
  votes_for int, votes_against int,
  unique(debate_id, team_id))

speaker_round_results(round_id, speaker_id, team_id, position int, is_reply bool,
  score numeric)          -- averaged across counted judges

conflicts(tournament_id, adjudicator_id,
  kind conflict_kind,
  team_id null, institution_id null, other_adjudicator_id null,
  note text,
  check (num_nonnulls(team_id, institution_id, other_adjudicator_id) = 1))
-- the adjudicator's own institution is an implicit conflict

break_entries(tournament_id, category text default 'open', team_id, rank int,
  remark text null,       -- e.g. 'capped', 'ineligible', 'tie-broken'
  unique(tournament_id, category, team_id))

audit_log(tournament_id, actor_user_id null, actor_adjudicator_id null,
  action text,            -- 'ballot.submit','ballot.edit','draw.swap','round.release',...
  entity_type text, entity_id uuid,
  before jsonb, after jsonb, created_at)
```

Row Level Security
- Admin tables: read/write only for `tournament_members` of that tournament.
- Public: read **views** only (`public_draw`, `public_motions`, `public_team_standings`, `public_speaker_standings`, `public_break`) that filter to `status >= released` and hide results of silent rounds until the admin un-silences them.
- Judges: no RLS role; all judge reads/writes go through server code with the service key, scoped by token.

Realtime: the admin board subscribes to `debates` (status) and `ballots` inserts for the current round.

## 3. Tournament config (jsonb, zod-validated)

```ts
{
  prelimRounds: 5,
  speakerScore: { min: 70, max: 80, step: 1 },
  replyScore:   { min: 35, max: 40, step: 0.5 },
  breakSize: 8,
  silentRounds: [5],
  allowLowPointWins: false,
  panelSpeakerAveraging: 'majority' | 'all',
  pairing: { method: 'fold' | 'high_high', institutionConflict: 'hard' | 'soft',
             avoidRematch: 'hard', pullup: 'lowest_ranked' },
  teamTiebreakers: ['points','speaker_total','margin','head_to_head','draw_strength'],
  allocation: { avoidRepeatJudgeTeam: true, panelSize: 3, chairByRating: true },
  roundOneMethod: 'random' | 'seeded'
}
```

## 4. Folder structure

```
.
├── src/
│   ├── app/
│   │   ├── page.tsx                         # tournament list
│   │   ├── t/[slug]/                        # PUBLIC (read-only)
│   │   │   ├── page.tsx                     # overview
│   │   │   ├── draw/[round]/page.tsx
│   │   │   ├── motions/page.tsx
│   │   │   ├── standings/page.tsx  speakers/page.tsx  break/page.tsx
│   │   ├── j/[token]/                       # JUDGE (mobile-first)
│   │   │   ├── page.tsx                     # current assignment
│   │   │   └── ballot/page.tsx              # entry → confirm → locked
│   │   ├── admin/
│   │   │   ├── login/page.tsx
│   │   │   └── t/[slug]/
│   │   │       ├── page.tsx                 # dashboard + live ballot board
│   │   │       ├── setup/  import/  participants/  conflicts/
│   │   │       ├── rounds/[seq]/draw/       # draft draw, drag & drop, warnings, release
│   │   │       ├── rounds/[seq]/ballots/    # status, conflicts, overrides
│   │   │       ├── results/  break/  audit/
│   │   └── api/
│   │       ├── judge/[token]/ballot/route.ts
│   │       └── t/[slug]/export/[kind]/route.ts   # csv | pdf
│   ├── lib/
│   │   ├── engine/                          # PURE TS — no framework imports
│   │   │   ├── types.ts  rng.ts  config.ts
│   │   │   ├── formats/{ap,bp,wsdc,index}.ts
│   │   │   ├── ballot/validate.ts
│   │   │   ├── results/{panel,debate-result,team-standings,speaker-standings,tiebreakers}.ts
│   │   │   ├── matching/{blossom,hungarian}.ts
│   │   │   ├── draw/{random,brackets,costs,power-2team,power-bp,sides,validate-draw}.ts
│   │   │   ├── allocation/adjudicators.ts
│   │   │   ├── rounds/state-machine.ts
│   │   │   └── elim/{break,bracket}.ts
│   │   ├── db/{client-browser,client-server,client-service,repositories/*}.ts
│   │   ├── services/{ballot,draw,results,round,import}.ts   # orchestrate engine + db + audit
│   │   ├── csv/{parse,schemas,export}.ts
│   │   └── pdf/*.tsx
│   └── components/{ui,draw,ballot,standings}/
├── supabase/
│   ├── migrations/0001_init.sql …
│   └── config.toml
├── scripts/seed-simulate.ts                 # 24 teams, 5 rounds, random ballots
├── tests/                                   # engine unit tests (+ e2e/ for Playwright)
└── docs/
```

## 5. Open questions (proposed default in brackets)

See chat / section below — answers will be recorded here.

## 6. Decisions recorded
- **Panel size:** voting judges per room must be odd: 1 or 3. The draw validator blocks any other number, so a vote can never tie and no casting vote is needed.
- **Marking scheme:** each speech gets one overall score (no matter/manner/method breakdown).
- **Conflict status:** a room is flagged when panel ballots disagree on which speaker gave which speech (or on iron-person use), or when a ballot arrives after results were confirmed. Normal split decisions are not conflicts.
- **Trainees:** may sit on any room in addition to the 1 or 3 voters; they may submit ballots, which never vote or count.
- **Low-point wins:** each single ballot must give the win to the higher total unless `allowLowPointWins`. On a panel the majority vote decides even if averaged scores favour the loser (`allowPanelLowPointWins`, default true).
- **Iron-person:** both speeches count toward the team total; only the first counts on the speaker tab, and the speaker is flagged.
- **Draw strength:** sum of the current points of the opponents a team has faced. **Head-to-head:** used only when exactly two teams are tied and have met.
- **Odd team count:** the admin must add a swing team; the draw is refused otherwise.
- **Score steps:** substantives in whole points, replies in half points (configurable).
- **Elims:** break sizes that are not a power of two get a partial first elim round with byes for top seeds; higher seed takes the first side (admin can override); panels decide by majority, no speaker scores kept.
- **Reply speeches:** a separate reply speaker tab, not counted in the main speaker tab.
- **Roles:** Tab Director (everything) and Tab Assistant (enter/review ballots, cannot release rounds or edit setup).
