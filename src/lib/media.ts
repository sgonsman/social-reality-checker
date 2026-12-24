import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

function run(command: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (error) => reject(error));
    child.on("close", (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${command} failed: ${stderr.slice(-500) || `exit ${code}`}`));
    });
  });
}

export async function assertFfmpeg(): Promise<void> {
  try {
    await run("ffmpeg", ["-version"]);
    await run("ffprobe", ["-version"]);
  } catch {
    throw new Error("ffmpeg and ffprobe are required. Install ffmpeg, then restart the app.");
  }
}

export async function probeDurationSeconds(filePath: string): Promise<number> {
  const { stdout } = await run("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "default=noprint_wrappers=1:nokey=1",
    filePath,
  ]);
  const duration = Number(stdout.trim());
  return Number.isFinite(duration) ? duration : 0;
}

export async function extractAudio(videoPath: string, audioPath: string): Promise<boolean> {
  try {
    await run("ffmpeg", [
      "-y",
      "-i",
      videoPath,
      "-vn",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-c:a",
      "pcm_s16le",
      audioPath,
    ]);
    const stat = await fs.stat(audioPath);
    return stat.size > 44;
  } catch {
    return false;
  }
}

export async function extractFrames(videoPath: string, framesDir: string): Promise<string[]> {
  await fs.mkdir(framesDir, { recursive: true });
  const duration = await probeDurationSeconds(videoPath);
  const interval = duration > 40 ? 4 : duration > 16 ? 2 : 1;
  const pattern = path.join(framesDir, "frame-%03d.jpg");
  await run("ffmpeg", [
    "-y",
    "-i",
    videoPath,
    "-vf",
    `fps=1/${interval},scale=960:-2`,
    "-frames:v",
    "12",
    "-q:v",
    "3",
    pattern,
  ]);
  const files = (await fs.readdir(framesDir))
    .filter((name) => name.endsWith(".jpg"))
    .sort()
    .map((name) => path.join(framesDir, name));
  return files;
}

export function extensionFor(filename: string, contentType: string): string {
  const fromName = path.extname(filename).toLowerCase();
  if ([".mp4", ".webm", ".mov", ".mkv", ".m4v"].includes(fromName)) return fromName;
  if (contentType.includes("webm")) return ".webm";
  if (contentType.includes("quicktime")) return ".mov";
  return ".mp4";
}
