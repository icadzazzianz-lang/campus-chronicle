import { describe, expect, it } from "vitest";
import { minCostPerfectMatching } from "@/lib/engine/matching/blossom";
import { hungarian } from "@/lib/engine/matching/hungarian";
import { createRng } from "@/lib/engine/rng";

function bruteMatching(n: number, cost: (i: number, j: number) => number | null): number | null {
  const used = new Array(n).fill(false);
  let best: number | null = null;
  const rec = (acc: number) => {
    const i = used.indexOf(false);
    if (i === -1) {
      if (best === null || acc < best) best = acc;
      return;
    }
    used[i] = true;
    for (let j = i + 1; j < n; j++) {
      if (used[j]) continue;
      const c = cost(i, j);
      if (c === null) continue;
      used[j] = true;
      rec(acc + c);
      used[j] = false;
    }
    used[i] = false;
  };
  rec(0);
  return best;
}

function brutePerm(cost: number[][]): number {
  const n = cost.length, m = cost[0].length;
  let best = Infinity;
  const used = new Array(m).fill(false);
  const rec = (i: number, acc: number) => {
    if (i === n) { best = Math.min(best, acc); return; }
    for (let j = 0; j < m; j++) if (!used[j]) { used[j] = true; rec(i + 1, acc + cost[i][j]); used[j] = false; }
  };
  rec(0, 0);
  return best;
}

describe("minCostPerfectMatching (blossom)", () => {
  it("matches brute force on 300 random graphs, including forbidden edges", () => {
    const rng = createRng(7);
    for (let t = 0; t < 300; t++) {
      const n = 2 * (1 + rng.int(5)); // 2..10
      const w: (number | null)[][] = Array.from({ length: n }, () => new Array(n).fill(0));
      for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++) w[i][j] = rng.next() < 0.2 ? null : rng.int(1000);
      const cost = (i: number, j: number) => w[i][j];
      const expected = bruteMatching(n, cost);
      const got = minCostPerfectMatching(n, cost);
      if (expected === null) {
        expect(got).toBeNull();
      } else {
        expect(got).not.toBeNull();
        const total = got!.reduce((s, [i, j]) => s + (w[i][j] as number), 0);
        expect(total).toBe(expected);
        expect(new Set(got!.flat()).size).toBe(n);
      }
    }
  });

  it("handles the empty and odd cases", () => {
    expect(minCostPerfectMatching(0, () => 0)).toEqual([]);
    expect(minCostPerfectMatching(3, () => 0)).toBeNull();
  });
});

describe("hungarian", () => {
  it("matches brute force on random rectangular matrices", () => {
    const rng = createRng(11);
    for (let t = 0; t < 200; t++) {
      const n = 1 + rng.int(6);
      const m = n + rng.int(3);
      const c = Array.from({ length: n }, () => Array.from({ length: m }, () => rng.int(100) - 20));
      const a = hungarian(c);
      expect(new Set(a).size).toBe(n);
      expect(a.reduce((s, j, i) => s + c[i][j], 0)).toBe(brutePerm(c));
    }
  });
});
