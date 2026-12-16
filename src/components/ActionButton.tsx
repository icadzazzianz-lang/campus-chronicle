"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import type { ActionResult } from "@/app/admin/t/[slug]/actions";

/** Runs a server action, then shows its message and any draw warnings. */
export function ActionButton({ run, label, variant = "primary", confirm, pendingLabel }: {
  run: () => Promise<ActionResult>;
  label: string;
  variant?: "primary" | "secondary" | "danger";
  confirm?: string;
  pendingLabel?: string;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const router = useRouter();
  return (
    <span className="inline-flex flex-col gap-1">
      <Button
        variant={variant}
        disabled={pending}
        onClick={() => {
          if (confirm && !window.confirm(confirm)) return;
          start(async () => {
            const r = await run();
            setResult(r);
            router.refresh();
          });
        }}
      >
        {pending ? pendingLabel ?? "Working…" : label}
      </Button>
      {result?.message && <span className={result.ok ? "text-xs text-green-700" : "text-xs text-red-700"}>{result.message}</span>}
      {result?.warnings && result.warnings.length > 0 && (
        <span className="text-xs text-amber-800">{result.warnings.length} warning(s) — see the draw.</span>
      )}
    </span>
  );
}
