/**
 * Round lifecycle (mirrors the `round_status` enum in Postgres):
 *
 *   draft → released → motion_released → debating → ballots_in → confirmed
 *
 * Admins may step back one stage (e.g. un-release a draw to fix it) except
 * from `confirmed`, which is reopened explicitly via `reopen`.
 */
export const ROUND_STATUSES = [
  "draft",
  "released",
  "motion_released",
  "debating",
  "ballots_in",
  "confirmed",
] as const;
export type RoundStatus = (typeof ROUND_STATUSES)[number];

export type RoundAction =
  | "release_draw"
  | "unrelease_draw"
  | "release_motion"
  | "start_debating"
  | "mark_ballots_in"
  | "confirm_results"
  | "reopen";

const TRANSITIONS: Record<RoundAction, { from: readonly RoundStatus[]; to: RoundStatus }> = {
  release_draw: { from: ["draft"], to: "released" },
  unrelease_draw: { from: ["released"], to: "draft" },
  release_motion: { from: ["released"], to: "motion_released" },
  start_debating: { from: ["motion_released"], to: "debating" },
  // Set automatically when the last ballot arrives; admins may also set it.
  mark_ballots_in: { from: ["motion_released", "debating"], to: "ballots_in" },
  confirm_results: { from: ["ballots_in"], to: "confirmed" },
  // Re-open a confirmed round so a past ballot can be corrected.
  reopen: { from: ["confirmed"], to: "ballots_in" },
};

export function canTransition(status: RoundStatus, action: RoundAction): boolean {
  return TRANSITIONS[action].from.includes(status);
}

export function transition(status: RoundStatus, action: RoundAction): RoundStatus {
  if (!canTransition(status, action)) {
    throw new Error(`Cannot ${action} a round that is ${status}`);
  }
  return TRANSITIONS[action].to;
}

export function availableActions(status: RoundStatus): RoundAction[] {
  return (Object.keys(TRANSITIONS) as RoundAction[]).filter((a) => canTransition(status, a));
}

/** Draw visible to the public once released. */
export const isDrawPublic = (s: RoundStatus) => ROUND_STATUSES.indexOf(s) >= ROUND_STATUSES.indexOf("released");
/** Motion visible to the public once released. */
export const isMotionPublic = (s: RoundStatus) =>
  ROUND_STATUSES.indexOf(s) >= ROUND_STATUSES.indexOf("motion_released");
/**
 * Judges may submit once the motion is out (admins often skip "start debating")
 * until results are confirmed. A ballot arriving after confirmation is stored
 * but puts the debate into `conflict` for review (see docs/PROPOSAL.md).
 */
export const acceptsBallots = (s: RoundStatus) =>
  s === "motion_released" || s === "debating" || s === "ballots_in";
