/**
 * Draw generation.
 *
 * Two-team formats (AP, WSDC): the pairing is a minimum-cost perfect matching
 * (Edmonds' blossom) over all teams. Rules become costs:
 *
 *   rematch (hard)                        1e8   — only used if unavoidable, then flagged
 *   same institution, hard                1e7   — only used if unavoidable, then flagged
 *   different brackets (per bracket gap)  1e5   — only if constraints force it
 *   same institution, soft                5e3
 *   side imbalance                        1000 × Σ balance² after
 *   position within bracket               (fold / high-high deviation)²
 *
 * Odd brackets are fixed first by pulling up the lowest-ranked team of the
 * next bracket down, so the matching then pairs within brackets.
 *
 * BP: brackets are filled to multiples of four by pull-ups, rooms are formed
 * in rank order within brackets and improved by swaps (institution clashes),
 * then positions are assigned with the Hungarian algorithm to balance
 * OG/OO/CG/CO history.
 */
import type { FormatDefinition, Side } from "../formats";
import type { TournamentConfig } from "../config";
import type { Rng } from "../rng";
import type { DrawDebate, DrawWarning, Id, PastDebate, TeamInfo } from "../types";
import { minCostPerfectMatching } from "../matching/blossom";
import { hungarian } from "../matching/hungarian";
import { opponentsMap, sideCounts } from "./history";

export interface RankedTeam {
  teamId: Id;
  /** Current points (wins or BP team points). */
  points: number;
}

export interface DrawRequest {
  format: FormatDefinition;
  config: Pick<TournamentConfig, "pairing">;
  teams: TeamInfo[];
  history: PastDebate[];
  rng: Rng;
  /**
   * "random" | "seeded" for round 1; "power" needs `standings`
   * (all active teams, best first).
   */
  method: "random" | "seeded" | "power";
  standings?: RankedTeam[];
}

export interface DrawResult {
  debates: DrawDebate[];
  warnings: DrawWarning[];
  /** Teams pulled up into a higher bracket this round. */
  pullUps: Id[];
}

export const COST = {
  rematch: 1e8,
  institutionHard: 1e7,
  bracket: 1e5,
  institutionSoft: 5e3,
  side: 1000,
} as const;

export function generateDraw(req: DrawRequest): DrawResult {
  const n = req.teams.length;
  const perRoom = req.format.sides.length;
  if (n === 0) return { debates: [], warnings: [], pullUps: [] };
  if (n % perRoom !== 0) {
    return {
      debates: [],
      pullUps: [],
      warnings: [{
        severity: "error",
        code: "odd_teams",
        message: `${n} active teams cannot be split into rooms of ${perRoom}. Add ${perRoom - (n % perRoom)} swing team(s).`,
      }],
    };
  }
  return perRoom === 2 ? drawTwoTeam(req) : drawBP(req);
}

// ---------------------------------------------------------------------------
// Brackets
// ---------------------------------------------------------------------------
interface Placed {
  teamId: Id;
  points: number;
  bracket: number; // index, 0 = top
  pos: number; // position within the (adjusted) bracket
  size: number; // adjusted bracket size
}

/**
 * Groups ranked teams into brackets by points, then makes each bracket a
 * multiple of `unit` by pulling up the lowest-ranked teams from below.
 */
export function bracketise(standings: RankedTeam[], unit: number): { placed: Placed[]; pullUps: Id[] } {
  const groups: RankedTeam[][] = [];
  for (const t of standings) {
    const last = groups[groups.length - 1];
    if (last && last[0].points === t.points) last.push(t);
    else groups.push([t]);
  }
  const pullUps: Id[] = [];
  for (let i = 0; i < groups.length; i++) {
    while (groups[i].length % unit !== 0) {
      // Find the next non-empty bracket below.
      let j = i + 1;
      while (j < groups.length && groups[j].length === 0) j++;
      if (j >= groups.length) break; // only possible if total is not a multiple of unit
      const pulled = groups[j].pop()!; // lowest-ranked team of that bracket
      groups[i].push(pulled);
      pullUps.push(pulled.teamId);
    }
  }
  const placed: Placed[] = [];
  let b = 0;
  for (const g of groups) {
    if (g.length === 0) continue;
    g.forEach((t, pos) => placed.push({ teamId: t.teamId, points: t.points, bracket: b, pos, size: g.length }));
    b++;
  }
  return { placed, pullUps };
}

