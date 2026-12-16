/**
 * Row types mirroring supabase/migrations/0001_init.sql.
 * Keep in sync with the migration (or replace with `supabase gen types`).
 */
import type { FormatId, Side } from "@/lib/engine/formats";
import type { RoundStatus } from "@/lib/engine/rounds/state-machine";

type Uuid = string;
type Timestamp = string;

export type MemberRole = "tab_director" | "tab_assistant";
export type RoundStage = "prelim" | "elim";
export type DrawMethod = "random" | "seeded" | "power" | "elim";
export type AdjRole = "chair" | "panellist" | "trainee";
export type DebateStatus = "pending" | "partial" | "submitted" | "conflict" | "confirmed";
export type BallotStatus = "active" | "superseded" | "discarded";
export type ConflictKind = "institution" | "personal";

export interface TournamentRow {
  id: Uuid;
  slug: string;
  name: string;
  format: FormatId;
  config: unknown; // parse with parseTournamentConfig
  current_round_id: Uuid | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface TournamentMemberRow {
  tournament_id: Uuid;
  user_id: Uuid;
  role: MemberRole;
  created_at: Timestamp;
}

export interface InstitutionRow {
  id: Uuid;
  tournament_id: Uuid;
  name: string;
  code: string;
  created_at: Timestamp;
}

export interface TeamRow {
  id: Uuid;
  tournament_id: Uuid;
  institution_id: Uuid | null;
  name: string;
  code: string | null;
  seed: number | null;
  is_swing: boolean;
  active: boolean;
  created_at: Timestamp;
}

export interface SpeakerRow {
  id: Uuid;
  team_id: Uuid;
  name: string;
  email: string | null;
  categories: string[];
  order_hint: number;
  created_at: Timestamp;
}

export interface AdjudicatorRow {
  id: Uuid;
  tournament_id: Uuid;
  institution_id: Uuid | null;
  name: string;
  email: string | null;
  rating: number;
  is_independent: boolean;
  active: boolean;
  access_token: string;
  token_rotated_at: Timestamp | null;
  created_at: Timestamp;
}

export interface RoomRow {
  id: Uuid;
  tournament_id: Uuid;
  name: string;
  priority: number;
  active: boolean;
  created_at: Timestamp;
}

export interface ConflictRow {
  id: Uuid;
  tournament_id: Uuid;
  adjudicator_id: Uuid;
  kind: ConflictKind;
  team_id: Uuid | null;
  institution_id: Uuid | null;
  other_adjudicator_id: Uuid | null;
  note: string | null;
  created_at: Timestamp;
}

export interface RoundRow {
  id: Uuid;
  tournament_id: Uuid;
  seq: number;
  name: string;
  abbreviation: string;
  stage: RoundStage;
  draw_method: DrawMethod;
  status: RoundStatus;
  is_silent: boolean;
  break_category: string | null;
  released_at: Timestamp | null;
  motion_released_at: Timestamp | null;
  confirmed_at: Timestamp | null;
  results_revealed_at: Timestamp | null;
  created_at: Timestamp;
}

export interface MotionRow {
  id: Uuid;
  round_id: Uuid;
  seq: number;
  text: string;
  info_slide: string | null;
  created_at: Timestamp;
}

export interface DebateRow {
  id: Uuid;
  round_id: Uuid;
  room_id: Uuid | null;
  bracket: number | null;
  room_rank: number;
  status: DebateStatus;
  elim_slot: number | null;
  created_at: Timestamp;
}

export interface DebateTeamRow {
  id: Uuid;
  debate_id: Uuid;
  round_id: Uuid;
  team_id: Uuid;
  side: Side;
}

export interface DebateAdjudicatorRow {
  id: Uuid;
  debate_id: Uuid;
  round_id: Uuid;
  adjudicator_id: Uuid;
  role: AdjRole;
}

export interface BallotRow {
  id: Uuid;
  debate_id: Uuid;
  adjudicator_id: Uuid | null;
  version: number;
  status: BallotStatus;
  winner_side: Side | null;
  ranks: Partial<Record<Side, number>> | null;
  feedback: string | null;
  client_submission_id: Uuid | null;
  submitted_by_user: Uuid | null;
  submitted_at: Timestamp;
}

export interface SpeakerScoreRow {
  id: Uuid;
  ballot_id: Uuid;
  side: Side;
  position: number;
  is_reply: boolean;
  speaker_id: Uuid;
  score: number;
}

export interface DebateTeamResultRow {
  id: Uuid;
  debate_id: Uuid;
  round_id: Uuid;
  team_id: Uuid;
  side: Side;
  points: number;
  win: boolean;
  speaker_total: number | null;
  margin: number | null;
  votes_for: number;
  votes_against: number;
}

export interface SpeakerRoundResultRow {
  id: Uuid;
  round_id: Uuid;
  debate_id: Uuid;
  speaker_id: Uuid;
  team_id: Uuid;
  position: number;
  is_reply: boolean;
  score: number;
  counts_for_tab: boolean;
}

export interface BreakEntryRow {
  id: Uuid;
  tournament_id: Uuid;
  category: string;
  team_id: Uuid;
  rank: number;
  remark: string | null;
  created_at: Timestamp;
}

export interface AuditLogRow {
  id: number;
  tournament_id: Uuid;
  actor_user_id: Uuid | null;
  actor_adjudicator_id: Uuid | null;
  action: string;
  entity_type: string;
  entity_id: Uuid | null;
  before: unknown;
  after: unknown;
  created_at: Timestamp;
}
