import { asianParliamentary } from "./ap";
import { britishParliamentary } from "./bp";
import { wsdc } from "./wsdc";
import type { FormatDefinition, FormatId } from "./types";

export * from "./types";

export const FORMATS: Readonly<Record<FormatId, FormatDefinition>> = {
  ap: asianParliamentary,
  bp: britishParliamentary,
  wsdc,
};

export function getFormat(id: FormatId): FormatDefinition {
  const f = FORMATS[id];
  if (!f) throw new Error(`Unknown format: ${id}`);
  return f;
}
