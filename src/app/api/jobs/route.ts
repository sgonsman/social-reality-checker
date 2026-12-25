import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { createJob } from "@/lib/jobs";
import { runPipeline } from "@/lib/pipeline";
import { initialSteps } from "@/lib/steps";
import { saveUpload, uploadError, uploadRequestTooLarge } from "@/lib/upload";
import { uploadTooLargeMessage } from "@/lib/limits";

export const runtime = "nodejs";
export const maxDuration = 600;

export async function POST(request: Request) {
  if (uploadRequestTooLarge(request)) {
    return NextResponse.json({ error: uploadTooLargeMessage() }, { status: 413 });
  }
  const form = await request.formData();
  const url = String(form.get("url") ?? "").trim();
  const upload = form.get("video");

  if (!url && !(upload instanceof File)) {
    return NextResponse.json({ error: "Provide a post URL or upload a screen recording." }, { status: 400 });
  }
  if (url && upload instanceof File && upload.size > 0) {
    return NextResponse.json({ error: "Send either a URL or a screen recording, not both." }, { status: 400 });
  }

  const inputKind = upload instanceof File && upload.size > 0 ? "upload" : "url";
  const id = randomUUID();

  if (inputKind === "url") {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return NextResponse.json({ error: "Only http and https URLs are accepted." }, { status: 400 });
      }
    } catch {
      return NextResponse.json({ error: "Enter a valid URL." }, { status: 400 });
    }
  }

  let uploadPath: string | undefined;
  let uploadName: string | undefined;
  let uploadType: string | undefined;

  if (inputKind === "upload" && upload instanceof File) {
    const invalid = uploadError(upload);
    if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
    ({ uploadPath, uploadName, uploadType } = await saveUpload(id, upload));
  }

  const job = createJob({
    id,
    createdAt: new Date().toISOString(),
    status: "queued",
    inputKind,
    sourceLabel: inputKind === "url" ? url : uploadName || "Uploaded recording",
    steps: initialSteps(inputKind),
    message: "Starting the fact-check.",
  });

  void runPipeline(id, {
    url: inputKind === "url" ? url : undefined,
    uploadPath,
    uploadName,
    uploadType,
  });

  return NextResponse.json(job, { status: 202 });
}
