/** Shared engine types. Plain data, independent of the database layout. */
import type { Side } from "./formats";

export type Id = string;

export interface TeamInfo {
  id: Id;
  name: string;
  institutionId: Id | null;
  seed?: number | null;
  speakerIds?: Id[];
}

export interface AdjudicatorInfo {
  id: Id;
  name: string;
  institutionId: Id | null;
  rating: number;
}

export interface RoomInfo {
  id: Id;
  name: string;
  priority: number;
}

/** Explicit conflict. Own-institution conflicts are implicit. */
export interface ConflictInfo {
  adjudicatorId: Id;
  teamId?: Id | null;
  institutionId?: Id | null;
  otherAdjudicatorId?: Id | null;
}

export type AdjRole = "chair" | "panellist" | "trainee";

export interface DebateTeam {
  teamId: Id;
  side: Side;
}

export interface DebateAdj {
  adjudicatorId: Id;
  role: AdjRole;
}

/** A debate in some round, as needed by draw and allocation history. */
export interface PastDebate {
  roundSeq: number;
  teams: DebateTeam[];
  adjudicatorIds: Id[];
}

/** A generated (draft) debate. */
export interface DrawDebate {
  /** 1 = most important room. */
  roomRank: number;
  /** Bracket (points level) of the room, for display and judge strength. */
  bracket: number;
  teams: DebateTeam[];
  roomId: Id | null;
  adjudicators: DebateAdj[];
}

export interface DrawWarning {
  severity: "error" | "warning";
  /** Index into the draw's debates, if specific to one room. */
  debateIndex?: number;
  code:
    | "rematch"
    | "institution_clash"
    | "side_imbalance"
    | "bracket_mismatch"
    | "judge_conflict"
    | "judge_repeat"
    | "panel_size"
    | "no_chair"
    | "team_missing"
    | "team_duplicate"
    | "judge_duplicate"
    | "room_missing"
    | "room_duplicate"
    | "odd_teams"
    | "not_enough_judges"
    | "not_enough_rooms";
  message: string;
}
