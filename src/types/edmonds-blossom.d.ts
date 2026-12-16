declare module "edmonds-blossom" {
  /** Maximum-weight matching. edges: [i, j, weight]. Returns mate array (-1 = unmatched). */
  export default function blossom(edges: [number, number, number][], maxCardinality?: boolean): number[];
}
