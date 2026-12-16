import { createSupabaseServiceClient } from "@/lib/db/client-service";
import { getJudgeAssignment } from "@/lib/services/ballots";
import { JudgeBallot } from "./JudgeBallot";

export const dynamic = "force-dynamic";
export const metadata = { title: "Ballot", robots: { index: false } };

export default async function JudgePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const assignment = await getJudgeAssignment(createSupabaseServiceClient(), token);
  if (!assignment) {
    return (
      <main className="mx-auto max-w-md p-4">
        <h1 className="text-xl font-semibold">Link not recognised</h1>
        <p className="mt-2 text-slate-600">This judge link is not valid. Please ask the tab room for your personal link or QR code.</p>
      </main>
    );
  }
  return <JudgeBallot token={token} initial={assignment} />;
}
