-- Draws, ballots, results and round transitions as atomic, audited functions.
--
-- Callers:
--   * the admin app (signed-in user; RLS + membership checks apply)
--   * the server acting for a judge or the seed script (service_role)

-- Audit rows written directly by the app record the signed-in user.
alter table audit_log alter column actor_user_id set default auth.uid();

-- True when called with the service key (PostgREST switches to this role).
create function is_service() returns boolean language sql stable as $$
  select current_user = 'service_role' or session_user = 'service_role';
$$;

create function assert_member(t uuid, director_only boolean default false) returns void
language plpgsql stable as $$
begin
  if is_service() then return; end if;
  if director_only and not is_director(t) then
    raise exception 'Only a tab director can do this' using errcode = '42501';
  end if;
  if not is_member(t) then
    raise exception 'Not a member of this tournament' using errcode = '42501';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Draw: replace all debates of a draft round.
-- p_debates: [{room_id, room_rank, bracket, elim_slot,
--              teams: [{team_id, side}], adjudicators: [{adjudicator_id, role}]}]
-- ---------------------------------------------------------------------------
create function save_draw(p_round uuid, p_debates jsonb, p_action text default 'draw.save')
returns void language plpgsql security invoker set search_path = public as $$
declare
  r rounds%rowtype;
  d jsonb;
  new_id uuid;
  before jsonb;
begin
  select * into r from rounds where id = p_round for update;
  if not found then raise exception 'Round not found' using errcode = 'P0002'; end if;
  perform assert_member(r.tournament_id, true);
  if r.status <> 'draft' then
    raise exception 'The draw can only be changed while the round is a draft (it is %)', r.status using errcode = '55000';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'room_id', x.room_id, 'room_rank', x.room_rank,
           'teams', (select jsonb_agg(jsonb_build_object('team_id', team_id, 'side', side)) from debate_teams where debate_id = x.id),
           'adjudicators', (select jsonb_agg(jsonb_build_object('adjudicator_id', adjudicator_id, 'role', role)) from debate_adjudicators where debate_id = x.id)
         ) order by x.room_rank), '[]')
    into before from debates x where x.round_id = p_round;

  delete from debates where round_id = p_round;

  for d in select * from jsonb_array_elements(p_debates) loop
    insert into debates (round_id, room_id, room_rank, bracket, elim_slot)
    values (p_round, nullif(d->>'room_id', '')::uuid, (d->>'room_rank')::int, (d->>'bracket')::numeric, (d->>'elim_slot')::int)
    returning id into new_id;

    insert into debate_teams (debate_id, round_id, team_id, side)
    select new_id, p_round, (t->>'team_id')::uuid, (t->>'side')::debate_side
    from jsonb_array_elements(coalesce(d->'teams', '[]')) t;

    insert into debate_adjudicators (debate_id, round_id, adjudicator_id, role)
    select new_id, p_round, (a->>'adjudicator_id')::uuid, (a->>'role')::adj_role
    from jsonb_array_elements(coalesce(d->'adjudicators', '[]')) a;
  end loop;

  insert into audit_log (tournament_id, actor_user_id, action, entity_type, entity_id, before, after)
  values (r.tournament_id, auth.uid(), p_action, 'round', p_round, before, p_debates);
end $$;

