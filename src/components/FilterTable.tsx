"use client";
import { useState } from "react";
import type { Table } from "@/lib/services/tables";
import { DataTable } from "./DataTable";
import { inputClass } from "./ui";

/** DataTable with a search box ("find my room / my name"). */
export function FilterTable({ table, placeholder = "Search team, speaker or judge…" }: { table: Table; placeholder?: string }) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const rows = needle ? table.rows.filter((r) => r.some((c) => String(c).toLowerCase().includes(needle))) : table.rows;
  return (
    <div className="space-y-2">
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} className={inputClass} />
      <DataTable table={{ ...table, rows }} />
    </div>
  );
}
