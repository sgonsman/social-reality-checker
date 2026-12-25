import { NextResponse } from "next/server";
import { getJob, updateJob } from "@/lib/jobs";
import { logJob } from "@/lib/log";
import { continueConfirmedTranscript } from "@/lib/pipeline";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const job = getJob(id);
  if (!job) {
    return NextResponse.json({ error: "That job was not found. Local jobs last only while the app is running." }, { status: 404 });
  }
  if (job.status !== "needs_confirmation") {
    return NextResponse.json({ error: "This job is not waiting for transcript confirmation." }, { status: 409 });
  }
  if (!job.transcript?.text.trim()) {
    return NextResponse.json({ error: "No transcript is available to confirm." }, { status: 400 });
  }

  const next = updateJob(id, {
    status: "queued",
    message: "Continuing the fact-check from the confirmed transcript.",
  });
  logJob(id, "transcript confirmation accepted");
  void continueConfirmedTranscript(id);
  return NextResponse.json(next ?? job, { status: 202 });
}
