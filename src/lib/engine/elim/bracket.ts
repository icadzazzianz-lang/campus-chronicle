/**
 * Break and elimination brackets.
 *
 * Two-team formats: a single-elimination bracket of size P = next power of
 * two ≥ N. Seeds are placed in standard order (1 and 2 can only meet in the
 * final). Seeds above N are byes, so N = 12 gives a partial first round in
 * which seeds 1–4 advance without debating.
 *
 * BP: N must be 4 × a power of two. Rooms of four, the top two advance;
 * first-round rooms are seeded 1/8/9/16, 2/7/10/15, … (snake).
 */
import type { FormatDefinition, Side } from "../formats";
import type { TeamStanding } from "../results/standings";
import type { Id } from "../types";

export interface BreakEntry {
  teamId: Id;
  seed: number;
}

/** Top `size` teams by prelim rank. Teams tied across the cut are flagged. */
export function computeBreak(standings: TeamStanding[], size: number): { entries: BreakEntry[]; tieAtCut: boolean } {
  const entries = standings.slice(0, size).map((s, i) => ({ teamId: s.teamId, seed: i + 1 }));
  const last = standings[size - 1];
  const next = standings[size];
  return { entries, tieAtCut: !!(last && next && last.rank === next.rank) };
}

/** Standard bracket order for P (power of two): [1, P, P/2+1, P/2, ...]. */
export function seedOrder(p: number): number[] {
  let order = [1];
  while (order.length < p) {
    const m = order.length * 2;
    order = order.flatMap((s) => [s, m + 1 - s]);
  }
  return order;
}

export function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

export function elimRoundName(teamsRemaining: number, partial = false): string {
  const names: Record<number, string> = { 2: "Grand Final", 4: "Semifinals", 8: "Quarterfinals", 16: "Octofinals", 32: "Double Octofinals", 64: "Triple Octofinals" };
  const base = names[teamsRemaining] ?? `Round of ${teamsRemaining}`;
  return partial ? `Partial ${base}` : base;
}

export interface ElimDebatePlan {
  /** Position in the bracket for this round (0-based). */
  slot: number;
  teams: { teamId: Id; seed: number; side: Side }[];
}

export interface ElimRoundPlan {
  name: string;
  debates: ElimDebatePlan[];
  /** Teams advancing without debating this round. */
  byes: BreakEntry[];
  /** True when the tournament has a champion and no round is needed. */
  done: boolean;
  champion?: Id;
}

/** Result of a completed elim debate: who advanced, by slot. */
export interface ElimResult {
  slot: number;
  advancing: Id[];
}

/**
 * Plans the next elimination round from the break and the results of the
 * elimination rounds already played (in order).
 */
export function planElimRound(
  format: FormatDefinition,
  breakEntries: BreakEntry[],
  completedRounds: ElimResult[][],
  higherSeedSide: "first" | "second" = "first",
): ElimRoundPlan {
  const perRoom = format.sides.length;
  const advancePerRoom = perRoom / 2;
  const n = breakEntries.length;
  const seedOf = new Map(breakEntries.map((b) => [b.teamId, b.seed]));
  const bySeed = new Map(breakEntries.map((b) => [b.seed, b.teamId]));

  // `slots` holds the bracket in order; null = bye.
  let slots: (Id | null)[];
  if (perRoom === 2) {
    const p = nextPowerOfTwo(n);
    slots = seedOrder(p).map((s) => bySeed.get(s) ?? null);
  } else {
    const rooms = n / 4;
    if (!Number.isInteger(rooms) || nextPowerOfTwo(rooms) !== rooms) {
      throw new Error(`BP break must be 4, 8, 16, 32… teams (got ${n})`);
    }
    const groups: Id[][] = Array.from({ length: rooms }, () => []);
    for (let s = 1; s <= n; s++) {
      const lap = Math.floor((s - 1) / rooms);
      const i = (s - 1) % rooms;
      groups[lap % 2 === 0 ? i : rooms - 1 - i].push(bySeed.get(s)!);
    }
    // Order rooms so that seeds 1 and 2 meet as late as possible.
    const order = seedOrder(rooms).map((s) => s - 1);
    slots = order.flatMap((g) => groups[g]);
  }

  // Replay completed rounds.
  for (const round of completedRounds) {
    const results = new Map(round.map((r) => [r.slot, r.advancing]));
    const next: (Id | null)[] = [];
    for (let k = 0; k * perRoom < slots.length; k++) {
      const group = slots.slice(k * perRoom, (k + 1) * perRoom);
      const present = group.filter((x): x is Id => x !== null);
      if (present.length === perRoom) {
        const adv = results.get(k);
        if (!adv) throw new Error(`Missing result for elimination slot ${k}`);
        next.push(...adv);
      } else {
        // Bye (two-team brackets only): the present team advances.
        next.push(...present.slice(0, advancePerRoom));
        while (next.length % advancePerRoom !== 0) next.push(null);
      }
    }
    slots = next;
  }

  // The caller passes a single advancing team for a final (BP final: the winner).
  const live = slots.filter((x): x is Id => x !== null);
  if (live.length <= 1) {
    return { name: "", debates: [], byes: [], done: true, champion: live[0] };
  }

  const debates: ElimDebatePlan[] = [];
  const byes: BreakEntry[] = [];
  for (let k = 0; k * perRoom < slots.length; k++) {
    const group = slots.slice(k * perRoom, (k + 1) * perRoom);
    const present = group.filter((x): x is Id => x !== null);
    if (present.length < perRoom) {
      for (const id of present) byes.push({ teamId: id, seed: seedOf.get(id)! });
      continue;
    }
    // Higher seed (smaller number) gets the first side by default.
    const bySeedAsc = [...present].sort((a, b) => seedOf.get(a)! - seedOf.get(b)!);
    const ordered = higherSeedSide === "first" || perRoom !== 2 ? bySeedAsc : [...bySeedAsc].reverse();
    debates.push({
      slot: k,
      teams: ordered.map((id, i) => ({ teamId: id, seed: seedOf.get(id)!, side: format.sides[i] })),
    });
  }
  const remaining = slots.length;
  return { name: elimRoundName(remaining, byes.length > 0), debates, byes, done: false };
}
