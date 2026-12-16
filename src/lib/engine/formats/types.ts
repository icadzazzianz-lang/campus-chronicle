/**
 * A debate format is pure data. Scoring, validation and pairing code reads
 * these definitions instead of branching on the format name.
 */
export type Side = "gov" | "opp" | "og" | "oo" | "cg" | "co" | "prop";

export type FormatId = "ap" | "bp" | "wsdc";

export interface FormatDefinition {
  id: FormatId;
  name: string;
  /** Sides in speaking/display order. Length = teams per debate. */
  sides: readonly Side[];
  sideLabels: Readonly<Partial<Record<Side, string>>>;
  /** Substantive speakers per team. */
  speakersPerTeam: number;
  /** Labels for substantive positions, index 0 = position 1. */
  positionLabels: readonly string[];
  /** Whether each team gives a reply speech. */
  hasReply: boolean;
  /**
   * Which substantive positions may deliver the reply (1-based).
   * AP/WSDC: first or second speaker, never the last.
   */
  replyEligiblePositions: readonly number[];
  /**
   * How a debate is decided:
   *  - "winner": one winning side (2-team formats)
   *  - "ranks":  full ranking of all teams (BP)
   */
  resultType: "winner" | "ranks";
  /** Team points awarded by finishing rank (index 0 = 1st). AP: [1,0]. BP: [3,2,1,0]. */
  pointsByRank: readonly number[];
}

export const teamsPerDebate = (f: FormatDefinition) => f.sides.length;