// ---------------------------------------------------------------------------
// Two-team formats
// ---------------------------------------------------------------------------
function drawTwoTeam(req: DrawRequest): DrawResult {
  const { format, config, history, rng } = req;
  const [first, second] = format.sides;
  const teamById = new Map(req.teams.map((t) => [t.id, t]));
  const opp = opponentsMap(history);
  const sides = sideCounts(history, format);
  const balance = (id: Id) => {
    const c = sides.get(id);
    return c ? (c[first] ?? 0) - (c[second] ?? 0) : 0;
  };

  // Order teams and assign brackets/positions.
  let placed: Placed[];
  let pullUps: Id[] = [];
  if (req.method === "power") {
    if (!req.standings) throw new Error("power pairing needs standings");
    const r = bracketise(req.standings.filter((s) => teamById.has(s.teamId)), 2);
    placed = r.placed;
    pullUps = r.pullUps;
  } else if (req.method === "seeded") {
    const seeded = req.teams.filter((t) => t.seed != null).sort((a, b) => a.seed! - b.seed!);
    const rest = rng.shuffle(req.teams.filter((t) => t.seed == null));
    const order = [...seeded, ...rest];
    placed = order.map((t, pos) => ({ teamId: t.id, points: 0, bracket: 0, pos, size: order.length }));
  } else {
    placed = rng.shuffle(req.teams).map((t, pos) => ({ teamId: t.id, points: 0, bracket: 0, pos, size: req.teams.length }));
  }

  const noise = placed.map(() => placed.map(() => rng.int(1000)));
  const instHard = config.pairing.institutionConflict === "hard";
  const cost = (i: number, j: number): number => {
    const a = placed[i], b = placed[j];
    const ta = teamById.get(a.teamId)!, tb = teamById.get(b.teamId)!;
    let c = 0;
    if (opp.get(a.teamId)?.has(b.teamId)) c += COST.rematch;
    if (ta.institutionId && ta.institutionId === tb.institutionId) c += instHard ? COST.institutionHard : COST.institutionSoft;
    if (req.method === "power") {
      if (a.bracket !== b.bracket) c += COST.bracket * Math.abs(a.bracket - b.bracket);
      else c += positionCost(a.pos, b.pos, a.size, config.pairing.method);
      c += COST.side * sideCost(balance(a.teamId), balance(b.teamId));
    } else if (req.method === "seeded") {
      // Top half meets bottom half: seed k vs seed k + n/2.
      c += (Math.abs(a.pos - b.pos) - a.size / 2) ** 2 + (noise[i][j] % 3);
    } else {
      c += noise[i][j];
    }
    return c;
  };

  const pairs = minCostPerfectMatching(placed.length, cost);
  if (!pairs) throw new Error("No pairing found"); // complete graph: cannot happen

  const debates: DrawDebate[] = pairs.map(([i, j]) => {
    const a = placed[i], b = placed[j];
    // Side: whoever is owed the first side gets it; ties broken randomly.
    const ba = balance(a.teamId), bb = balance(b.teamId);
    const aFirst = ba < bb ? true : ba > bb ? false : rng.next() < 0.5;
    const [g, o] = aFirst ? [a, b] : [b, a];
    return {
      roomRank: 0,
      bracket: Math.max(a.points, b.points),
      teams: [{ teamId: g.teamId, side: first }, { teamId: o.teamId, side: second }],
      roomId: null,
      adjudicators: [],
      _order: Math.min(a.bracket * 1e6 + a.pos, b.bracket * 1e6 + b.pos),
    } as DrawDebate & { _order: number };
  });
  return finish(debates, pullUps);
}

/** Squared deviation from the ideal partner in the bracket. */
export function positionCost(p: number, q: number, size: number, method: "fold" | "high_high"): number {
  if (method === "fold") return (p + q - (size - 1)) ** 2;
  return (Math.abs(p - q) - 1) ** 2;
}

/**
 * Side imbalance after the best side assignment for a pair, where balance =
 * (#first side − #second side): the sum of squared balances afterwards.
 * (1, −1) → 0 (each gets the side it is owed); (1, 1) → 4 (one team ends ±2).
 */
export function sideCost(ba: number, bb: number): number {
  const aFirst = (ba + 1) ** 2 + (bb - 1) ** 2;
  const bFirst = (ba - 1) ** 2 + (bb + 1) ** 2;
  return Math.min(aFirst, bFirst);
}

