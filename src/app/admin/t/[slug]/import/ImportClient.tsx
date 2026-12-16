"use client";
import { useState, useTransition } from "react";
import { previewAction, applyAction } from "./actions";
import type { ImportKind, ImportPlan } from "@/lib/csv/import";
import { Alert, Button, Card, cx, inputClass } from "@/components/ui";

const KINDS: { kind: ImportKind; label: string; help: string }[] = [
  { kind: "institutions", label: "Institutions", help: "Optional: institutions are also created automatically from the teams and judges files." },
  { kind: "teams", label: "Teams & speakers", help: "One row per team. Speakers in columns speaker1, speaker2, …" },
  { kind: "adjudicators", label: "Judges", help: "Rating 0–10 (higher = stronger). Judges are automatically conflicted with their own institution." },
  { kind: "rooms", label: "Rooms", help: "Higher priority rooms are used for the top brackets." },
  { kind: "conflicts", label: "Conflicts", help: "Import judges and teams first. type = team, institution or judge." },
];

export function ImportClient({ slug, speakersPerTeam }: { slug: string; speakersPerTeam: number }) {
  const [kind, setKind] = useState<ImportKind>("teams");
  const [csv, setCsv] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();

  const reset = () => { setPlan(null); setResult(null); };

  async function onFile(file: File | undefined) {
    if (!file) return;
    setFileName(file.name);
    setCsv(await file.text());
    reset();
  }

  const preview = () =>
    start(async () => {
      setResult(null);
      try {
        setPlan(await previewAction(slug, kind, csv));
      } catch (e) {
        setResult({ ok: false, message: (e as Error).message });
      }
    });

  const apply = () =>
    start(async () => {
      try {
        const res = await applyAction(slug, kind, csv);
        if (res.ok) {
          const parts = Object.entries(res.counts).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`);
          setResult({ ok: true, message: `Imported ${parts.join(", ") || "nothing"}.` });
          setPlan(null);
          setCsv("");
          setFileName(null);
        } else {
          setResult({ ok: false, message: res.message });
          if (res.plan) setPlan(res.plan);
        }
      } catch (e) {
        setResult({ ok: false, message: (e as Error).message });
      }
    });

  const current = KINDS.find((k) => k.kind === kind)!;
  const columns = plan?.preview[0] ? Object.keys(plan.preview[0].cells) : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        {KINDS.map((k) => (
          <button key={k.kind} onClick={() => { setKind(k.kind); reset(); }}
            className={cx("rounded-full border px-3 py-1 text-sm", k.kind === kind ? "border-blue-700 bg-blue-700 text-white" : "bg-white hover:bg-slate-50")}>
            {k.label}
          </button>
        ))}
      </div>

      <Card title={`Import ${current.label.toLowerCase()}`}
        actions={<a className="text-sm text-blue-700 underline" href={`/admin/t/${slug}/import/template/${kind}`}>Download template</a>}>
        <p className="mb-3 text-sm text-slate-600">
          {current.help}
          {kind === "teams" && ` This format has ${speakersPerTeam} speakers per team.`}
        </p>
        <div className="space-y-3">
          <input type="file" accept=".csv,text/csv,text/plain" onChange={(e) => onFile(e.target.files?.[0])} className="text-sm" />
          <textarea value={csv} onChange={(e) => { setCsv(e.target.value); setFileName(null); reset(); }}
            placeholder="…or paste CSV here (first line = column names)" rows={8} className={inputClass + " font-mono"} />
          <div className="flex items-center gap-3">
            <Button onClick={preview} disabled={!csv.trim() || pending}>{pending && !plan ? "Checking…" : "Check file"}</Button>
            {fileName && <span className="text-sm text-slate-500">{fileName}</span>}
          </div>
        </div>
      </Card>

      {result && <Alert kind={result.ok ? "success" : "error"}>{result.message}</Alert>}

      {plan && (
        <Card title="Preview">
          <div className="space-y-3">
            {plan.errors.length > 0 ? (
              <Alert kind="error">
                <b>{plan.errors.length} error(s).</b> Nothing will be imported until they are fixed.
                <ul className="mt-2 list-inside list-disc">
                  {plan.errors.map((e, i) => (
                    <li key={i}>{e.line ? `Line ${e.line}` : "File"}{e.column ? ` (${e.column})` : ""}: {e.message}</li>
                  ))}
                </ul>
              </Alert>
            ) : (
              <Alert kind="info">Ready to import: <b>{plan.summary}</b></Alert>
            )}
            {plan.warnings.length > 0 && (
              <Alert kind="warning">
                <ul className="list-inside list-disc">
                  {plan.warnings.map((w, i) => (
                    <li key={i}>{w.line ? `Line ${w.line}: ` : ""}{w.message}</li>
                  ))}
                </ul>
              </Alert>
            )}
            {plan.preview.length > 0 && (
              <div className="max-h-96 overflow-auto rounded border">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-slate-100 text-left">
                    <tr><th className="px-2 py-1">Line</th>{columns.map((c) => <th key={c} className="px-2 py-1 capitalize">{c}</th>)}</tr>
                  </thead>
                  <tbody>
                    {plan.preview.map((r) => (
                      <tr key={r.line} className="border-t">
                        <td className="px-2 py-1 text-slate-500">{r.line}</td>
                        {columns.map((c) => <td key={c} className="px-2 py-1">{r.cells[c]}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Button onClick={apply} disabled={plan.errors.length > 0 || pending}>
              {pending ? "Importing…" : "Import"}
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
