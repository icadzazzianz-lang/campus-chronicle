import type { FormatDefinition } from "./types";

export const britishParliamentary: FormatDefinition = {
  id: "bp",
  name: "British Parliamentary",
  sides: ["og", "oo", "cg", "co"],
  sideLabels: {
    og: "Opening Government",
    oo: "Opening Opposition",
    cg: "Closing Government",
    co: "Closing Opposition",
  },
  speakersPerTeam: 2,
  positionLabels: ["1st speaker", "2nd speaker"],
  hasReply: false,
  replyEligiblePositions: [],
  resultType: "ranks",
  pointsByRank: [3, 2, 1, 0],
};
