-- CSV import support.

-- Conflicts and draws refer to judges by name in CSVs, so names must be unique.
alter table adjudicators add constraint adjudicators_tournament_name_key unique (tournament_id, name);

-- Applies a validated import payload (built by src/lib/csv/import.ts) in one
-- transaction: institutions first, then teams + speakers, judges, rooms,
-- conflicts. References are by institution code / team name / judge name and
-- resolved here, so a single payload may create an institution and use it.
-- SECURITY INVOKER: row level security still applies to the caller.
create function apply_import(p_tournament uuid, p_kind text, p_payload jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  n_inst int := 0; n_teams int := 0; n_speakers int := 0;
  n_adjs int := 0; n_rooms int := 0; n_conflicts int := 0;
  missing text;
begin
  -- The service key (seed script) may import; otherwise directors only.
  if not (current_user = 'service_role' or is_director(p_tournament)) then
    raise exception 'Only a tab director can import data' using errcode = '42501';
  end if;

  insert into institutions (tournament_id, name, code)
  select p_tournament, r.name, r.code
  from jsonb_to_recordset(coalesce(p_payload->'institutions', '[]')) as r(name text, code text);
  get diagnostics n_inst = row_count;

  -- Every referenced institution code must exist now.
  select string_agg(distinct c, ', ') into missing
  from (
    select r.institution_code as c from jsonb_to_recordset(coalesce(p_payload->'teams', '[]')) r(institution_code text)
    union all
    select r.institution_code from jsonb_to_recordset(coalesce(p_payload->'adjudicators', '[]')) r(institution_code text)
    union all
    select r.institution_code from jsonb_to_recordset(coalesce(p_payload->'conflicts', '[]')) r(institution_code text)
  ) refs
  where c is not null
    and not exists (select 1 from institutions i where i.tournament_id = p_tournament and lower(i.code) = lower(c));
  if missing is not null then
    raise exception 'Unknown institution code(s): %', missing using errcode = '23503';
  end if;

  -- Teams and speakers in separate statements: the speakers' RLS check must
  -- see the newly inserted teams.
  insert into teams (tournament_id, institution_id, name, code, seed, is_swing)
  select p_tournament,
         (select id from institutions i where i.tournament_id = p_tournament and lower(i.code) = lower(r.institution_code)),
         r.name, r.code, r.seed, coalesce(r.is_swing, false)
  from jsonb_to_recordset(coalesce(p_payload->'teams', '[]'))
    as r(name text, code text, institution_code text, seed int, is_swing boolean);
  get diagnostics n_teams = row_count;

  insert into speakers (team_id, name, email, order_hint)
  select t.id, s.name, s.email, s.ord::int
  from jsonb_to_recordset(coalesce(p_payload->'teams', '[]')) as r(name text, speakers jsonb)
  join teams t on t.tournament_id = p_tournament and t.name = r.name
  cross join lateral rows from (jsonb_to_recordset(coalesce(r.speakers, '[]')) as (name text, email text))
    with ordinality as s(name, email, ord);
  get diagnostics n_speakers = row_count;

  insert into adjudicators (tournament_id, institution_id, name, rating, is_independent, email)
  select p_tournament,
         (select id from institutions i where i.tournament_id = p_tournament and lower(i.code) = lower(r.institution_code)),
         r.name, r.rating, coalesce(r.is_independent, false), r.email
  from jsonb_to_recordset(coalesce(p_payload->'adjudicators', '[]'))
    as r(name text, institution_code text, rating numeric, is_independent boolean, email text);
  get diagnostics n_adjs = row_count;

  insert into rooms (tournament_id, name, priority)
  select p_tournament, r.name, coalesce(r.priority, 0)
  from jsonb_to_recordset(coalesce(p_payload->'rooms', '[]')) as r(name text, priority int);
  get diagnostics n_rooms = row_count;

  insert into conflicts (tournament_id, adjudicator_id, kind, team_id, institution_id, other_adjudicator_id, note)
  select p_tournament, a.id,
         case when r.type = 'institution' then 'institution'::conflict_kind else 'personal'::conflict_kind end,
         t.id, i.id, a2.id, r.note
  from jsonb_to_recordset(coalesce(p_payload->'conflicts', '[]'))
    as r(judge text, type text, team text, institution_code text, other_judge text, note text)
  join adjudicators a on a.tournament_id = p_tournament and lower(a.name) = lower(r.judge)
  left join teams t on r.type = 'team' and t.tournament_id = p_tournament and lower(t.name) = lower(r.team)
  left join institutions i on r.type = 'institution' and i.tournament_id = p_tournament and lower(i.code) = lower(r.institution_code)
  left join adjudicators a2 on r.type = 'judge' and a2.tournament_id = p_tournament and lower(a2.name) = lower(r.other_judge);
  get diagnostics n_conflicts = row_count;
  if n_conflicts <> jsonb_array_length(coalesce(p_payload->'conflicts', '[]')) then
    raise exception 'Some conflicts refer to unknown judges' using errcode = '23503';
  end if;

  insert into audit_log (tournament_id, actor_user_id, action, entity_type, after)
  values (p_tournament, auth.uid(), 'import.' || p_kind, 'tournament',
          jsonb_build_object('institutions', n_inst, 'teams', n_teams, 'speakers', n_speakers,
                             'adjudicators', n_adjs, 'rooms', n_rooms, 'conflicts', n_conflicts));

  return jsonb_build_object('institutions', n_inst, 'teams', n_teams, 'speakers', n_speakers,
                            'adjudicators', n_adjs, 'rooms', n_rooms, 'conflicts', n_conflicts);
end $$;

revoke execute on function apply_import(uuid, text, jsonb) from public, anon;
grant execute on function apply_import(uuid, text, jsonb) to authenticated;
