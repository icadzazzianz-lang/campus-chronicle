-- Structural and access-control assertions. Each block raises on failure.
\set ON_ERROR_STOP 1

-- Fixtures (as superuser) ----------------------------------------------------
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000001', 'director@test'),
  ('00000000-0000-0000-0000-000000000002', 'stranger@test');

insert into tournaments (id, slug, name, format) values
  ('10000000-0000-0000-0000-000000000001', 'test-open', 'Test Open', 'ap'),
  ('10000000-0000-0000-0000-000000000002', 'other-cup', 'Other Cup', 'ap');
insert into tournament_members values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'tab_director', now());

insert into institutions (id, tournament_id, name, code) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Alpha Uni', 'ALP'),
  ('20000000-0000-0000-0000-000000000009', '10000000-0000-0000-0000-000000000002', 'Other Uni', 'OTH');
insert into teams (id, tournament_id, institution_id, name) values
  ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Alpha A'),
  ('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', null, 'Beta A'),
  ('30000000-0000-0000-0000-000000000009', '10000000-0000-0000-0000-000000000002', null, 'Foreign A');
insert into adjudicators (id, tournament_id, name, rating) values
  ('40000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Judge One', 8),
  ('40000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'Judge Two', 6);
insert into rooms (id, tournament_id, name) values
  ('50000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Room 1');
insert into rounds (id, tournament_id, seq, name, abbreviation, draw_method) values
  ('60000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 1, 'Round 1', 'R1', 'random');
insert into debates (id, round_id, room_id, room_rank) values
  ('70000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', 1);
insert into debate_teams (debate_id, round_id, team_id, side) values
  ('70000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'gov'),
  ('70000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 'opp');
insert into debate_adjudicators (debate_id, round_id, adjudicator_id, role) values
  ('70000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'chair');

-- Helper: assert that a statement fails ---------------------------------------
create function pg_temp.expect_error(stmt text, label text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    return;
  end;
  raise exception 'expected failure but succeeded: %', label;
end $$;

-- Integrity ------------------------------------------------------------------
select pg_temp.expect_error($$insert into debate_teams (debate_id, round_id, team_id, side) values
  ('70000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','gov')$$,
  'same side twice in a debate');
select pg_temp.expect_error($$insert into debate_teams (debate_id, round_id, team_id, side) values
  ('70000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000009','og')$$,
  'team from another tournament');
select pg_temp.expect_error($$insert into debate_adjudicators (debate_id, round_id, adjudicator_id, role) values
  ('70000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000002','chair')$$,
  'two chairs');
select pg_temp.expect_error($$insert into teams (tournament_id, institution_id, name) values
  ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000009','Cross-tournament inst')$$,
  'institution from another tournament');
select pg_temp.expect_error($$insert into conflicts (tournament_id, adjudicator_id, kind) values
  ('10000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','personal')$$,
  'conflict with no target');

-- One active ballot per judge per debate; superseded versions allowed.
insert into ballots (id, debate_id, adjudicator_id, winner_side) values
  ('80000000-0000-0000-0000-000000000001','70000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','gov');
select pg_temp.expect_error($$insert into ballots (debate_id, adjudicator_id, winner_side) values
  ('70000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','opp')$$,
  'second active ballot');
update ballots set status = 'superseded' where id = '80000000-0000-0000-0000-000000000001';
insert into ballots (debate_id, adjudicator_id, version, winner_side) values
  ('70000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001', 2, 'opp');

-- Audit log is append-only.
insert into audit_log (tournament_id, action, entity_type) values ('10000000-0000-0000-0000-000000000001','test','x');
select pg_temp.expect_error($$update audit_log set action = 'tampered'$$, 'audit update');

-- Tokens are generated and unique.
do $$ begin
  if (select count(distinct access_token) from adjudicators where length(access_token) >= 43) <> 2 then
    raise exception 'access tokens not generated';
  end if;
end $$;

-- RLS -------------------------------------------------------------------------
grant execute on function pg_temp.expect_error(text, text) to anon, authenticated;

-- Director sees their tournament, not the other one.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ begin
  if (select count(*) from tournaments) <> 1 then raise exception 'director should see exactly 1 tournament'; end if;
  if (select count(*) from teams) <> 2 then raise exception 'director should see 2 teams'; end if;
end $$;
-- Creating a tournament makes the creator its director.
insert into tournaments (slug, name) values ('new-one', 'New One');
do $$ begin
  if (select count(*) from tournaments) <> 2 then raise exception 'creator should see the new tournament'; end if;
end $$;

-- Stranger sees nothing and cannot write.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  if (select count(*) from tournaments) <> 0 then raise exception 'stranger sees tournaments'; end if;
  if (select count(*) from adjudicators) <> 0 then raise exception 'stranger sees adjudicators'; end if;
end $$;
select pg_temp.expect_error($$insert into teams (tournament_id, name) values ('10000000-0000-0000-0000-000000000001','Sneaky')$$,
  'stranger insert team');
reset role;

-- Anonymous: no table access, only released data via views.
set role anon;
reset request.jwt.claim.sub;
select pg_temp.expect_error($$select * from adjudicators$$, 'anon reads adjudicators table');
select pg_temp.expect_error($$select * from tournaments$$, 'anon reads tournaments table');
do $$ begin
  if (select count(*) from public_draw) <> 0 then raise exception 'draft draw is public'; end if;
  if (select count(*) from public_tournaments) < 2 then raise exception 'tournaments not listed publicly'; end if;
end $$;
reset role;

update rounds set status = 'released' where id = '60000000-0000-0000-0000-000000000001';
set role anon;
do $$ begin
  if (select count(*) from public_draw) <> 1 then raise exception 'released draw not public'; end if;
  if (select count(*) from public_motions) <> 0 then raise exception 'motion visible before motion release'; end if;
  if exists (select 1 from information_schema.columns where table_name like 'public_%' and column_name = 'access_token') then
    raise exception 'access token leaked through a public view';
  end if;
end $$;
reset role;

-- Silent rounds: results hidden until revealed.
insert into debate_team_results (debate_id, round_id, team_id, side, points, win) values
  ('70000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','gov',1,true);
update rounds set status = 'confirmed', is_silent = true where id = '60000000-0000-0000-0000-000000000001';
set role anon;
do $$ begin
  if (select count(*) from public_team_results) <> 0 then raise exception 'silent results leaked'; end if;
end $$;
reset role;
update rounds set results_revealed_at = now() where id = '60000000-0000-0000-0000-000000000001';
set role anon;
do $$ begin
  if (select count(*) from public_team_results) <> 1 then raise exception 'revealed results not public'; end if;
end $$;
reset role;

-- Privileges (0004): views are read-only; judge RPC is server-only.
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
select pg_temp.expect_error($$insert into public_tournaments (id, slug, name, format) values (gen_random_uuid(), 'x', 'x', 'ap')$$, 'write through public view');
select pg_temp.expect_error($$update public_tournaments set name = 'hacked'$$, 'update through public view');
select pg_temp.expect_error($$select judge_submit_ballot('x', gen_random_uuid(), gen_random_uuid(), 'gov', '[]'::jsonb, null, '[]'::jsonb)$$, 'authenticated calls judge RPC');
reset role;
