/**
 * Creates a fake 24-team Asian Parliamentary tournament and plays it end to
 * end through the same services the app uses: imports, round 1 draw, judge
 * ballots (random but valid, with split panels), results, power-paired
 * rounds, the break and elimination rounds up to a champion.
 *
 *   npx tsx scripts/seed-simulate.ts [--slug demo-open] [--teams 24] [--rounds 5]
 *                                    [--owner-email you@example.com] [--stop-after 3]
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (reads .env.local).
 * --owner-email adds that (already signed-up) user as tab director so the
 * tournament shows up in their tab room.
 * --stop-after N stops once round N's draw is released (to try the judge pages).
 */
import { readFileSync, existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { loadState, debatesOf, teamStandings, speakerStandings, type TournamentState } from "../src/lib/services/state";
import { advanceRound, setMotion, startTournament, generateBreak } from "../src/lib/services/rounds";
import { submitJudgeBallot } from "../src/lib/services/ballots";
import { createNextElimRound } from "../src/lib/services/draw";
import { parseTournamentConfig } from "../src/lib/engine/config";
import { createRng } from "../src/lib/engine/rng";
import type { ScoreEntry } from "../src/lib/engine/ballot/validate";
import type { Side } from "../src/lib/engine/formats";

// ---- env & args ---------------------------------------------------------------
if (existsSync(".env.local")) {
  for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
const arg = (name: string, def?: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : def;
};
const SLUG = arg("slug", "demo-open")!;
const N_TEAMS = Number(arg("teams", "24"));
const N_ROUNDS = Number(arg("rounds", "5"));
const STOP_AFTER = arg("stop-after") ? Number(arg("stop-after")) : null;
const OWNER_EMAIL = arg("owner-email");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (e.g. in .env.local).");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const rng = createRng(20261216);

const FIRST = ["Aisha", "Ben", "Chloe", "Dev", "Ema", "Farid", "Gina", "Hari", "Ivy", "Jon", "Kara", "Leo", "Mia", "Noor", "Omar", "Priya", "Quinn", "Rui", "Sara", "Tomas", "Uma", "Vik", "Wen", "Yusuf", "Zara"];
const LAST = ["Rahman", "Ong", "Tan", "Patel", "Sato", "Noor", "Lim", "Das", "Chen", "Kim", "Wu", "Park", "Lee", "Ng", "Costa", "Ali", "Singh", "Lopez", "Ito", "Khan"];
const INSTITUTIONS = ["Northbridge University", "Eastfield College", "Southgate Institute", "Westmere University", "Central Polytechnic", "Harbour University", "Lakeside College", "Summit University"];
const name = () => `${FIRST[rng.int(FIRST.length)]} ${LAST[rng.int(LAST.length)]}`;

function log(msg: string) {
  console.log(`[seed] ${msg}`);
}

async function main() {
  // ---- tournament -----------------------------------------------------------------
  const { data: old } = await db.from("tournaments").select("id").eq("slug", SLUG).maybeSingle();
  if (old) {
    log(`deleting existing tournament "${SLUG}"`);
    const { error } = await db.from("tournaments").delete().eq("id", old.id);
    if (error) throw new Error(error.message);
  }
  const config = parseTournamentConfig("ap", { prelimRounds: N_ROUNDS, breakSize: 8, silentRounds: [] });
  const { data: t, error: te } = await db
    .from("tournaments")
    .insert({ slug: SLUG, name: "Demo Open (simulated)", format: "ap", config })
    .select("id")
    .single();
  if (te) throw new Error(te.message);
  const tid: string = t.id;
  log(`created tournament ${SLUG} (${tid})`);

  if (OWNER_EMAIL) {
    const { data: users, error } = await db.auth.admin.listUsers({ perPage: 1000 });
    const user = users?.users.find((u) => u.email?.toLowerCase() === OWNER_EMAIL.toLowerCase());
    if (error || !user) {
      log(`could not find a user with email ${OWNER_EMAIL}; log in to the app once first, then re-run`);
    } else {
      await db.from("tournament_members").insert({ tournament_id: tid, user_id: user.id, role: "tab_director" });
      log(`${OWNER_EMAIL} is tab director`);
    }
  }

  // ---- participants (through the same import function the app uses) ---------------
  const codes = INSTITUTIONS.map((n) => n.split(" ")[0].slice(0, 5).toUpperCase());
  const teams = Array.from({ length: N_TEAMS }, (_, i) => {
    const inst = i % INSTITUTIONS.length;
    const letter = String.fromCharCode(65 + Math.floor(i / INSTITUTIONS.length));
    return {
      name: `${INSTITUTIONS[inst].split(" ")[0]} ${letter}`,
      code: null,
      institution_code: codes[inst],
      seed: null,
      is_swing: false,
      speakers: [name(), name(), name()].map((n, k) => ({ name: `${n} ${i + 1}.${k + 1}`, email: null })),
    };
  });
  const nRooms = N_TEAMS / 2;
  const adjudicators = Array.from({ length: Math.round(nRooms * 1.7) }, (_, i) => ({
    name: `Judge ${name()} ${i + 1}`,
    institution_code: i % 3 === 0 ? null : codes[i % codes.length],
    rating: Math.round((4 + rng.next() * 6) * 10) / 10,
    is_independent: i % 3 === 0,
    email: null,
  }));
  const rooms = Array.from({ length: nRooms }, (_, i) => ({ name: `Room ${101 + i}`, priority: nRooms - i }));
  const imp = await db.rpc("apply_import", {
    p_tournament: tid, p_kind: "teams",
    p_payload: { institutions: INSTITUTIONS.map((n, i) => ({ name: n, code: codes[i] })), teams, adjudicators, rooms },
  });
  if (imp.error) throw new Error(imp.error.message);
  const conf = await db.rpc("apply_import", {
    p_tournament: tid, p_kind: "conflicts",
    p_payload: { conflicts: [
      { judge: adjudicators[0].name, type: "team", team: teams[5].name, institution_code: null, other_judge: null, note: "former coach" },
      { judge: adjudicators[1].name, type: "judge", team: null, institution_code: null, other_judge: adjudicators[2].name, note: null },
    ] },
  });
  if (conf.error) throw new Error(conf.error.message);
  log(`imported ${JSON.stringify(imp.data)}`);

  // Hidden "true strength" makes results realistic rather than coin flips.
  let state = await loadState(db, tid);
  const strength = new Map(state.teams.map((x) => [x.id, rng.next() * 10]));

  // ---- prelims ------------------------------------------------------------------------
  const { round: r1, draw } = await startTournament(db, tid);
  log(`Round 1 draft: ${draw.debates.length} debates, ${draw.warnings.length} warnings`);
  let roundId: string | undefined = r1.id;
  for (let seq = 1; seq <= N_ROUNDS && roundId; seq++) {
    await playRound(tid, roundId, strength, STOP_AFTER === seq);
    if (STOP_AFTER === seq) {
      log(`stopped after releasing round ${seq}; judge links are on the Participants page`);
      return;
    }
    const res = await advanceRound(db, tid, roundId, "confirm_results");
    log(`Round ${seq} confirmed. ${res.messages.join(" ")}`);
    if (res.nextRoundId && process.env.SEED_VERBOSE) {
      const s = await loadState(db, tid);
      const r = s.rounds.find((x) => x.id === res.nextRoundId)!;
      const { checkDraw, stateDrawToEngine } = await import("../src/lib/services/draw");
      for (const w of checkDraw(s, r, stateDrawToEngine(s, r.id))) log(`  ${w.severity}: ${w.message}`);
    }
    roundId = res.nextRoundId;
  }

  state = await loadState(db, tid);
  printStandings(state);

  // ---- break & elims --------------------------------------------------------------------
  const br = await generateBreak(db, tid);
  log(`break: ${br.entries.length} teams${br.tieAtCut ? " (tie at the cut!)" : ""}`);
  for (;;) {
    const next = await createNextElimRound(db, tid);
    if (next.done) {
      state = await loadState(db, tid);
      log(`CHAMPION: ${state.teams.find((x) => x.id === next.champion)?.name}`);
      break;
    }
    log(`${next.round!.name}: drawn`);
    await playRound(tid, next.round!.id, strength, false);
    await advanceRound(db, tid, next.round!.id, "confirm_results");
  }
}

async function playRound(tid: string, roundId: string, strength: Map<string, number>, stopAfterRelease: boolean) {
  await advanceRound(db, tid, roundId, "release_draw");
  await setMotion(db, tid, roundId, `This House would ${["ban", "subsidise", "regulate", "abolish", "tax"][rng.int(5)]} ${["social media", "private schools", "zoos", "fast fashion", "space tourism"][rng.int(5)]}`, null);
  await advanceRound(db, tid, roundId, "release_motion");
  if (stopAfterRelease) return;
  await advanceRound(db, tid, roundId, "start_debating");

  const s = await loadState(db, tid);
  const round = s.rounds.find((r) => r.id === roundId)!;
  const resultOnly = round.stage === "elim" && !s.config.elims.recordSpeakerScores;
  let splits = 0;
  for (const d of debatesOf(s, roundId)) {
    const voters = d.adjudicators.filter((a) => a.role !== "trainee");
    const winners = new Set<Side>();
    for (const a of voters) {
      const judge = s.adjudicators.find((x) => x.id === a.adjudicator_id)!;
      const ballot = randomBallot(s, d.teams, strength, resultOnly);
      winners.add(ballot.winnerSide!);
      const res = await submitJudgeBallot(db, judge.access_token, { ...ballot, debateId: d.id, clientSubmissionId: randomUUID(), feedback: null });
      if (!res.ok) throw new Error(`ballot rejected: ${res.message} ${JSON.stringify(res.issues ?? [])}`);
      // Simulate a phone retrying after a dropped connection: must be harmless.
      if (rng.next() < 0.05) {
        const again = await submitJudgeBallot(db, judge.access_token, { ...ballot, debateId: d.id, clientSubmissionId: randomUUID(), feedback: null });
        if (again.ok) throw new Error("a second ballot from the same judge was accepted");
      }
    }
    if (winners.size > 1) splits++;
  }
  log(`${round.name}: ballots in (${splits} split decision${splits === 1 ? "" : "s"})`);
}

function randomBallot(
  s: TournamentState,
  debateTeams: { side: Side; team_id: string }[],
  strength: Map<string, number>,
  resultOnly: boolean,
) {
  const { speakerScore, replyScore } = s.config;
  const perf = new Map(debateTeams.map((t) => [t.side, (strength.get(t.team_id) ?? 5) + rng.next() * 6]));
  const scores: ScoreEntry[] = [];
  if (!resultOnly) {
    for (const t of debateTeams) {
      const team = s.teams.find((x) => x.id === t.team_id)!;
      const speakers = [...team.speakers].sort((a, b) => a.order_hint - b.order_hint);
      const base = speakerScore.min + (perf.get(t.side)! / 16) * (speakerScore.max - speakerScore.min);
      for (let p = 1; p <= s.format.speakersPerTeam; p++) {
        const v = Math.round(Math.min(speakerScore.max, Math.max(speakerScore.min, base + rng.next() * 3 - 1.5)));
        scores.push({ side: t.side, position: p, isReply: false, speakerId: speakers[p - 1].id, score: v });
      }
      if (s.format.hasReply) {
        const rv = Math.round(Math.min(replyScore.max, Math.max(replyScore.min, (base / 2) + rng.next() * 2 - 1)) * 2) / 2;
        scores.push({ side: t.side, position: 1, isReply: true, speakerId: speakers[0].id, score: rv });
      }
    }
  }
  const total = (side: Side) => scores.filter((x) => x.side === side).reduce((a, b) => a + (b.score ?? 0), 0);
  const [a, b] = debateTeams.map((t) => t.side);
  if (!resultOnly && total(a) === total(b)) {
    const bump = scores.find((x) => x.side === a && !x.isReply && (x.score ?? 0) < speakerScore.max)!;
    bump.score! += 1;
  }
  const winnerSide = resultOnly ? (perf.get(a)! > perf.get(b)! ? a : b) : total(a) > total(b) ? a : b;
  return { scores, winnerSide };
}

function printStandings(s: TournamentState) {
  const names = new Map(s.teams.map((t) => [t.id, t.name]));
  const sp = new Map(s.teams.flatMap((t) => t.speakers.map((x) => [x.id, x.name] as const)));
  console.log("\nTeam standings (top 10)");
  for (const r of teamStandings(s, { confirmedOnly: true }).slice(0, 10)) {
    console.log(`  ${String(r.rank).padStart(2)}${r.tied ? "=" : " "} ${names.get(r.teamId)!.padEnd(18)} wins ${r.points}  speaks ${r.speakerTotal.toFixed(1)}  margin ${r.margin.toFixed(1)}`);
  }
  console.log("\nSpeaker tab (top 5)");
  for (const r of speakerStandings(s).slice(0, 5)) {
    console.log(`  ${String(r.rank).padStart(2)} ${sp.get(r.speakerId)!.padEnd(24)} total ${r.total.toFixed(1)}  avg ${r.average.toFixed(2)}  sd ${r.stdev.toFixed(2)}`);
  }
  console.log("");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
