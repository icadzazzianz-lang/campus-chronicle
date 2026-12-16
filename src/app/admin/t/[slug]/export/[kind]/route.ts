import { NextResponse, type NextRequest } from "next/server";
import { requireTournament } from "@/lib/services/auth";
import { loadState } from "@/lib/services/state";
import { teamTab, speakerTab, drawTable, breakTable, type Table } from "@/lib/services/tables";
import { toCsv } from "@/lib/csv/parse";
import { renderTablePdf } from "@/lib/pdf/table";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string; kind: string }> }) {
  const { slug, kind } = await params;
  const ctx = await requireTournament(slug);
  const s = await loadState(ctx.supabase, ctx.tournament.id);
  let table: Table;
  switch (kind) {
    case "teams": table = teamTab(s); break;
    case "speakers": table = speakerTab(s); break;
    case "replies": table = speakerTab(s, true); break;
    case "break": table = breakTable(s); break;
    case "draw": {
      const seq = Number(req.nextUrl.searchParams.get("round"));
      const round = s.rounds.find((r) => r.seq === seq);
      if (!round) return new NextResponse("Round not found", { status: 404 });
      table = drawTable(s, round.id);
      break;
    }
    default:
      return new NextResponse("Not found", { status: 404 });
  }
  const base = `${s.tournament.slug}-${kind}${kind === "draw" ? `-r${req.nextUrl.searchParams.get("round")}` : ""}`;
  if (req.nextUrl.searchParams.get("format") === "pdf") {
    const pdf = await renderTablePdf(s.tournament.name, table);
    return new NextResponse(new Uint8Array(pdf), {
      headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${base}.pdf"` },
    });
  }
  return new NextResponse("\uFEFF" + toCsv(table.headers, table.rows), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${base}.csv"` },
  });
}