-- ---------------------------------------------------------------------------
-- Round status changes: compare-and-set so two admins cannot race.
-- ---------------------------------------------------------------------------
create function round_transition(p_round uuid, p_from round_status, p_to round_status, p_action text)
returns void language plpgsql security invoker set search_path = public as $$
declare r rounds%rowtype;
begin
  select * into r from rounds where id = p_round for update;
  if not found then raise exception 'Round not found' using errcode = 'P0002'; end if;
  -- Assistants may only trigger the automatic "ballots in" step.
  perform assert_member(r.tournament_id, p_to <> 'ballots_in');
  if r.status <> p_from then
    raise exception 'Round is % (expected %); refresh and try again', r.status, p_from using errcode = '40001';
  end if;
  update rounds set
    status = p_to,
    released_at        = case when p_to = 'released' then now() when p_to = 'draft' then null else released_at end,
    motion_released_at = case when p_to = 'motion_released' then now() else motion_released_at end,
    confirmed_at       = case when p_to = 'confirmed' then now() when p_from = 'confirmed' then null else confirmed_at end
  where id = p_round;
  if p_to = 'confirmed' then
    update debates set status = 'confirmed' where round_id = p_round;
  elsif p_from = 'confirmed' then
    update debates set status = 'submitted' where round_id = p_round and status = 'confirmed';
  end if;
  if p_to = 'released' then
    update tournaments set current_round_id = p_round where id = r.tournament_id;
  end if;
  insert into audit_log (tournament_id, actor_user_id, action, entity_type, entity_id, before, after)
  values (r.tournament_id, auth.uid(), p_action, 'round', p_round,
          jsonb_build_object('status', p_from), jsonb_build_object('status', p_to));
end $$;

