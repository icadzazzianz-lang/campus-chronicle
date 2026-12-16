import { NextResponse } from "next/server";
import { IMPORT_KINDS, templateCsv, type ImportKind } from "@/lib/csv/import";
import { requireTournament } from "@/lib/services/auth";

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string; kind: string }> }) {
  const { slug, kind } = await params;
  if (!(IMPORT_KINDS as readonly string[]).includes(kind)) return new NextResponse("Not found", { status: 404 });
  const { format } = await requireTournament(slug);
  return new NextResponse(templateCsv(kind as ImportKind, format), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${kind}-template.csv"`,
    },
  });
}
