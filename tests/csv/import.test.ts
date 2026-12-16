import { describe, expect, it } from "vitest";
import { parseCsv, toCsv, CsvSyntaxError } from "@/lib/csv/parse";
import { planImport, templateCsv, type ExistingData, deriveCode } from "@/lib/csv/import";
import { getFormat } from "@/lib/engine/formats";

const ap = getFormat("ap");
const empty: ExistingData = { institutions: [], teams: [], adjudicators: [], rooms: [], conflicts: [] };

describe("parseCsv", () => {
  it("handles quotes, escaped quotes, CRLF, BOM and blank lines", () => {
    const p = parseCsv('\uFEFFname,note\r\n"Smith, J","said ""hi"""\r\n\r\nLee,  plain  \r\n');
    expect(p.headers).toEqual(["name", "note"]);
    expect(p.rows.map((r) => r.values)).toEqual([
      ["Smith, J", 'said "hi"'],
      ["Lee", "plain"],
    ]);
    expect(p.rows.map((r) => r.line)).toEqual([2, 4]);
  });

  it("handles newlines inside quotes and reports correct later line numbers", () => {
    const p = parseCsv('a,b\n"multi\nline",x\ny,z\n');
    expect(p.rows[0].values[0]).toBe("multi\nline");
    expect(p.rows[1].line).toBe(4);
  });

  it("detects semicolon and tab delimiters", () => {
    expect(parseCsv("name;code\nA;B\n").rows[0].values).toEqual(["A", "B"]);
    expect(parseCsv("name\tcode\nA\tB\n").rows[0].values).toEqual(["A", "B"]);
  });

  it("rejects an unterminated quote", () => {
    expect(() => parseCsv('a,b\n"oops,x\n')).toThrow(CsvSyntaxError);
  });

  it("round-trips through toCsv and neutralises formulas", () => {
    const out = toCsv(["a", "b"], [["x,y", "=SUM(A1)"], ["-5", 'q"q']]);
    expect(out).toBe('a,b\r\n"x,y",\'=SUM(A1)\r\n-5,"q""q"\r\n');
  });
});

describe("planImport: teams", () => {
  it("imports teams with speakers and creates missing institutions", () => {
    const csv = [
      "Team Name,Institution,Speaker 1,Speaker 2,Speaker 3,Seed",
      "Alpha A,ALPHA,A1,A2,A3,1",
      "Beta A,Beta University,B1,B2,B3,",
      "Alpha B,alpha,C1,C2,,",
    ].join("\n");
    const plan = planImport("teams", csv, { ...empty, institutions: [{ name: "Alpha Uni", code: "ALPHA" }] }, ap);
    expect(plan.errors).toEqual([]);
    expect(plan.payload.teams).toHaveLength(3);
    expect(plan.payload.teams[0]).toMatchObject({ name: "Alpha A", institution_code: "ALPHA", seed: 1 });
    expect(plan.payload.teams[2].institution_code).toBe("ALPHA"); // case-insensitive match
    expect(plan.payload.institutions).toEqual([{ name: "Beta University", code: "BETAUNIV" }]);
    expect(plan.payload.teams[1].institution_code).toBe("BETAUNIV");
    // Two speakers in AP → iron-person warning, not an error.
    expect(plan.warnings.some((w) => w.line === 4 && /iron-person/.test(w.message))).toBe(true);
    expect(plan.summary).toBe("3 teams, 8 speakers, 1 new institutions");
  });

  it("reports row-level errors with line numbers", () => {
    const csv = [
      "name,institution,speaker1,speaker2,speaker3,seed,swing",
      "Zeta,,A1,A2,A3,0,",               // bad seed
      "Alpha A,,X1,X2,X3,,",             // fine
      "alpha a,,Y1,Y2,Y3,,",             // duplicate (case-insensitive)
      ",,Z1,Z2,Z3,,",                    // missing name
      "Gamma,,G1,G1,G3,,",               // speaker twice
      "Delta,,,,,,maybe",                // bad bool
      "Existing,,E1,E2,E3,,",            // already in DB
    ].join("\n");
    const plan = planImport("teams", csv, { ...empty, teams: [{ name: "Existing" }] }, ap);
    const byLine = Object.fromEntries(plan.errors.map((e) => [e.line, e.message]));
    expect(byLine[2]).toMatch(/Seed/);
    expect(byLine[4]).toMatch(/also appears on line 3/);
    expect(byLine[5]).toMatch(/required/);
    expect(byLine[6]).toMatch(/listed twice/);
    expect(byLine[7]).toMatch(/yes\/no/);
    expect(byLine[8]).toMatch(/already exists/);
    expect(byLine[3]).toBeUndefined();
    expect(plan.summary).toMatch(/Nothing will be imported/);
  });

  it("fails on a missing required column and warns about unknown columns", () => {
    const plan = planImport("teams", "institution,colour\nALPHA,red\n", empty, ap);
    expect(plan.errors[0].message).toMatch(/Missing required column "name"/);
    expect(plan.warnings[0].message).toMatch(/Unknown column "colour"/);
  });

  it("rejects an empty file and a header-only file", () => {
    expect(planImport("teams", "", empty, ap).errors[0].message).toMatch(/empty/);
    expect(planImport("teams", "name\n", empty, ap).errors[0].message).toMatch(/no data rows/);
  });

  it("produces templates that import cleanly", () => {
    for (const kind of ["institutions", "teams", "adjudicators", "rooms"] as const) {
      const plan = planImport(kind, templateCsv(kind, ap), empty, ap);
      expect(plan.errors, kind).toEqual([]);
    }
  });
});

