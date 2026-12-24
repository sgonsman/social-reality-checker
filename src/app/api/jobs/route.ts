import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { createJob } from "@/lib/jobs";
import { extensionFor } from "@/lib/media";
import { runPipeline } from "@/lib/pipeline";
import { initialSteps } from "@/lib/steps";
import { ensureJobDir } from "@/lib/workdir";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-matroska",
  "application/octet-stream",
]);

export async function POST(request: Request) {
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
    if (upload.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: "The recording is larger than 100 MB." }, { status: 400 });
    }
    if (upload.type && !ALLOWED_TYPES.has(upload.type) && !upload.name.match(/\.(mp4|webm|mov|mkv|m4v)$/i)) {
      return NextResponse.json({ error: "Upload an mp4, webm, mov, or mkv screen recording." }, { status: 400 });
    }
    const dir = await ensureJobDir(id);
    uploadName = upload.name || "recording.mp4";
    uploadType = upload.type || "video/mp4";
    uploadPath = path.join(dir, `upload${extensionFor(uploadName, uploadType)}`);
    await fs.writeFile(uploadPath, Buffer.from(await upload.arrayBuffer()));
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