-- ---------------------------------------------------------------------------
-- Judge ballot submission (called by the server with the service key after
-- validating the ballot in TypeScript). Idempotent per client_submission_id.
-- p_scores: [{side, position, is_reply, speaker_id, score}]
-- Returns {ballot_id, duplicate, late}.
-- ---------------------------------------------------------------------------
create function judge_submit_ballot(
  p_token text, p_debate uuid, p_client_submission_id uuid,
  p_winner_side debate_side, p_ranks jsonb, p_feedback text, p_scores jsonb
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  adj adjudicators%rowtype;
  r rounds%rowtype;
  existing ballots%rowtype;
  new_id uuid;
  is_late boolean := false;
begin
  select * into adj from adjudicators where access_token = p_token and active;
  if not found then raise exception 'This judge link is not valid' using errcode = '28000'; end if;

  select b.* into existing from ballots b where b.client_submission_id = p_client_submission_id;
  if found then
    if existing.adjudicator_id is distinct from adj.id then
      raise exception 'Submission id already used' using errcode = '23505';
    end if;
    return jsonb_build_object('ballot_id', existing.id, 'duplicate', true, 'late', false);
  end if;

  select ro.* into r from debates d join rounds ro on ro.id = d.round_id where d.id = p_debate;
  if not exists (
    select 1 from debate_adjudicators da where da.debate_id = p_debate and da.adjudicator_id = adj.id
  ) then
    raise exception 'You are not assigned to this debate' using errcode = '42501';
  end if;
  if r.status in ('draft', 'released') then
    raise exception 'Ballots open once the motion is released' using errcode = '55000';
  end if;
  is_late := r.status = 'confirmed';

  if exists (select 1 from ballots where debate_id = p_debate and adjudicator_id = adj.id and status = 'active') then
    raise exception 'You have already submitted this ballot. Ask the tab room to change it.' using errcode = '23505';
  end if;

  insert into ballots (debate_id, adjudicator_id, version, winner_side, ranks, feedback, client_submission_id)
  values (p_debate, adj.id, 1, p_winner_side, p_ranks, nullif(trim(p_feedback), ''), p_client_submission_id)
  returning id into new_id;

  insert into speaker_scores (ballot_id, side, position, is_reply, speaker_id, score)
  select new_id, (s->>'side')::debate_side, (s->>'position')::int, coalesce((s->>'is_reply')::boolean, false),
         (s->>'speaker_id')::uuid, (s->>'score')::numeric
  from jsonb_array_elements(coalesce(p_scores, '[]')) s;

  if is_late then
    update debates set status = 'conflict' where id = p_debate;
  end if;

  insert into audit_log (tournament_id, actor_adjudicator_id, action, entity_type, entity_id, after)
  values (r.tournament_id, adj.id, case when is_late then 'ballot.submit_late' else 'ballot.submit' end, 'ballot', new_id,
          jsonb_build_object('debate_id', p_debate, 'winner_side', p_winner_side, 'ranks', p_ranks, 'scores', p_scores));

  return jsonb_build_object('ballot_id', new_id, 'duplicate', false, 'late', is_late);
end $$;
revoke execute on function judge_submit_ballot(text, uuid, uuid, debate_side, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function judge_submit_ballot(text, uuid, uuid, debate_side, jsonb, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Admin ballot entry/edit: supersedes the judge's (or consensus) active ballot
-- with a new version. p_adjudicator null = consensus ballot that overrides.
-- ---------------------------------------------------------------------------
create function admin_save_ballot(
  p_debate uuid, p_adjudicator uuid, p_winner_side debate_side, p_ranks jsonb, p_feedback text, p_scores jsonb, p_reason text
) returns uuid language plpgsql security invoker set search_path = public as $$
declare
  t uuid;
  old ballots%rowtype;
  old_scores jsonb;
  v int := 1;
  new_id uuid;
begin
  t := debate_tournament(p_debate);
  if t is null then raise exception 'Debate not found' using errcode = 'P0002'; end if;
  perform assert_member(t);
  if exists (select 1 from debates d join rounds r on r.id = d.round_id where d.id = p_debate and r.status = 'confirmed') then
    raise exception 'Results for this round are confirmed. Re-open the round to edit ballots.' using errcode = '55000';
  end if;
  if p_adjudicator is not null and not exists (
    select 1 from debate_adjudicators where debate_id = p_debate and adjudicator_id = p_adjudicator
  ) then
    raise exception 'That judge is not on this debate' using errcode = '23503';
  end if;

  select * into old from ballots
  where debate_id = p_debate and adjudicator_id is not distinct from p_adjudicator and status = 'active'
  for update;
  if found then
    select jsonb_agg(to_jsonb(s) - 'id' - 'ballot_id') into old_scores from speaker_scores s where s.ballot_id = old.id;
    update ballots set status = 'superseded' where id = old.id;
    v := old.version + 1;
  end if;

  insert into ballots (debate_id, adjudicator_id, version, winner_side, ranks, feedback, submitted_by_user)
  values (p_debate, p_adjudicator, v, p_winner_side, p_ranks, nullif(trim(p_feedback), ''), auth.uid())
  returning id into new_id;

  insert into speaker_scores (ballot_id, side, position, is_reply, speaker_id, score)
  select new_id, (s->>'side')::debate_side, (s->>'position')::int, coalesce((s->>'is_reply')::boolean, false),
         (s->>'speaker_id')::uuid, (s->>'score')::numeric
  from jsonb_array_elements(coalesce(p_scores, '[]')) s;

  insert into audit_log (tournament_id, actor_user_id, action, entity_type, entity_id, before, after)
  values (t, auth.uid(), case when old.id is null then 'ballot.admin_enter' else 'ballot.edit' end, 'ballot', new_id,
          case when old.id is null then null else jsonb_build_object('ballot_id', old.id, 'version', old.version,
            'winner_side', old.winner_side, 'ranks', old.ranks, 'scores', old_scores) end,
          jsonb_build_object('debate_id', p_debate, 'adjudicator_id', p_adjudicator, 'version', v,
            'winner_side', p_winner_side, 'ranks', p_ranks, 'scores', p_scores, 'reason', p_reason));
  return new_id;
end $$;

create function admin_discard_ballot(p_ballot uuid, p_reason text) returns void
language plpgsql security invoker set search_path = public as $$
declare b ballots%rowtype; t uuid;
begin
  select * into b from ballots where id = p_ballot for update;
  if not found then raise exception 'Ballot not found' using errcode = 'P0002'; end if;
  t := debate_tournament(b.debate_id);
  perform assert_member(t, true);
  if exists (select 1 from debates d join rounds r on r.id = d.round_id where d.id = b.debate_id and r.status = 'confirmed') then
    raise exception 'Results for this round are confirmed. Re-open the round first.' using errcode = '55000';
  end if;
  update ballots set status = 'discarded' where id = p_ballot;
  insert into audit_log (tournament_id, actor_user_id, action, entity_type, entity_id, before, after)
  values (t, auth.uid(), 'ballot.discard', 'ballot', p_ballot, jsonb_build_object('status', b.status), jsonb_build_object('status', 'discarded', 'reason', p_reason));
end $$;

-- ---------------------------------------------------------------------------
-- Results: replace the computed results of a round and per-debate statuses.
-- p_teams:    [{debate_id, team_id, side, points, win, speaker_total, margin, votes_for, votes_against}]
-- p_speakers: [{debate_id, speaker_id, team_id, position, is_reply, score, counts_for_tab}]
-- p_status:   [{debate_id, status}]
-- ---------------------------------------------------------------------------
create function save_round_results(p_round uuid, p_teams jsonb, p_speakers jsonb, p_status jsonb)
returns void language plpgsql security invoker set search_path = public as $$
declare r rounds%rowtype;
begin
  select * into r from rounds where id = p_round for update;
  if not found then raise exception 'Round not found' using errcode = 'P0002'; end if;
  perform assert_member(r.tournament_id);
  if r.status = 'confirmed' then
    raise exception 'Results for this round are confirmed. Re-open the round first.' using errcode = '55000';
  end if;

  delete from debate_team_results where round_id = p_round;
  delete from speaker_round_results where round_id = p_round;

  insert into debate_team_results (debate_id, round_id, team_id, side, points, win, speaker_total, margin, votes_for, votes_against)
  select x.debate_id, p_round, x.team_id, x.side, x.points, x.win, x.speaker_total, x.margin, coalesce(x.votes_for, 0), coalesce(x.votes_against, 0)
  from jsonb_to_recordset(coalesce(p_teams, '[]')) as x(debate_id uuid, team_id uuid, side debate_side, points int, win boolean,
       speaker_total numeric, margin numeric, votes_for int, votes_against int);

  insert into speaker_round_results (round_id, debate_id, speaker_id, team_id, position, is_reply, score, counts_for_tab)
  select p_round, x.debate_id, x.speaker_id, x.team_id, x.position, x.is_reply, x.score, x.counts_for_tab
  from jsonb_to_recordset(coalesce(p_speakers, '[]')) as x(debate_id uuid, speaker_id uuid, team_id uuid, position int,
       is_reply boolean, score numeric, counts_for_tab boolean);

  update debates d set status = x.status
  from jsonb_to_recordset(coalesce(p_status, '[]')) as x(debate_id uuid, status debate_status)
  where d.id = x.debate_id and d.round_id = p_round;
end $$;

-- ---------------------------------------------------------------------------
-- Break
-- ---------------------------------------------------------------------------
create function save_break(p_tournament uuid, p_category text, p_entries jsonb) returns void
language plpgsql security invoker set search_path = public as $$
begin
  perform assert_member(p_tournament, true);
  delete from break_entries where tournament_id = p_tournament and category = p_category;
  insert into break_entries (tournament_id, category, team_id, rank, remark)
  select p_tournament, p_category, x.team_id, x.rank, x.remark
  from jsonb_to_recordset(coalesce(p_entries, '[]')) as x(team_id uuid, rank int, remark text);
  insert into audit_log (tournament_id, actor_user_id, action, entity_type, after)
  values (p_tournament, auth.uid(), 'break.save', 'tournament', jsonb_build_object('category', p_category, 'entries', p_entries));
end $$;

-- Admin-only functions are not for anonymous callers.
revoke execute on function save_draw(uuid, jsonb, text), round_transition(uuid, round_status, round_status, text),
  admin_save_ballot(uuid, uuid, debate_side, jsonb, text, jsonb, text), admin_discard_ballot(uuid, text),
  save_round_results(uuid, jsonb, jsonb, jsonb), save_break(uuid, text, jsonb)
  from public, anon;
grant execute on function save_draw(uuid, jsonb, text), round_transition(uuid, round_status, round_status, text),
  admin_save_ballot(uuid, uuid, debate_side, jsonb, text, jsonb, text), admin_discard_ballot(uuid, text),
  save_round_results(uuid, jsonb, jsonb, jsonb), save_break(uuid, text, jsonb)
  to authenticated, service_role;

-- Live admin board: stream debate status and ballot inserts.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table debates, ballots, rounds;
  end if;
end $$;