describe("planImport: judges, rooms, institutions", () => {
  it("validates ratings, booleans and emails", () => {
    const csv = [
      "name,institution,rating,independent,email",
      "Dana,,7.5,yes,dana@x.io",
      "Eli,,11,,",
      "Fay,,,no,not-an-email",
      "Gus,,,,",
    ].join("\n");
    const plan = planImport("adjudicators", csv, empty, ap);
    expect(plan.errors.map((e) => e.line)).toEqual([3, 4]);
    expect(plan.warnings.some((w) => w.line === 5 && /defaulting to 5/.test(w.message))).toBe(true);
  });

  it("accepts a valid judge list", () => {
    const plan = planImport("adjudicators", "name,rating,independent\nDana,7.5,y\nGus,,\n", empty, ap);
    expect(plan.errors).toEqual([]);
    expect(plan.payload.adjudicators).toEqual([
      { name: "Dana", institution_code: null, rating: 7.5, is_independent: true, email: null },
      { name: "Gus", institution_code: null, rating: 5, is_independent: false, email: null },
    ]);
  });

  it("validates rooms and institution codes", () => {
    expect(planImport("rooms", "room,priority\nLT1,10\nLT2,high\n", empty, ap).errors[0].line).toBe(3);
    const inst = planImport("institutions", "name,code\nAlpha,AL\nBeta,al\n", empty, ap);
    expect(inst.errors[0]).toMatchObject({ line: 3, column: "code" });
  });

  it("derives unique codes", () => {
    const taken = new Set(["alpha"]);
    expect(deriveCode("Alpha", taken)).toBe("ALPHA2");
    expect(deriveCode("National University of Somewhere", taken)).toBe("NATIUNIVOF");
  });
});

describe("planImport: conflicts", () => {
  const existing: ExistingData = {
    institutions: [{ name: "Alpha Uni", code: "ALPHA" }],
    teams: [{ name: "Beta A" }],
    adjudicators: [
      { name: "Dana Lee", institutionCode: "ALPHA" },
      { name: "Sam Ng", institutionCode: null },
    ],
    rooms: [],
    conflicts: [{ judge: "Sam Ng", type: "team", target: "Beta A" }],
  };

  it("resolves judges, teams, institutions and judge-judge conflicts", () => {
    const csv = [
      "judge,type,with,note",
      "dana lee,team,beta a,ex-coach",
      "Sam Ng,institution,Alpha Uni,",
      "Dana Lee,judge,Sam Ng,",
    ].join("\n");
    const plan = planImport("conflicts", csv, existing, ap);
    expect(plan.errors).toEqual([]);
    expect(plan.payload.conflicts).toEqual([
      { judge: "Dana Lee", type: "team", team: "Beta A", institution_code: null, other_judge: null, note: "ex-coach" },
      { judge: "Sam Ng", type: "institution", team: null, institution_code: "ALPHA", other_judge: null, note: null },
      { judge: "Dana Lee", type: "judge", team: null, institution_code: null, other_judge: "Sam Ng", note: null },
    ]);
  });

  it("errors on unknown references and skips redundant rows", () => {
    const csv = [
      "judge,type,with",
      "Nobody,team,Beta A",          // unknown judge
      "Dana Lee,team,Nope",          // unknown team
      "Dana Lee,colour,red",         // bad type
      "Dana Lee,judge,Dana Lee",     // self
      "Sam Ng,team,Beta A",          // already exists → skipped
      "Dana Lee,institution,ALPHA",  // own institution → skipped
    ].join("\n");
    const plan = planImport("conflicts", csv, existing, ap);
    expect(plan.errors.map((e) => e.line)).toEqual([2, 3, 4, 5]);
    expect(plan.warnings.map((w) => w.line)).toEqual([6, 7]);
  });
});

describe("sample files in docs/samples", () => {
  it("import cleanly in order", async () => {
    const { readFileSync } = await import("node:fs");
    const read = (f: string) => readFileSync(`docs/samples/${f}.csv`, "utf8");
    const teams = planImport("teams", read("teams"), empty, ap);
    expect(teams.errors).toEqual([]);
    const afterTeams: ExistingData = {
      ...empty,
      institutions: teams.payload.institutions,
      teams: teams.payload.teams.map((t) => ({ name: t.name })),
    };
    const adjs = planImport("adjudicators", read("adjudicators"), afterTeams, ap);
    expect(adjs.errors).toEqual([]);
    expect(adjs.payload.institutions).toEqual([]); // reuses institutions from teams
    const withAdjs: ExistingData = {
      ...afterTeams,
      adjudicators: adjs.payload.adjudicators.map((a) => ({ name: a.name, institutionCode: a.institution_code })),
    };
    expect(planImport("rooms", read("rooms"), withAdjs, ap).errors).toEqual([]);
    expect(planImport("conflicts", read("conflicts"), withAdjs, ap).errors).toEqual([]);
  });
});