function finish(debates: (DrawDebate & { _order?: number })[], pullUps: Id[]): DrawResult {
  debates.sort((x, y) => y.bracket - x.bracket || (x._order ?? 0) - (y._order ?? 0));
  const clean = debates.map((d, i) => {
    const { _order, ...rest } = d;
    void _order;
    return { ...rest, roomRank: i + 1 };
  });
  return { debates: clean, warnings: [], pullUps };
}

// ---------------------------------------------------------------------------
// British Parliamentary
// ---------------------------------------------------------------------------
function drawBP(req: DrawRequest): DrawResult {
  const { format, history, rng, config } = req;
  const teamById = new Map(req.teams.map((t) => [t.id, t]));
  let placed: Placed[];
  let pullUps: Id[] = [];
  if (req.method === "power") {
    if (!req.standings) throw new Error("power pairing needs standings");
    const r = bracketise(req.standings.filter((s) => teamById.has(s.teamId)), 4);
    placed = r.placed;
    pullUps = r.pullUps;
  } else {
    const order = req.method === "seeded"
      ? [...req.teams.filter((t) => t.seed != null).sort((a, b) => a.seed! - b.seed!), ...rng.shuffle(req.teams.filter((t) => t.seed == null))]
      : rng.shuffle(req.teams);
    placed = order.map((t, pos) => ({ teamId: t.id, points: 0, bracket: 0, pos, size: order.length }));
  }

  // Rooms: consecutive fours within each bracket (seeded R1: snake so seeds spread).
  let rooms: Placed[][] = [];
  if (req.method === "seeded") {
    const k = placed.length / 4;
    rooms = Array.from({ length: k }, () => []);
    placed.forEach((p, i) => {
      const lap = Math.floor(i / k);
      const idx = lap % 2 === 0 ? i % k : k - 1 - (i % k);
      rooms[idx].push(p);
    });
  } else {
    for (let i = 0; i < placed.length; i += 4) rooms.push(placed.slice(i, i + 4));
  }

  // Improve by swapping teams between rooms of the same bracket.
  const opp = opponentsMap(history);
  const instWeight = config.pairing.institutionConflict === "hard" ? COST.institutionHard : COST.institutionSoft;
  const roomCost = (room: Placed[]) => {
    let c = 0;
    for (let i = 0; i < room.length; i++) {
      for (let j = i + 1; j < room.length; j++) {
        const a = teamById.get(room[i].teamId)!, b = teamById.get(room[j].teamId)!;
        if (a.institutionId && a.institutionId === b.institutionId) c += instWeight;
        c += 10 * (opp.get(a.id)?.get(b.id) ?? 0); // prefer fresh room-mates
      }
    }
    return c;
  };
  for (let pass = 0; pass < 20; pass++) {
    let improved = false;
    for (let r1 = 0; r1 < rooms.length; r1++) {
      for (let r2 = r1 + 1; r2 < rooms.length; r2++) {
        for (let i = 0; i < 4; i++) {
          for (let j = 0; j < 4; j++) {
            const x = rooms[r1][i], y = rooms[r2][j];
            if (req.method === "power" && x.bracket !== y.bracket) continue;
            const before = roomCost(rooms[r1]) + roomCost(rooms[r2]);
            rooms[r1][i] = y; rooms[r2][j] = x;
            const after = roomCost(rooms[r1]) + roomCost(rooms[r2]);
            if (after < before) improved = true;
            else { rooms[r1][i] = x; rooms[r2][j] = y; }
          }
        }
      }
    }
    if (!improved) break;
  }

  // Positions: Hungarian on marginal position-repeat cost.
  const counts = sideCounts(history, format);
  const debates: (DrawDebate & { _order: number })[] = rooms.map((room) => {
    const matrix = room.map((p) =>
      format.sides.map((s) => {
        const c = counts.get(p.teamId)?.[s] ?? 0;
        return (2 * c + 1) * 100 + rng.int(10);
      }),
    );
    const assign = hungarian(matrix);
    const teams = room.map((p, i) => ({ teamId: p.teamId, side: format.sides[assign[i]] as Side }));
    teams.sort((a, b) => format.sides.indexOf(a.side) - format.sides.indexOf(b.side));
    return {
      roomRank: 0,
      bracket: Math.max(...room.map((p) => p.points)),
      teams,
      roomId: null,
      adjudicators: [],
      _order: Math.min(...room.map((p) => p.bracket * 1e6 + p.pos)),
    };
  });
  return finish(debates, pullUps);
}
