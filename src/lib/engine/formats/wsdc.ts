import type { FormatDefinition } from "./types";

export const wsdc: FormatDefinition = {
  id: "wsdc",
  name: "World Schools",
  sides: ["prop", "opp"],
  sideLabels: { prop: "Proposition", opp: "Opposition" },
  speakersPerTeam: 3,
  positionLabels: ["1st speaker", "2nd speaker", "3rd speaker"],
  hasReply: true,
  replyEligiblePositions: [1, 2],
  resultType: "winner",
  pointsByRank: [1, 0],
};
