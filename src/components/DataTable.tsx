import type { Table } from "@/lib/services/tables";
import { cx } from "@/components/ui";

export function DataTable({ table, className, highlight }: { table: Table; className?: string; highlight?: (row: Table["rows"][number]) => boolean }) {
  const numeric = new Set(table.numeric ?? []);
  return (
    <div className={cx("overflow-x-auto rounded-lg border bg-white", className)}>
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-slate-600">
          <tr>{table.headers.map((h, i) => <th key={i} className={cx("whitespace-nowrap px-3 py-2 font-medium", numeric.has(i) && "text-right")}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {table.rows.map((r, i) => (
            <tr key={i} className={cx("border-t", highlight?.(r) && "bg-amber-50")}>
              {r.map((c, j) => <td key={j} className={cx("px-3 py-2", numeric.has(j) && "text-right tabular-nums", j === 0 && "whitespace-nowrap")}>{c}</td>)}
            </tr>
          ))}
          {table.rows.length === 0 && <tr><td colSpan={table.headers.length} className="px-3 py-6 text-center text-slate-500">Nothing yet.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
