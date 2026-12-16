/**
 * CSV import planning. Pure: takes CSV text plus the tournament's existing
 * data and returns either a payload ready for the `apply_import` database
 * function, or a list of row-level errors. Nothing is written if any error.
 */
import { parseCsv, normaliseHeader, CsvSyntaxError } from "./parse";
import type { FormatDefinition } from "@/lib/engine/formats";

export const IMPORT_KINDS = ["institutions", "teams", "adjudicators", "rooms", "conflicts"] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

export interface ImportIssue {
  /** 1-based line in the file; null for file-level problems. */
  line: number | null;
  column?: string;
  message: string;
}

export interface ExistingData {
  institutions: { name: string; code: string }[];
  teams: { name: string }[];
  adjudicators: { name: string; institutionCode: string | null }[];
  rooms: { name: string }[];
  conflicts: { judge: string; type: ConflictType; target: string }[];
}

export type ConflictType = "team" | "institution" | "judge";

export interface ImportPayload {
  institutions: { name: string; code: string }[];
  teams: {
    name: string;
    code: string | null;
    institution_code: string | null;
    seed: number | null;
    is_swing: boolean;
    speakers: { name: string; email: string | null }[];
  }[];
  adjudicators: {
    name: string;
    institution_code: string | null;
    rating: number;
    is_independent: boolean;
    email: string | null;
  }[];
  rooms: { name: string; priority: number }[];
  conflicts: {
    judge: string;
    type: ConflictType;
    team: string | null;
    institution_code: string | null;
    other_judge: string | null;
    note: string | null;
  }[];
}

export interface ImportPlan {
  kind: ImportKind;
  errors: ImportIssue[];
  warnings: ImportIssue[];
  /** Rows that will be created, for the preview table. */
  preview: { line: number; cells: Record<string, string> }[];
  payload: ImportPayload;
  /** Human summary, e.g. "24 teams, 72 speakers, 3 new institutions". */
  summary: string;
}

// ---------------------------------------------------------------------------
// Column definitions
// ---------------------------------------------------------------------------
interface ColumnSpec {
  key: string;
  label: string;
  aliases: string[];
  required?: boolean;
  /** Example value for templates. */
  example: string;
}

const MAX_SPEAKERS = 5;

function speakerColumns(): ColumnSpec[] {
  const cols: ColumnSpec[] = [];
  for (let i = 1; i <= MAX_SPEAKERS; i++) {
    cols.push({
      key: `speaker${i}`,
      label: `speaker${i}`,
      aliases: [`speaker${i}name`, `speaker${i}`, `s${i}`, `debater${i}`],
      example: ["Aisha Rahman", "Ben Ong", "Chloe Tan", "", ""][i - 1],
    });
    cols.push({
      key: `speaker${i}_email`,
      label: `speaker${i}_email`,
      aliases: [`speaker${i}email`],
      example: "",
    });
  }
  return cols;
}

export const COLUMNS: Record<ImportKind, ColumnSpec[]> = {
  institutions: [
    { key: "name", label: "name", aliases: ["name", "institution", "institutionname", "university", "school"], required: true, example: "Alpha University" },
    { key: "code", label: "code", aliases: ["code", "shortname", "abbreviation", "abbr"], required: true, example: "ALPHA" },
  ],
  teams: [
    { key: "name", label: "name", aliases: ["name", "team", "teamname"], required: true, example: "Alpha A" },
    { key: "institution", label: "institution", aliases: ["institution", "institutioncode", "university", "school"], example: "ALPHA" },
    { key: "code", label: "code", aliases: ["code", "shortname"], example: "ALP A" },
    { key: "seed", label: "seed", aliases: ["seed", "seeding"], example: "" },
    { key: "swing", label: "swing", aliases: ["swing", "isswing", "swingteam"], example: "no" },
    ...speakerColumns(),
  ],
  adjudicators: [
    { key: "name", label: "name", aliases: ["name", "judge", "adjudicator", "judgename", "adjudicatorname"], required: true, example: "Dana Lee" },
    { key: "institution", label: "institution", aliases: ["institution", "institutioncode", "university", "school"], example: "ALPHA" },
    { key: "rating", label: "rating", aliases: ["rating", "score", "testscore", "grade"], example: "7.5" },
    { key: "independent", label: "independent", aliases: ["independent", "isindependent", "ia", "invited"], example: "no" },
    { key: "email", label: "email", aliases: ["email", "emailaddress"], example: "" },
  ],
  rooms: [
    { key: "name", label: "name", aliases: ["name", "room", "roomname", "venue"], required: true, example: "LT1" },
    { key: "priority", label: "priority", aliases: ["priority", "rank", "importance"], example: "10" },
  ],
  conflicts: [
    { key: "judge", label: "judge", aliases: ["judge", "adjudicator", "judgename", "adjudicatorname"], required: true, example: "Dana Lee" },
    { key: "type", label: "type", aliases: ["type", "conflicttype", "kind"], required: true, example: "team" },
    { key: "with", label: "with", aliases: ["with", "target", "conflictwith", "against"], required: true, example: "Beta A" },
    { key: "note", label: "note", aliases: ["note", "notes", "reason", "comment"], example: "former coach" },
  ],
};

