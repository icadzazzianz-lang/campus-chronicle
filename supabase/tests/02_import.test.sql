\set ON_ERROR_STOP 1
-- apply_import: runs as the director, resolves references, writes audit.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1', 'importer@test');
insert into tournaments (id, slug, name) values ('10000000-0000-0000-0000-0000000000a1', 'import-cup', 'Import Cup');
insert into tournament_members values ('10000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'tab_director', now());

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';

select apply_import('10000000-0000-0000-0000-0000000000a1', 'teams', $${
  "institutions": [{"name": "Alpha University", "code": "ALPHA"}],
  "teams": [
    {"name": "Alpha A", "code": null, "institution_code": "alpha", "seed": 1, "is_swing": false,
     "speakers": [{"name": "A1", "email": null}, {"name": "A2", "email": "a2@x.io"}, {"name": "A3", "email": null}]},
    {"name": "Indie", "code": "IND", "institution_code": null, "seed": null, "is_swing": false,
     "speakers": [{"name": "I1", "email": null}]}
  ]}$$::jsonb);

select apply_import('10000000-0000-0000-0000-0000000000a1', 'adjudicators', $${
  "adjudicators": [
    {"name": "Judge A", "institution_code": "ALPHA", "rating": 7.5, "is_independent": false, "email": null},
    {"name": "Judge B", "institution_code": null, "rating": 5, "is_independent": true, "email": null}
  ]}$$::jsonb);

select apply_import('10000000-0000-0000-0000-0000000000a1', 'conflicts', $${
  "conflicts": [
    {"judge": "Judge B", "type": "team", "team": "Alpha A", "institution_code": null, "other_judge": null, "note": "coach"},
    {"judge": "Judge B", "type": "judge", "team": null, "institution_code": null, "other_judge": "judge a", "note": null}
  ]}$$::jsonb);

do $$ begin
  if (select count(*) from teams where tournament_id = '10000000-0000-0000-0000-0000000000a1') <> 2 then raise exception 'teams'; end if;
  if (select count(*) from speakers s join teams t on t.id = s.team_id where t.name = 'Alpha A') <> 3 then raise exception 'speakers'; end if;
  if (select order_hint from speakers where name = 'A3') <> 3 then raise exception 'speaker order'; end if;
  if (select i.code from teams t join institutions i on i.id = t.institution_id where t.name = 'Alpha A') <> 'ALPHA' then raise exception 'institution link'; end if;
  if (select count(*) from conflicts where tournament_id = '10000000-0000-0000-0000-0000000000a1') <> 2 then raise exception 'conflicts'; end if;
  if (select count(*) from audit_log where tournament_id = '10000000-0000-0000-0000-0000000000a1' and action like 'import.%') <> 3 then raise exception 'audit'; end if;
end $$;

-- Unknown institution code: whole import rolls back.
do $$ begin
  begin
    perform apply_import('10000000-0000-0000-0000-0000000000a1', 'teams', $j${
      "teams": [{"name": "Ghost", "institution_code": "NOPE", "seed": null, "is_swing": false, "speakers": []}]}$j$::jsonb);
    raise exception 'should have failed';
  exception when foreign_key_violation then null;
  end;
  if exists (select 1 from teams where name = 'Ghost') then raise exception 'partial import'; end if;
end $$;

-- Stranger cannot import.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  begin
    perform apply_import('10000000-0000-0000-0000-0000000000a1', 'rooms', '{"rooms":[{"name":"X","priority":0}]}');
    raise exception 'stranger import succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
