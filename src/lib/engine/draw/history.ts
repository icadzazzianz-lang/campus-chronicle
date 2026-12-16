import type { FormatDefinition, Side } from "../formats";
import type { Id, PastDebate } from "../types";

/** Teams each team has faced (with multiplicity). */
export function opponentsMap(history: PastDebate[]): Map<Id, Map<Id, number>> {
  const out = new Map<Id, Map<Id, number>>();
  for (const d of history) {
    for (const a of d.teams) {
      for (const b of d.teams) {
        if (a.teamId === b.teamId) continue;
        if (!out.has(a.teamId)) out.set(a.teamId, new Map());
        const m = out.get(a.teamId)!;
        m.set(b.teamId, (m.get(b.teamId) ?? 0) + 1);
      }
    }
  }
  return out;
}

/** How many times each team has had each side. */
export function sideCounts(history: PastDebate[], format: FormatDefinition): Map<Id, Record<Side, number>> {
  const out = new Map<Id, Record<Side, number>>();
  for (const d of history) {
    for (const t of d.teams) {
      if (!out.has(t.teamId)) {
        out.set(t.teamId, Object.fromEntries(format.sides.map((s) => [s, 0])) as Record<Side, number>);
      }
      const rec = out.get(t.teamId)!;
      rec[t.side] = (rec[t.side] ?? 0) + 1;
    }
  }
  return out;
}

/** Number of times each judge has seen each team. Key: `${adjId}|${teamId}`. */
export function judgeTeamCounts(history: PastDebate[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const d of history) {
    for (const a of d.adjudicatorIds) {
      for (const t of d.teams) {
        const k = `${a}|${t.teamId}`;
        out.set(k, (out.get(k) ?? 0) + 1);
      }
    }
  }
  return out;
}