export function templateCsv(kind: ImportKind, format?: FormatDefinition): string {
  let cols = COLUMNS[kind];
  if (kind === "teams") {
    const n = format?.speakersPerTeam ?? 3;
    cols = cols.filter((c) => !c.key.startsWith("speaker") || (!c.key.endsWith("_email") && Number(c.key.slice(7)) <= n));
  }
  return cols.map((c) => c.label).join(",") + "\r\n" + cols.map((c) => c.example).join(",") + "\r\n";
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

function parseBool(v: string): boolean | null {
  const s = v.trim().toLowerCase();
  if (s === "") return false;
  if (["y", "yes", "true", "1", "x"].includes(s)) return true;
  if (["n", "no", "false", "0"].includes(s)) return false;
  return null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Derives a unique institution code from a name, e.g. "Alpha University" → "ALPHAUNI". */
export function deriveCode(name: string, taken: Set<string>): string {
  const words = name.toUpperCase().replace(/[^A-Z0-9 ]/g, "").split(/\s+/).filter(Boolean);
  let base = words.length > 1 ? words.map((w) => w.slice(0, 4)).join("").slice(0, 10) : (words[0] ?? "INST").slice(0, 10);
  if (!base) base = "INST";
  let code = base;
  for (let i = 2; taken.has(code.toLowerCase()); i++) code = `${base}${i}`;
  taken.add(code.toLowerCase());
  return code;
}

interface MappedRow {
  line: number;
  get(k: string): string;
}

function mapColumns(kind: ImportKind, headers: string[], errors: ImportIssue[], warnings: ImportIssue[]) {
  const specs = COLUMNS[kind];
  const index = new Map<string, number>();
  headers.forEach((h, i) => {
    const n = normaliseHeader(h);
    const spec = specs.find((s) => s.aliases.includes(n) || normaliseHeader(s.label) === n);
    if (!spec) {
      if (h.trim() !== "") warnings.push({ line: 1, column: h, message: `Unknown column "${h}" ignored` });
      return;
    }
    if (index.has(spec.key)) {
      errors.push({ line: 1, column: h, message: `Column "${h}" duplicates "${headers[index.get(spec.key)!]}"` });
      return;
    }
    index.set(spec.key, i);
  });
  for (const s of specs) {
    if (s.required && !index.has(s.key)) {
      errors.push({ line: 1, column: s.label, message: `Missing required column "${s.label}"` });
    }
  }
  return index;
}

// ---------------------------------------------------------------------------
// Planner
// ---------------------------------------------------------------------------
export function planImport(
  kind: ImportKind,
  csvText: string,
  existing: ExistingData,
  format: FormatDefinition,
): ImportPlan {
  const errors: ImportIssue[] = [];
  const warnings: ImportIssue[] = [];
  const payload: ImportPayload = { institutions: [], teams: [], adjudicators: [], rooms: [], conflicts: [] };
  const preview: ImportPlan["preview"] = [];
  const done = (summary: string): ImportPlan => ({
    kind,
    errors,
    warnings,
    preview,
    payload,
    summary: errors.length ? "Nothing will be imported until the errors are fixed." : summary,
  });

  let parsed;
  try {
    parsed = parseCsv(csvText);
  } catch (e) {
    if (e instanceof CsvSyntaxError) {
      errors.push({ line: e.line, message: e.message });
      return done("");
    }
    throw e;
  }
  if (parsed.headers.length === 0) {
    errors.push({ line: null, message: "The file is empty" });
    return done("");
  }
  if (parsed.rows.length === 0) {
    errors.push({ line: null, message: "The file has a header but no data rows" });
    return done("");
  }

  const index = mapColumns(kind, parsed.headers, errors, warnings);
  if (errors.length) return done("");

  const rows: MappedRow[] = parsed.rows.map((r) => ({
    line: r.line,
    get: (k: string) => {
      const i = index.get(k);
      return i === undefined ? "" : (r.values[i] ?? "").trim();
    },
  }));
  for (const r of parsed.rows) {
    if (r.values.length > parsed.headers.length && r.values.slice(parsed.headers.length).some((v) => v !== "")) {
      errors.push({ line: r.line, message: `Row has ${r.values.length} values but the header has ${parsed.headers.length} columns` });
    }
  }

  // Institution lookup (code or name), shared by teams/judges/conflicts.
  const instByKey = new Map<string, string>(); // key(code|name) -> code
  const takenCodes = new Set<string>();
  for (const i of existing.institutions) {
    instByKey.set(key(i.code), i.code);
    instByKey.set(key(i.name), i.code);
    takenCodes.add(i.code.toLowerCase());
  }
  const resolveInstitution = (value: string, line: number): string | null => {
    if (!value) return null;
    const found = instByKey.get(key(value));
    if (found) return found;
    const code = deriveCode(value, takenCodes);
    payload.institutions.push({ name: value, code });
    instByKey.set(key(value), code);
    instByKey.set(key(code), code);
    warnings.push({ line, column: "institution", message: `New institution "${value}" will be created (code ${code})` });
    return code;
  };

  const requireUnique = (
    seen: Map<string, number>,
    existingNames: Set<string>,
    value: string,
    line: number,
    column: string,
    noun: string,
  ): boolean => {
    const k = key(value);
    if (existingNames.has(k)) {
      errors.push({ line, column, message: `${noun} "${value}" already exists in this tournament` });
      return false;
    }
    const prev = seen.get(k);
    if (prev !== undefined) {
      errors.push({ line, column, message: `${noun} "${value}" also appears on line ${prev}` });
      return false;
    }
    seen.set(k, line);
    return true;
  };

  switch (kind) {
    case "institutions": {
      const seenNames = new Map<string, number>();
      const seenCodes = new Map<string, number>();
      const existingNames = new Set(existing.institutions.map((i) => key(i.name)));
      const existingCodes = new Set(existing.institutions.map((i) => key(i.code)));
      for (const r of rows) {
        const name = r.get("name");
        const code = r.get("code");
        if (!name) errors.push({ line: r.line, column: "name", message: "Name is required" });
        if (!code) errors.push({ line: r.line, column: "code", message: "Code is required" });
        else if (code.length > 20) errors.push({ line: r.line, column: "code", message: "Code must be 20 characters or fewer" });
        if (!name || !code) continue;
        const okName = requireUnique(seenNames, existingNames, name, r.line, "name", "Institution");
        const okCode = requireUnique(seenCodes, existingCodes, code, r.line, "code", "Institution code");
        if (okName && okCode) {
          payload.institutions.push({ name, code });
          preview.push({ line: r.line, cells: { name, code } });
        }
      }
      return done(`${payload.institutions.length} institutions`);
    }

    case "teams": {
      const seen = new Map<string, number>();
      const existingNames = new Set(existing.teams.map((t) => key(t.name)));
      const seeds = new Map<number, number>();
      let speakerCount = 0;
      for (const r of rows) {
        const name = r.get("name");
        if (!name) {
          errors.push({ line: r.line, column: "name", message: "Team name is required" });
          continue;
        }
        if (!requireUnique(seen, existingNames, name, r.line, "name", "Team")) continue;

        let seed: number | null = null;
        const seedRaw = r.get("seed");
        if (seedRaw) {
          seed = Number(seedRaw);
          if (!Number.isInteger(seed) || seed < 1) {
            errors.push({ line: r.line, column: "seed", message: `Seed must be a positive whole number, got "${seedRaw}"` });
            continue;
          }
          const dup = seeds.get(seed);
          if (dup !== undefined) warnings.push({ line: r.line, column: "seed", message: `Seed ${seed} also used on line ${dup}` });
          seeds.set(seed, r.line);
        }
        const swing = parseBool(r.get("swing"));
        if (swing === null) {
          errors.push({ line: r.line, column: "swing", message: `Swing must be yes/no, got "${r.get("swing")}"` });
          continue;
        }

        const speakers: { name: string; email: string | null }[] = [];
        const speakerKeys = new Set<string>();
        let bad = false;
        for (let i = 1; i <= MAX_SPEAKERS; i++) {
          const sName = r.get(`speaker${i}`);
          const sEmail = r.get(`speaker${i}_email`);
          if (!sName) {
            if (sEmail) {
              errors.push({ line: r.line, column: `speaker${i}`, message: `Email given for speaker ${i} but no name` });
              bad = true;
            }
            continue;
          }
          if (sEmail && !EMAIL_RE.test(sEmail)) {
            errors.push({ line: r.line, column: `speaker${i}_email`, message: `"${sEmail}" is not a valid email` });
            bad = true;
          }
          if (speakerKeys.has(key(sName))) {
            errors.push({ line: r.line, column: `speaker${i}`, message: `Speaker "${sName}" is listed twice in this team` });
            bad = true;
          }
          speakerKeys.add(key(sName));
          speakers.push({ name: sName, email: sEmail || null });
        }
        if (bad) continue;
        if (speakers.length === 0 && !swing) {
          errors.push({ line: r.line, message: "A team needs at least one speaker" });
          continue;
        }
        if (speakers.length > 0 && speakers.length < format.speakersPerTeam) {
          warnings.push({
            line: r.line,
            message: `Only ${speakers.length} speaker(s); ${format.name} needs ${format.speakersPerTeam}, so someone will need to iron-person`,
          });
        }

        const institutionCode = resolveInstitution(r.get("institution"), r.line);
        payload.teams.push({
          name,
          code: r.get("code") || null,
          institution_code: institutionCode,
          seed,
          is_swing: swing,
          speakers,
        });
        speakerCount += speakers.length;
        preview.push({
          line: r.line,
          cells: {
            name,
            institution: institutionCode ?? "",
            seed: seed?.toString() ?? "",
            swing: swing ? "yes" : "",
            speakers: speakers.map((s) => s.name).join(", "),
          },
        });
      }
      const inst = payload.institutions.length ? `, ${payload.institutions.length} new institutions` : "";
      return done(`${payload.teams.length} teams, ${speakerCount} speakers${inst}`);
    }

    case "adjudicators": {
      const seen = new Map<string, number>();
      const existingNames = new Set(existing.adjudicators.map((a) => key(a.name)));
      for (const r of rows) {
        const name = r.get("name");
        if (!name) {
          errors.push({ line: r.line, column: "name", message: "Judge name is required" });
          continue;
        }
        if (!requireUnique(seen, existingNames, name, r.line, "name", "Judge")) continue;
        const ratingRaw = r.get("rating");
        const rating = ratingRaw === "" ? 5 : Number(ratingRaw);
        if (!Number.isFinite(rating) || rating < 0 || rating > 10) {
          errors.push({ line: r.line, column: "rating", message: `Rating must be a number from 0 to 10, got "${ratingRaw}"` });
          continue;
        }
        if (ratingRaw === "") warnings.push({ line: r.line, column: "rating", message: "No rating given; defaulting to 5" });
        const independent = parseBool(r.get("independent"));
        if (independent === null) {
          errors.push({ line: r.line, column: "independent", message: `Independent must be yes/no, got "${r.get("independent")}"` });
          continue;
        }
        const email = r.get("email");
        if (email && !EMAIL_RE.test(email)) {
          errors.push({ line: r.line, column: "email", message: `"${email}" is not a valid email` });
          continue;
        }
        const institutionCode = resolveInstitution(r.get("institution"), r.line);
        payload.adjudicators.push({
          name,
          institution_code: institutionCode,
          rating: Math.round(rating * 100) / 100,
          is_independent: independent,
          email: email || null,
        });
        preview.push({
          line: r.line,
          cells: { name, institution: institutionCode ?? "", rating: String(rating), independent: independent ? "yes" : "" },
        });
      }
      const inst = payload.institutions.length ? `, ${payload.institutions.length} new institutions` : "";
      return done(`${payload.adjudicators.length} judges${inst}`);
    }

    case "rooms": {
      const seen = new Map<string, number>();
      const existingNames = new Set(existing.rooms.map((r) => key(r.name)));
      for (const r of rows) {
        const name = r.get("name");
        if (!name) {
          errors.push({ line: r.line, column: "name", message: "Room name is required" });
          continue;
        }
        if (!requireUnique(seen, existingNames, name, r.line, "name", "Room")) continue;
        const pRaw = r.get("priority");
        const priority = pRaw === "" ? 0 : Number(pRaw);
        if (!Number.isInteger(priority)) {
          errors.push({ line: r.line, column: "priority", message: `Priority must be a whole number, got "${pRaw}"` });
          continue;
        }
        payload.rooms.push({ name, priority });
        preview.push({ line: r.line, cells: { name, priority: String(priority) } });
      }
      return done(`${payload.rooms.length} rooms`);
    }

    case "conflicts": {
      const judges = new Map(existing.adjudicators.map((a) => [key(a.name), a]));
      const teams = new Map(existing.teams.map((t) => [key(t.name), t.name]));
      const existingKeys = new Set(existing.conflicts.map((c) => `${key(c.judge)}|${c.type}|${key(c.target)}`));
      const seen = new Map<string, number>();
      for (const r of rows) {
        const judgeName = r.get("judge");
        const typeRaw = key(r.get("type"));
        const target = r.get("with");
        const note = r.get("note") || null;
        const judge = judges.get(key(judgeName));
        if (!judge) {
          errors.push({ line: r.line, column: "judge", message: `No judge named "${judgeName}" (import judges first)` });
          continue;
        }
        const type: ConflictType | null =
          typeRaw === "team" ? "team"
          : ["institution", "school", "university", "inst"].includes(typeRaw) ? "institution"
          : ["judge", "adjudicator", "adj"].includes(typeRaw) ? "judge"
          : null;
        if (!type) {
          errors.push({ line: r.line, column: "type", message: `Type must be team, institution or judge, got "${r.get("type")}"` });
          continue;
        }
        if (!target) {
          errors.push({ line: r.line, column: "with", message: "Conflict target is required" });
          continue;
        }
        let resolvedTarget = target;
        const row: ImportPayload["conflicts"][number] = {
          judge: judge.name, type, team: null, institution_code: null, other_judge: null, note,
        };
        if (type === "team") {
          const t = teams.get(key(target));
          if (!t) {
            errors.push({ line: r.line, column: "with", message: `No team named "${target}"` });
            continue;
          }
          row.team = resolvedTarget = t;
        } else if (type === "institution") {
          const code = instByKey.get(key(target));
          if (!code) {
            errors.push({ line: r.line, column: "with", message: `No institution with code or name "${target}"` });
            continue;
          }
          if (judge.institutionCode && key(judge.institutionCode) === key(code)) {
            warnings.push({ line: r.line, message: `${judge.name} is already conflicted with their own institution; row skipped` });
            continue;
          }
          row.institution_code = resolvedTarget = code;
        } else {
          const other = judges.get(key(target));
          if (!other) {
            errors.push({ line: r.line, column: "with", message: `No judge named "${target}"` });
            continue;
          }
          if (other.name === judge.name) {
            errors.push({ line: r.line, column: "with", message: "A judge cannot conflict with themselves" });
            continue;
          }
          row.other_judge = resolvedTarget = other.name;
        }
        const k = `${key(judge.name)}|${type}|${key(resolvedTarget)}`;
        if (existingKeys.has(k)) {
          warnings.push({ line: r.line, message: "Conflict already exists; row skipped" });
          continue;
        }
        if (seen.has(k)) {
          warnings.push({ line: r.line, message: `Duplicate of line ${seen.get(k)}; row skipped` });
          continue;
        }
        seen.set(k, r.line);
        payload.conflicts.push(row);
        preview.push({ line: r.line, cells: { judge: judge.name, type, with: resolvedTarget, note: note ?? "" } });
      }
      return done(`${payload.conflicts.length} conflicts`);
    }
  }
}
