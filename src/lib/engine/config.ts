import { z } from "zod";
import { getFormat, type FormatId } from "./formats";

/**
 * Per-tournament configuration, stored as `tournaments.config` (jsonb).
 * Every field has a default so a partial (or empty) object is valid input;
 * `parseTournamentConfig` always returns a complete, checked config.
 */

const scoreRange = z
  .object({
    min: z.number().finite(),
    max: z.number().finite(),
    step: z.number().positive().default(1),
  })
  .refine((r) => r.min < r.max, { message: "min must be below max" })
  .refine((r) => isMultiple(r.max - r.min, r.step), {
    message: "range must be a whole number of steps",
  });

export const TEAM_TIEBREAKERS = [
  "points", // wins (AP/WSDC) or team points (BP)
  "speaker_total",
  "margin",
  "head_to_head",
  "draw_strength",
] as const;
export type TeamTiebreaker = (typeof TEAM_TIEBREAKERS)[number];

const configSchema = z
  .object({
    prelimRounds: z.number().int().min(1).max(20),
    speakerScore: scoreRange,
    replyScore: scoreRange,
    breakSize: z.number().int().min(2),
    /** Round numbers (1-based) whose results stay hidden until revealed. */
    silentRounds: z.array(z.number().int().positive()).default([]),

    /** A single judge may give the win to the team with fewer points. */
    allowLowPointWins: z.boolean().default(false),
    /**
     * On a panel the vote decides; averaged scores may then favour the loser.
     * Decision recorded in docs/PROPOSAL.md: allowed by default.
     */
    allowPanelLowPointWins: z.boolean().default(true),
    /** Speaker scores averaged over the majority judges or all voting judges. */
    panelSpeakerAveraging: z.enum(["majority", "all"]).default("majority"),
    /** Allowed voting-panel sizes (trainees excluded). Must be odd: no tied votes. */
    votingPanelSizes: z
      .array(z.number().int().positive())
      .nonempty()
      .default([1, 3])
      .refine((xs) => xs.every((n) => n % 2 === 1), {
        message: "voting panel sizes must be odd so votes cannot tie",
      }),

    teamTiebreakers: z
      .array(z.enum(TEAM_TIEBREAKERS))
      .nonempty()
      .default([...TEAM_TIEBREAKERS])
      .refine((xs) => xs[0] === "points", { message: "first tiebreaker must be points" })
      .refine((xs) => new Set(xs).size === xs.length, { message: "duplicate tiebreaker" }),

    roundOneMethod: z.enum(["random", "seeded"]).default("random"),
    pairing: z
      .object({
        method: z.enum(["fold", "high_high"]).default("fold"),
        institutionConflict: z.enum(["hard", "soft"]).default("hard"),
      })
      .default({}),
    allocation: z
      .object({
        avoidRepeatJudgeTeam: z.boolean().default(true),
        defaultPanelSize: z.number().int().positive().default(3),
      })
      .default({}),
    elims: z
      .object({
        /** Side given to the higher seed in elimination rounds (admin can override). */
        higherSeedSide: z.enum(["first", "second"]).default("first"),
        recordSpeakerScores: z.boolean().default(false),
      })
      .default({}),
  })
  .superRefine((c, ctx) => {
    for (const r of c.silentRounds) {
      if (r > c.prelimRounds) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["silentRounds"],
          message: `silent round ${r} is after the last prelim (${c.prelimRounds})`,
        });
      }
    }
    if (!c.votingPanelSizes.includes(c.allocation.defaultPanelSize)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["allocation", "defaultPanelSize"],
        message: "default panel size must be one of votingPanelSizes",
      });
    }
  });

export type TournamentConfig = z.infer<typeof configSchema>;

/** Sensible defaults for each format; user config is merged on top. */
export const FORMAT_DEFAULTS: Record<FormatId, Pick<TournamentConfig, "speakerScore" | "replyScore">> = {
  ap: { speakerScore: { min: 70, max: 80, step: 1 }, replyScore: { min: 35, max: 40, step: 0.5 } },
  wsdc: { speakerScore: { min: 60, max: 80, step: 1 }, replyScore: { min: 30, max: 40, step: 0.5 } },
  // BP has no reply; the range is unused but kept valid.
  bp: { speakerScore: { min: 50, max: 100, step: 1 }, replyScore: { min: 25, max: 50, step: 0.5 } },
};

const BASE_DEFAULTS = { prelimRounds: 5, breakSize: 8 };

export function parseTournamentConfig(format: FormatId, raw: unknown): TournamentConfig {
  getFormat(format); // throws on an unknown format
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return configSchema.parse({ ...BASE_DEFAULTS, ...FORMAT_DEFAULTS[format], ...input });
}

export function safeParseTournamentConfig(format: FormatId, raw: unknown) {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return configSchema.safeParse({ ...BASE_DEFAULTS, ...FORMAT_DEFAULTS[format], ...input });
}

/** True if `x` is (within float tolerance) an integer multiple of `step`. */
export function isMultiple(x: number, step: number): boolean {
  const q = x / step;
  return Math.abs(q - Math.round(q)) < 1e-9;
}
