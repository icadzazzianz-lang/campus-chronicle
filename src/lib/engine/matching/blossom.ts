import blossom from "edmonds-blossom";

/**
 * Minimum-cost perfect matching on a general (non-bipartite) graph, via
 * Edmonds' blossom algorithm (maximum-weight, max-cardinality matching on
 * transformed weights).
 *
 * @param n     number of vertices (must be even for a perfect matching)
 * @param cost  cost(i, j) for i < j; return `null` to forbid the edge
 * @returns     pairs [i, j] with i < j, or null if no perfect matching exists
 */
export function minCostPerfectMatching(
  n: number,
  cost: (i: number, j: number) => number | null,
): [number, number][] | null {
  if (n === 0) return [];
  if (n % 2 === 1) return null;
  const edges: [number, number, number][] = [];
  let maxCost = 0;
  const raw: [number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const c = cost(i, j);
      if (c === null) continue;
      if (!Number.isFinite(c) || c < 0) throw new Error(`cost(${i},${j}) must be a finite non-negative number, got ${c}`);
      raw.push([i, j, c]);
      if (c > maxCost) maxCost = c;
    }
  }
  // Integer weights keep the algorithm exact. Any perfect matching has n/2
  // edges, so maximising Σ(K − cost) with max cardinality = minimising Σ cost.
  const K = Math.round(maxCost) + 1;
  for (const [i, j, c] of raw) edges.push([i, j, K - Math.round(c)]);
  const mate = blossom(edges, true);
  const pairs: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const m = mate[i];
    if (m === undefined || m < 0) return null;
    if (i < m) pairs.push([i, m]);
  }
  return pairs;
}
