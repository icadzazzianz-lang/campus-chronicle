-- Debate tab system: core schema.
-- Target: Supabase Postgres (15+). All business rules that need ranking or
-- pairing live in TypeScript (src/lib/engine); the database stores facts,
-- enforces structural integrity, and controls access.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type tournament_format as enum ('ap', 'bp', 'wsdc');
create type member_role       as enum ('tab_director', 'tab_assistant');
create type round_stage       as enum ('prelim', 'elim');
-- Order matters: public visibility uses `status >= 'released'`.
create type round_status      as enum ('draft', 'released', 'motion_released', 'debating', 'ballots_in', 'confirmed');
create type draw_method       as enum ('random', 'seeded', 'power', 'elim');
-- Union of all formats' sides. AP: gov/opp. BP: og/oo/cg/co. WSDC: prop/opp.
create type debate_side       as enum ('gov', 'opp', 'og', 'oo', 'cg', 'co', 'prop');
create type adj_role          as enum ('chair', 'panellist', 'trainee');
create type debate_status     as enum ('pending', 'partial', 'submitted', 'conflict', 'confirmed');
create type ballot_status     as enum ('active', 'superseded', 'discarded');
create type conflict_kind     as enum ('institution', 'personal');

-- ---------------------------------------------------------------------------
-- Tournament & membership
-- ---------------------------------------------------------------------------
create table tournaments (
  id               uuid primary key default gen_random_uuid(),
  slug             text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  name             text not null,
  format           tournament_format not null default 'ap',
  config           jsonb not null default '{}'::jsonb,   -- validated by zod (src/lib/engine/config.ts)
  current_round_id uuid,                                  -- FK added after rounds exists
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table tournament_members (
  tournament_id uuid not null references tournaments(id) on delete cascade,
  user_id       uuid not null references auth.users(id) on delete cascade,
  role          member_role not null default 'tab_director',
  created_at    timestamptz not null default now(),
  primary key (tournament_id, user_id)
);

-- ---------------------------------------------------------------------------
-- Participants
-- ---------------------------------------------------------------------------
create table institutions (
  id            uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references tournaments(id) on delete cascade,
  name          text not null,
  code          text not null,
  created_at    timestamptz not null default now(),
  unique (tournament_id, code),
  unique (tournament_id, name),
  unique (id, tournament_id)
);

create table teams (
  id             uuid primary key default gen_random_uuid(),
  tournament_id  uuid not null references tournaments(id) on delete cascade,
  institution_id uuid,
  name           text not null,
  code           text,                       -- short display name
  seed           int check (seed is null or seed > 0),
  is_swing       boolean not null default false,
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  unique (tournament_id, name),
  unique (id, tournament_id),
  foreign key (institution_id, tournament_id) references institutions(id, tournament_id)  -- no action: checked at end of statement, so deleting a whole tournament works
);

create table speakers (
  id          uuid primary key default gen_random_uuid(),
  team_id     uuid not null references teams(id) on delete cascade,
  name        text not null,
  email       text,
  categories  text[] not null default '{}',  -- e.g. {novice, esl}
  order_hint  int not null default 0,
  created_at  timestamptz not null default now()
);

create table adjudicators (
  id               uuid primary key default gen_random_uuid(),
  tournament_id    uuid not null references tournaments(id) on delete cascade,
  institution_id   uuid,
  name             text not null,
  email            text,
  rating           numeric(4,2) not null default 5 check (rating >= 0 and rating <= 10),
  is_independent   boolean not null default false,
  active           boolean not null default true,
  -- Private link credential: two v4 UUIDs (244 random bits), base64url. Never exposed to anon.
  access_token     text not null unique default
                     translate(encode(decode(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'hex'), 'base64'), '+/=', '-_'),
  token_rotated_at timestamptz,
  created_at       timestamptz not null default now(),
  unique (id, tournament_id),
  foreign key (institution_id, tournament_id) references institutions(id, tournament_id)  -- no action: checked at end of statement, so deleting a whole tournament works
);

create table rooms (
  id            uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references tournaments(id) on delete cascade,
  name          text not null,
  priority      int not null default 0,      -- higher = better room (used for top brackets)
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  unique (tournament_id, name),
  unique (id, tournament_id)
);

-- Explicit conflicts. An adjudicator's own institution is an *implicit*
-- conflict handled in the engine, so it need not be stored here.
create table conflicts (
  id                   uuid primary key default gen_random_uuid(),
  tournament_id        uuid not null references tournaments(id) on delete cascade,
  adjudicator_id       uuid not null,
  kind                 conflict_kind not null,
  team_id              uuid,
  institution_id       uuid,
  other_adjudicator_id uuid,
  note                 text,
  created_at           timestamptz not null default now(),
  check (num_nonnulls(team_id, institution_id, other_adjudicator_id) = 1),
  check (other_adjudicator_id is null or other_adjudicator_id <> adjudicator_id),
  foreign key (adjudicator_id, tournament_id)       references adjudicators(id, tournament_id) on delete cascade,
  foreign key (team_id, tournament_id)              references teams(id, tournament_id)        on delete cascade,
  foreign key (institution_id, tournament_id)       references institutions(id, tournament_id) on delete cascade,
  foreign key (other_adjudicator_id, tournament_id) references adjudicators(id, tournament_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Rounds, motions, draw
-- ---------------------------------------------------------------------------
create table rounds (
  id                  uuid primary key default gen_random_uuid(),
  tournament_id       uuid not null references tournaments(id) on delete cascade,
  seq                 int not null check (seq > 0),
  name                text not null,
  abbreviation        text not null,
  stage               round_stage not null default 'prelim',
  draw_method         draw_method not null,
  status              round_status not null default 'draft',
  is_silent           boolean not null default false,
  break_category      text,                   -- elims only, e.g. 'open'
  released_at         timestamptz,
  motion_released_at  timestamptz,
  confirmed_at        timestamptz,
  results_revealed_at timestamptz,            -- silent rounds: results public only once set
  created_at          timestamptz not null default now(),
  unique (tournament_id, seq),
  unique (id, tournament_id)
);

alter table tournaments
  add constraint tournaments_current_round_fk
  foreign key (current_round_id) references rounds(id) on delete set null;

create table motions (
  id         uuid primary key default gen_random_uuid(),
  round_id   uuid not null references rounds(id) on delete cascade,
  seq        int not null default 1,
  text       text not null,
  info_slide text,
  created_at timestamptz not null default now(),
  unique (round_id, seq)
);

create table debates (
  id          uuid primary key default gen_random_uuid(),
  round_id    uuid not null references rounds(id) on delete cascade,
  room_id     uuid references rooms(id) on delete set null,
  bracket     numeric,                        -- wins / team points level of the room
  room_rank   int not null,                   -- 1 = top room
  status      debate_status not null default 'pending',
  elim_slot   int,                            -- position in elimination bracket
  created_at  timestamptz not null default now(),
  unique (round_id, room_id),
  unique (round_id, room_rank),
  unique (id, round_id)
);

create table debate_teams (
  id        uuid primary key default gen_random_uuid(),
  debate_id uuid not null,
  round_id  uuid not null,
  team_id   uuid not null references teams(id) on delete cascade,
  side      debate_side not null,
  unique (debate_id, side),
  unique (round_id, team_id),                 -- a team debates at most once per round
  foreign key (debate_id, round_id) references debates(id, round_id) on delete cascade
);

create table debate_adjudicators (
  id             uuid primary key default gen_random_uuid(),
  debate_id      uuid not null,
  round_id       uuid not null,
  adjudicator_id uuid not null references adjudicators(id) on delete cascade,
  role           adj_role not null,
  unique (round_id, adjudicator_id),          -- a judge sits in one room per round
  foreign key (debate_id, round_id) references debates(id, round_id) on delete cascade
);
-- At most one chair per debate.
create unique index debate_adjudicators_one_chair
  on debate_adjudicators (debate_id) where role = 'chair';

-- ---------------------------------------------------------------------------
-- Ballots
-- ---------------------------------------------------------------------------
create table ballots (
  id                   uuid primary key default gen_random_uuid(),
  debate_id            uuid not null references debates(id) on delete cascade,
  adjudicator_id       uuid references adjudicators(id) on delete cascade,  -- null = admin consensus entry
  version              int not null default 1 check (version > 0),
  status               ballot_status not null default 'active',
  winner_side          debate_side,           -- 2-team formats
  ranks                jsonb,                 -- BP: {"og":1,"oo":3,"cg":2,"co":4}
  feedback             text,
  client_submission_id uuid unique,           -- idempotency key from the judge's phone
  submitted_by_user    uuid references auth.users(id) on delete set null,  -- admin who entered/edited
  submitted_at         timestamptz not null default now(),
  check (winner_side is not null or ranks is not null)
);
create unique index ballots_one_active_per_judge
  on ballots (debate_id, adjudicator_id) where status = 'active' and adjudicator_id is not null;
create unique index ballots_one_active_consensus
  on ballots (debate_id) where status = 'active' and adjudicator_id is null;
create index ballots_debate on ballots (debate_id);

create table speaker_scores (
  id         uuid primary key default gen_random_uuid(),
  ballot_id  uuid not null references ballots(id) on delete cascade,
  side       debate_side not null,
  position   int not null check (position > 0),   -- substantive: 1..n ; reply: 1
  is_reply   boolean not null default false,
  speaker_id uuid not null references speakers(id) on delete cascade,
  score      numeric(5,2) not null,
  unique (ballot_id, side, position, is_reply)
);

-- ---------------------------------------------------------------------------
-- Computed results (rewritten by the results service; never hand-edited)
-- ---------------------------------------------------------------------------
create table debate_team_results (
  id            uuid primary key default gen_random_uuid(),
  debate_id     uuid not null,
  round_id      uuid not null,
  team_id       uuid not null references teams(id) on delete cascade,
  side          debate_side not null,
  points        int not null,                 -- AP/WSDC 1/0 ; BP 3/2/1/0
  win           boolean not null,
  speaker_total numeric(7,2),                 -- null in elims if no scores kept
  margin        numeric(7,2),
  votes_for     int not null default 0,
  votes_against int not null default 0,
  unique (debate_id, team_id),
  foreign key (debate_id, round_id) references debates(id, round_id) on delete cascade
);
create index debate_team_results_round on debate_team_results (round_id);

create table speaker_round_results (
  id         uuid primary key default gen_random_uuid(),
  round_id   uuid not null references rounds(id) on delete cascade,
  debate_id  uuid not null references debates(id) on delete cascade,
  speaker_id uuid not null references speakers(id) on delete cascade,
  team_id    uuid not null references teams(id) on delete cascade,
  position   int not null,
  is_reply   boolean not null default false,
  score      numeric(5,2) not null,           -- averaged across counted judges
  counts_for_tab boolean not null default true, -- false for an iron-person's second speech
  unique (debate_id, speaker_id, position, is_reply)
);

-- ---------------------------------------------------------------------------
-- Break
-- ---------------------------------------------------------------------------
create table break_entries (
  id            uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references tournaments(id) on delete cascade,
  category      text not null default 'open',
  team_id       uuid not null,
  rank          int not null check (rank > 0),
  remark        text,
  created_at    timestamptz not null default now(),
  unique (tournament_id, category, team_id),
  unique (tournament_id, category, rank),
  foreign key (team_id, tournament_id) references teams(id, tournament_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Audit
-- ---------------------------------------------------------------------------
create table audit_log (
  id                   bigint generated always as identity primary key,
  tournament_id        uuid not null references tournaments(id) on delete cascade,
  actor_user_id        uuid references auth.users(id) on delete set null,
  actor_adjudicator_id uuid references adjudicators(id) on delete set null,
  action               text not null,      -- e.g. ballot.submit, ballot.edit, draw.swap, round.release
  entity_type          text not null,
  entity_id            uuid,
  before               jsonb,
  after                jsonb,
  created_at           timestamptz not null default now()
);
create index audit_log_tournament on audit_log (tournament_id, created_at desc);

-- Audit rows are never modified. (Deletes are only possible by cascading
-- from a deleted tournament: RLS grants no delete policy.)
create function audit_log_immutable() returns trigger language plpgsql as $$
begin
  raise exception 'audit_log is append-only';
end $$;
create trigger audit_log_no_update before update on audit_log
  for each row execute function audit_log_immutable();

-- ---------------------------------------------------------------------------
-- Integrity helpers
-- ---------------------------------------------------------------------------
create function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger tournaments_touch before update on tournaments
  for each row execute function touch_updated_at();

-- The team placed in a debate must belong to the round's tournament.
create function debate_teams_same_tournament() returns trigger language plpgsql as $$
begin
  if not exists (
    select 1 from rounds r join teams t on t.tournament_id = r.tournament_id
    where r.id = new.round_id and t.id = new.team_id
  ) then
    raise exception 'team % does not belong to the tournament of round %', new.team_id, new.round_id;
  end if;
  return new;
end $$;
create trigger debate_teams_tournament_check before insert or update on debate_teams
  for each row execute function debate_teams_same_tournament();

create function debate_adjs_same_tournament() returns trigger language plpgsql as $$
begin
  if not exists (
    select 1 from rounds r join adjudicators a on a.tournament_id = r.tournament_id
    where r.id = new.round_id and a.id = new.adjudicator_id
  ) then
    raise exception 'adjudicator % does not belong to the tournament of round %', new.adjudicator_id, new.round_id;
  end if;
  return new;
end $$;
create trigger debate_adjs_tournament_check before insert or update on debate_adjudicators
  for each row execute function debate_adjs_same_tournament();

-- The room of a debate must belong to the round's tournament.
create function debates_room_same_tournament() returns trigger language plpgsql as $$
begin
  if new.room_id is not null and not exists (
    select 1 from rounds r join rooms m on m.tournament_id = r.tournament_id
    where r.id = new.round_id and m.id = new.room_id
  ) then
    raise exception 'room % does not belong to the tournament of round %', new.room_id, new.round_id;
  end if;
  return new;
end $$;
create trigger debates_room_tournament_check before insert or update on debates
  for each row execute function debates_room_same_tournament();

-- The creator of a tournament becomes its tab director.
create function tournaments_add_creator() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    insert into tournament_members (tournament_id, user_id, role)
    values (new.id, auth.uid(), 'tab_director');
  end if;
  return new;
end $$;
create trigger tournaments_creator_membership after insert on tournaments
  for each row execute function tournaments_add_creator();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- Admin access: members of the tournament. Judges never touch tables directly
-- (server code with the service role, scoped by token). Public access only via
-- the views at the bottom of this file.
-- ---------------------------------------------------------------------------
create function is_member(t uuid, roles member_role[] default array['tab_director','tab_assistant']::member_role[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from tournament_members m
    where m.tournament_id = t and m.user_id = auth.uid() and m.role = any(roles)
  );
$$;

create function is_director(t uuid) returns boolean language sql stable as $$
  select is_member(t, array['tab_director']::member_role[]);
$$;

create function round_tournament(r uuid) returns uuid language sql stable security definer set search_path = public as $$
  select tournament_id from rounds where id = r;
$$;
create function debate_tournament(d uuid) returns uuid language sql stable security definer set search_path = public as $$
  select r.tournament_id from debates d2 join rounds r on r.id = d2.round_id where d2.id = d;
$$;

alter table tournaments           enable row level security;
alter table tournament_members    enable row level security;
alter table institutions          enable row level security;
alter table teams                 enable row level security;
alter table speakers              enable row level security;
alter table adjudicators          enable row level security;
alter table rooms                 enable row level security;
alter table conflicts             enable row level security;
alter table rounds                enable row level security;
alter table motions               enable row level security;
alter table debates               enable row level security;
alter table debate_teams          enable row level security;
alter table debate_adjudicators   enable row level security;
alter table ballots               enable row level security;
alter table speaker_scores        enable row level security;
alter table debate_team_results   enable row level security;
alter table speaker_round_results enable row level security;
alter table break_entries         enable row level security;
alter table audit_log             enable row level security;

-- tournaments
create policy t_select on tournaments for select to authenticated using (is_member(id));
create policy t_insert on tournaments for insert to authenticated with check (true);
create policy t_update on tournaments for update to authenticated using (is_director(id)) with check (is_director(id));
create policy t_delete on tournaments for delete to authenticated using (is_director(id));

-- members: everyone in the tournament can see the team; only directors manage it
create policy tm_select on tournament_members for select to authenticated using (is_member(tournament_id));
create policy tm_write  on tournament_members for all    to authenticated
  using (is_director(tournament_id)) with check (is_director(tournament_id));

-- Setup data: directors write, any member reads.
do $$
declare tbl text;
begin
  foreach tbl in array array['institutions','teams','adjudicators','rooms','conflicts','rounds','break_entries'] loop
    execute format('create policy %1$s_select on %1$s for select to authenticated using (is_member(tournament_id))', tbl);
    execute format('create policy %1$s_write  on %1$s for all    to authenticated using (is_director(tournament_id)) with check (is_director(tournament_id))', tbl);
  end loop;
end $$;

create policy speakers_select on speakers for select to authenticated
  using (is_member((select tournament_id from teams where id = team_id)));
create policy speakers_write on speakers for all to authenticated
  using (is_director((select tournament_id from teams where id = team_id)))
  with check (is_director((select tournament_id from teams where id = team_id)));

-- Round-scoped tables: directors write, members read.
create policy motions_select on motions for select to authenticated using (is_member(round_tournament(round_id)));
create policy motions_write  on motions for all to authenticated
  using (is_director(round_tournament(round_id))) with check (is_director(round_tournament(round_id)));

do $$
declare tbl text;
begin
  foreach tbl in array array['debates','debate_teams','debate_adjudicators','debate_team_results','speaker_round_results'] loop
    execute format('create policy %1$s_select on %1$s for select to authenticated using (is_member(round_tournament(round_id)))', tbl);
    execute format('create policy %1$s_write  on %1$s for all    to authenticated using (is_director(round_tournament(round_id))) with check (is_director(round_tournament(round_id)))', tbl);
  end loop;
end $$;

-- Ballots: assistants may enter ballots too (data entry), directors everything.
create policy ballots_select on ballots for select to authenticated using (is_member(debate_tournament(debate_id)));
create policy ballots_write  on ballots for all to authenticated
  using (is_member(debate_tournament(debate_id))) with check (is_member(debate_tournament(debate_id)));
create policy speaker_scores_select on speaker_scores for select to authenticated
  using (is_member(debate_tournament((select debate_id from ballots b where b.id = ballot_id))));
create policy speaker_scores_write on speaker_scores for all to authenticated
  using (is_member(debate_tournament((select debate_id from ballots b where b.id = ballot_id))))
  with check (is_member(debate_tournament((select debate_id from ballots b where b.id = ballot_id))));

-- Audit: members read, members insert (append-only enforced by trigger).
create policy audit_select on audit_log for select to authenticated using (is_member(tournament_id));
create policy audit_insert on audit_log for insert to authenticated with check (is_member(tournament_id));

-- ---------------------------------------------------------------------------
-- Public, read-only views (run as view owner, so they bypass RLS and expose
-- only the columns and rows listed here). Never include access tokens.
-- ---------------------------------------------------------------------------
create view public_tournaments as
  select id, slug, name, format,
         jsonb_build_object(
           'prelimRounds', config->'prelimRounds',
           'breakSize',    config->'breakSize'
         ) as config
  from tournaments;

create view public_rounds as
  select id, tournament_id, seq, name, abbreviation, stage, status, is_silent,
         released_at, motion_released_at,
         (status = 'confirmed' and (not is_silent or results_revealed_at is not null)) as results_public
  from rounds
  where status >= 'released';

create view public_motions as
  select m.id, m.round_id, r.tournament_id, r.seq as round_seq, m.seq, m.text, m.info_slide
  from motions m join rounds r on r.id = m.round_id
  where r.status >= 'motion_released';

create view public_draw as
  select d.id as debate_id, d.round_id, r.tournament_id, r.seq as round_seq,
         d.room_rank, rm.name as room_name,
         (select jsonb_agg(jsonb_build_object('side', dt.side, 'team_id', t.id, 'team', t.name) order by dt.side)
            from debate_teams dt join teams t on t.id = dt.team_id where dt.debate_id = d.id) as teams,
         (select jsonb_agg(jsonb_build_object('role', da.role, 'name', a.name) order by da.role, a.name)
            from debate_adjudicators da join adjudicators a on a.id = da.adjudicator_id where da.debate_id = d.id) as adjudicators
  from debates d
  join rounds r on r.id = d.round_id
  left join rooms rm on rm.id = d.room_id
  where r.status >= 'released';

create view public_team_results as
  select dtr.debate_id, dtr.round_id, r.tournament_id, r.seq as round_seq, r.stage,
         dtr.team_id, dtr.side, dtr.points, dtr.win, dtr.speaker_total, dtr.margin
  from debate_team_results dtr join rounds r on r.id = dtr.round_id
  where r.status = 'confirmed' and (not r.is_silent or r.results_revealed_at is not null);

create view public_speaker_results as
  select srr.round_id, r.tournament_id, r.seq as round_seq, r.stage,
         srr.speaker_id, srr.team_id, srr.position, srr.is_reply, srr.score, srr.counts_for_tab
  from speaker_round_results srr join rounds r on r.id = srr.round_id
  where r.status = 'confirmed' and (not r.is_silent or r.results_revealed_at is not null);

create view public_teams as
  select t.id, t.tournament_id, t.name, t.code, i.name as institution, i.code as institution_code
  from teams t left join institutions i on i.id = t.institution_id
  where t.active;

create view public_speakers as
  select s.id, s.team_id, t.tournament_id, s.name, s.categories
  from speakers s join teams t on t.id = s.team_id
  where t.active;

create view public_break as
  select b.tournament_id, b.category, b.rank, b.remark, b.team_id, t.name as team
  from break_entries b join teams t on t.id = b.team_id;

grant usage on schema public to anon, authenticated;
grant select on public_tournaments, public_rounds, public_motions, public_draw,
               public_team_results, public_speaker_results, public_teams,
               public_speakers, public_break
  to anon, authenticated;
