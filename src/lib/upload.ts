import { createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import { MAX_UPLOAD_BYTES, uploadTooLargeMessage } from "./limits";
import { extensionFor } from "./media";
import { ensureJobDir } from "./workdir";

export { MAX_UPLOAD_BYTES };

const ALLOWED_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-matroska",
  "application/octet-stream",
]);

export const MAX_UPLOAD_REQUEST_BYTES = MAX_UPLOAD_BYTES + 2 * 1024 * 1024;

export function uploadError(upload: File): string | null {
  if (upload.size > MAX_UPLOAD_BYTES) return uploadTooLargeMessage();
  if (upload.type && !ALLOWED_TYPES.has(upload.type) && !upload.name.match(/\.(mp4|webm|mov|mkv|m4v)$/i)) {
    return "Upload an mp4, webm, mov, or mkv screen recording.";
  }
  return null;
}

export function uploadRequestTooLarge(request: Request): boolean {
  const length = Number(request.headers.get("content-length") || "0");
  return Number.isFinite(length) && length > MAX_UPLOAD_REQUEST_BYTES;
}

export async function saveUpload(
  jobId: string,
  upload: File,
): Promise<{ uploadPath: string; uploadName: string; uploadType: string }> {
  const dir = await ensureJobDir(jobId);
  const uploadName = upload.name || "recording.mp4";
  const uploadType = upload.type || "video/mp4";
  const uploadPath = path.join(dir, `upload${extensionFor(uploadName, uploadType)}`);
  await pipeline(Readable.fromWeb(upload.stream() as never), createWriteStream(uploadPath));
  return { uploadPath, uploadName, uploadType };
}
