"use client";
import { ActionButton } from "@/components/ActionButton";
import { availableActions, type RoundAction, type RoundStatus } from "@/lib/engine/rounds/state-machine";
import { advanceRoundAction } from "./actions";

const LABELS: Record<RoundAction, { label: string; variant?: "primary" | "secondary" | "danger"; confirm?: string }> = {
  release_draw: { label: "Release draw", confirm: "Publish this draw to judges and the public?" },
  unrelease_draw: { label: "Un-release draw", variant: "secondary" },
  release_motion: { label: "Release motion", confirm: "Show the motion to everyone now?" },
  start_debating: { label: "Start debating", variant: "secondary" },
  mark_ballots_in: { label: "Mark ballots in", variant: "secondary" },
  confirm_results: { label: "Confirm results", confirm: "Confirm the results? The next round's draft draw will be generated." },
  reopen: { label: "Re-open round", variant: "danger", confirm: "Re-open this round to change ballots? Standings will update when you confirm again." },
};

export function RoundActions({ slug, roundId, status }: { slug: string; roundId: string; status: RoundStatus }) {
  return (
    <div className="flex flex-wrap gap-2">
      {availableActions(status).map((a) => (
        <ActionButton key={a} label={LABELS[a].label} variant={LABELS[a].variant} confirm={LABELS[a].confirm}
          run={advanceRoundAction.bind(null, slug, roundId, a)} />
      ))}
    </div>
  );
}
