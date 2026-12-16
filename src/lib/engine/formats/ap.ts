import type { FormatDefinition } from "./types";

export const asianParliamentary: FormatDefinition = {
  id: "ap",
  name: "Asian Parliamentary",
  sides: ["gov", "opp"],
  sideLabels: { gov: "Government", opp: "Opposition" },
  speakersPerTeam: 3,
  positionLabels: ["1st speaker", "2nd speaker", "3rd speaker"],
  hasReply: true,
  replyEligiblePositions: [1, 2],
  resultType: "winner",
  pointsByRank: [1, 0],
};
