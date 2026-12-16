import { cx } from "@/components/ui";

const styles: Record<string, string> = {
  pending: "bg-slate-100 text-slate-700",
  partial: "bg-amber-100 text-amber-900",
  submitted: "bg-green-100 text-green-800",
  conflict: "bg-red-100 text-red-800",
  confirmed: "bg-blue-100 text-blue-800",
  draft: "bg-slate-100 text-slate-700",
  released: "bg-indigo-100 text-indigo-800",
  motion_released: "bg-purple-100 text-purple-800",
  debating: "bg-amber-100 text-amber-900",
  ballots_in: "bg-green-100 text-green-800",
};
const labels: Record<string, string> = {
  pending: "Pending", partial: "Partial", submitted: "Submitted", conflict: "Conflict", confirmed: "Confirmed",
  draft: "Draft", released: "Draw released", motion_released: "Motion released", debating: "Debating", ballots_in: "Ballots in",
};

export function StatusBadge({ status }: { status: string }) {
  return <span className={cx("inline-block rounded px-2 py-0.5 text-xs font-medium", styles[status] ?? "bg-slate-100")}>{labels[status] ?? status}</span>;
}
