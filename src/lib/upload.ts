import fs from "node:fs/promises";
import path from "node:path";
import { extensionFor } from "./media";
import { ensureJobDir } from "./workdir";

export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

const ALLOWED_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-matroska",
  "application/octet-stream",
]);

export function uploadError(upload: File): string | null {
  if (upload.size > MAX_UPLOAD_BYTES) return "The recording is larger than 100 MB.";
  if (upload.type && !ALLOWED_TYPES.has(upload.type) && !upload.name.match(/\.(mp4|webm|mov|mkv|m4v)$/i)) {
    return "Upload an mp4, webm, mov, or mkv screen recording.";
  }
  return null;
}

export async function saveUpload(
  jobId: string,
  upload: File,
): Promise<{ uploadPath: string; uploadName: string; uploadType: string }> {
  const dir = await ensureJobDir(jobId);
  const uploadName = upload.name || "recording.mp4";
  const uploadType = upload.type || "video/mp4";
  const uploadPath = path.join(dir, `upload${extensionFor(uploadName, uploadType)}`);
  await fs.writeFile(uploadPath, Buffer.from(await upload.arrayBuffer()));
  return { uploadPath, uploadName, uploadType };
}
