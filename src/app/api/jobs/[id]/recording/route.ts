import { NextResponse } from "next/server";
import { getJob, updateJob } from "@/lib/jobs";
import { logJob } from "@/lib/log";
import { continueWithRecording } from "@/lib/pipeline";
import { uploadTooLargeMessage } from "@/lib/limits";
import { saveUpload, uploadError, uploadRequestTooLarge } from "@/lib/upload";

export const runtime = "nodejs";
export const maxDuration = 600;

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const job = getJob(id);
  if (!job) {
    return NextResponse.json({ error: "That job was not found. Local jobs last only while the app is running." }, { status: 404 });
  }
  if (job.status !== "needs_confirmation" && job.status !== "needs_upload") {
    return NextResponse.json({ error: "This job is not waiting for a screen recording." }, { status: 409 });
  }

  if (uploadRequestTooLarge(request)) {
    return NextResponse.json({ error: uploadTooLargeMessage() }, { status: 413 });
  }

  const form = await request.formData();
  const upload = form.get("video");
  if (!(upload instanceof File) || upload.size === 0) {
    return NextResponse.json({ error: "Choose a screen recording to upload." }, { status: 400 });
  }
  const invalid = uploadError(upload);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });

  const saved = await saveUpload(id, upload);
  const next = updateJob(id, {
    status: "queued",
    inputKind: "upload",
    sourceLabel: saved.uploadName,
    message: "Starting the fact-check from the screen recording.",
  });
  logJob(id, "screen recording accepted");
  void continueWithRecording(id, saved);
  return NextResponse.json(next ?? job, { status: 202 });
}
