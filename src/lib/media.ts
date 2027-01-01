import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import {
  CAPTION_BAND_CHANGE,
  MAX_OCR_CANDIDATE_FRAMES,
  MAX_OCR_FRAMES,
  OCR_FRAME_MAX_WIDTH,
  TITLE_BAND_CHANGE,
  TRANSCRIBE_MAX_BYTES,
  TRANSCRIBE_MAX_CHUNK_SECONDS,
} from "./limits";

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

export async function fileSizeBytes(filePath: string): Promise<number> {
  const stat = await fs.stat(filePath);
  return stat.size;
}

export function ocrFrameScaleFilter(maxWidth = OCR_FRAME_MAX_WIDTH): string {
  return `scale='min(${maxWidth},iw)':-2`;
}

export async function probeImageSize(imagePath: string): Promise<{ width: number; height: number }> {
  const { stdout } = await run("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=width,height",
    "-of",
    "csv=p=0:s=x",
    imagePath,
  ]);
  const [width, height] = stdout
    .trim()
    .split("x")
    .map((value) => Number(value));
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error(`Could not read image size for ${path.basename(imagePath)}.`);
  }
  return { width, height };
}

export async function resizeFrameForVision(
  imagePath: string,
  outputPath = imagePath,
  maxWidth = OCR_FRAME_MAX_WIDTH,
): Promise<string> {
  const size = await probeImageSize(imagePath);
  if (size.width <= maxWidth) {
    if (outputPath !== imagePath) await fs.copyFile(imagePath, outputPath);
    return outputPath;
  }

  const tempPath = `${outputPath}.resize.jpg`;
  try {
    await run("ffmpeg", [
      "-y",
      "-i",
      imagePath,
      "-vf",
      ocrFrameScaleFilter(maxWidth),
      "-q:v",
      "4",
      tempPath,
    ]);
    await fs.rename(tempPath, outputPath);
  } finally {
    await fs.rm(tempPath, { force: true });
  }
  return outputPath;
}

export function planTranscriptionChunks(input: {
  durationSeconds: number;
  fileBytes: number;
  maxBytes?: number;
  maxChunkSeconds?: number;
}): { needsSplit: boolean; chunkSeconds: number } {
  const maxBytes = input.maxBytes ?? TRANSCRIBE_MAX_BYTES;
  const maxChunkSeconds = input.maxChunkSeconds ?? TRANSCRIBE_MAX_CHUNK_SECONDS;
  const duration = Math.max(input.durationSeconds, 1);
  if (input.fileBytes <= maxBytes && duration <= maxChunkSeconds) {
    return { needsSplit: false, chunkSeconds: duration };
  }
  const bytesPerSecond = input.fileBytes / duration;
  const bySize = Math.floor((maxBytes * 0.9) / Math.max(bytesPerSecond, 1));
  const chunkSeconds = Math.max(15, Math.min(maxChunkSeconds, bySize || maxChunkSeconds));
  return { needsSplit: true, chunkSeconds };
}

async function encodeSpeechAudio(videoPath: string, audioPath: string, codecArgs: string[]): Promise<boolean> {
  try {
    await run("ffmpeg", ["-y", "-i", videoPath, "-vn", "-ac", "1", "-ar", "16000", ...codecArgs, audioPath]);
    const size = await fileSizeBytes(audioPath);
    return size > 256;
  } catch {
    return false;
  }
}

export async function extractAudio(videoPath: string, audioPath: string): Promise<boolean> {
  const ext = path.extname(audioPath).toLowerCase();
  if (ext === ".wav") {
    return encodeSpeechAudio(videoPath, audioPath, ["-c:a", "pcm_s16le"]);
  }
  if (ext === ".m4a") {
    return encodeSpeechAudio(videoPath, audioPath, ["-c:a", "aac", "-b:a", "48k"]);
  }
  if (await encodeSpeechAudio(videoPath, audioPath, ["-c:a", "libmp3lame", "-b:a", "48k"])) {
    return true;
  }
  const m4aPath = audioPath.replace(/\.[^.]+$/, ".m4a");
  if (await encodeSpeechAudio(videoPath, m4aPath, ["-c:a", "aac", "-b:a", "48k"])) {
    return true;
  }
  return encodeSpeechAudio(videoPath, audioPath.replace(/\.[^.]+$/, ".wav"), ["-c:a", "pcm_s16le"]);
}

async function splitAudioFile(
  audioPath: string,
  outputDir: string,
  chunkSeconds: number,
): Promise<string[]> {
  await fs.mkdir(outputDir, { recursive: true });
  const ext = path.extname(audioPath) || ".mp3";
  const pattern = path.join(outputDir, `chunk-%03d${ext}`);
  await run("ffmpeg", [
    "-y",
    "-i",
    audioPath,
    "-f",
    "segment",
    "-segment_time",
    String(chunkSeconds),
    "-reset_timestamps",
    "1",
    "-c",
    "copy",
    pattern,
  ]);
  return (await fs.readdir(outputDir))
    .filter((name) => name.startsWith("chunk-") && name.endsWith(ext))
    .sort()
    .map((name) => path.join(outputDir, name));
}

async function recompressSpeechAudio(inputPath: string, outputPath: string): Promise<void> {
  try {
    await run("ffmpeg", [
      "-y",
      "-i",
      inputPath,
      "-ac",
      "1",
      "-ar",
      "16000",
      "-c:a",
      "libmp3lame",
      "-b:a",
      "32k",
      outputPath,
    ]);
  } catch {
    await run("ffmpeg", [
      "-y",
      "-i",
      inputPath,
      "-ac",
      "1",
      "-ar",
      "16000",
      "-c:a",
      "aac",
      "-b:a",
      "32k",
      outputPath,
    ]);
  }
}

export interface PreparedTranscriptionAudio {
  hasAudio: boolean;
  chunks: string[];
  compressedBytes: number;
  split: boolean;
}

export async function prepareAudioForTranscription(
  videoPath: string,
  workDir: string,
): Promise<PreparedTranscriptionAudio> {
  const mp3Path = path.join(workDir, "audio.mp3");
  const extracted = await extractAudio(videoPath, mp3Path);
  if (!extracted) {
    return { hasAudio: false, chunks: [], compressedBytes: 0, split: false };
  }

  let audioPath = mp3Path;
  const candidates = [mp3Path, path.join(workDir, "audio.m4a"), path.join(workDir, "audio.wav")];
  let found = "";
  for (const candidate of candidates) {
    try {
      const size = await fileSizeBytes(candidate);
      if (size > 256) {
        found = candidate;
        break;
      }
    } catch {
      // try the next compressed or wav fallback
    }
  }
  if (!found) {
    return { hasAudio: false, chunks: [], compressedBytes: 0, split: false };
  }
  audioPath = found;

  let bytes = await fileSizeBytes(audioPath);
  if (bytes > TRANSCRIBE_MAX_BYTES) {
    const tighter = path.join(workDir, "audio-small.mp3");
    await recompressSpeechAudio(audioPath, tighter);
    audioPath = tighter;
    bytes = await fileSizeBytes(audioPath);
  }

  const duration = await probeDurationSeconds(audioPath);
  let plan = planTranscriptionChunks({ durationSeconds: duration, fileBytes: bytes });
  if (!plan.needsSplit) {
    if (bytes > TRANSCRIBE_MAX_BYTES) {
      throw new Error("The extracted audio is still larger than the speech-to-text file limit.");
    }
    return { hasAudio: true, chunks: [audioPath], compressedBytes: bytes, split: false };
  }

  let chunkSeconds = plan.chunkSeconds;
  let chunks: string[] = [];
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const chunkDir = path.join(workDir, `audio-chunks-${attempt}`);
    chunks = await splitAudioFile(audioPath, chunkDir, chunkSeconds);
    if (chunks.length === 0) break;
    const sizes = await Promise.all(chunks.map((chunk) => fileSizeBytes(chunk)));
    if (sizes.every((size) => size <= TRANSCRIBE_MAX_BYTES)) {
      return { hasAudio: true, chunks, compressedBytes: bytes, split: true };
    }
    chunkSeconds = Math.max(15, Math.floor(chunkSeconds / 2));
  }

  throw new Error("The recording audio could not be split into pieces small enough to transcribe.");
}

export function planFrameCapture(
  durationSeconds: number,
  maxFrames = MAX_OCR_CANDIDATE_FRAMES,
): { interval: number; maxFrames: number; fps: number } {
  const duration = Math.max(durationSeconds, 1);
  const cap = Math.max(1, maxFrames);
  if (duration <= cap) {
    return { interval: 1, maxFrames: Math.max(1, Math.ceil(duration)), fps: 1 };
  }
  const interval = duration / cap;
  return { interval, maxFrames: cap, fps: 1 / interval };
}

export function meanAbsDiff(left: Uint8Array, right: Uint8Array): number {
  const length = Math.min(left.length, right.length);
  if (length === 0) return 0;
  let sum = 0;
  for (let index = 0; index < length; index += 1) {
    sum += Math.abs(left[index] - right[index]);
  }
  return sum / length;
}

export interface CaptionBandFrame {
  bottom: Uint8Array;
  center: Uint8Array;
}

export function selectCaptionChangeIndexes(
  frames: CaptionBandFrame[],
  options?: {
    bottomThreshold?: number;
    centerThreshold?: number;
    maxFrames?: number;
  },
): number[] {
  if (frames.length === 0) return [];
  const bottomThreshold = options?.bottomThreshold ?? CAPTION_BAND_CHANGE;
  const centerThreshold = options?.centerThreshold ?? TITLE_BAND_CHANGE;
  const maxFrames = options?.maxFrames ?? MAX_OCR_FRAMES;
  const kept = [0];
  let last = frames[0];
  for (let index = 1; index < frames.length; index += 1) {
    const frame = frames[index];
    const captionChanged = meanAbsDiff(frame.bottom, last.bottom) >= bottomThreshold;
    const titleChanged = meanAbsDiff(frame.center, last.center) >= centerThreshold;
    if (captionChanged || titleChanged) {
      kept.push(index);
      last = frame;
    }
  }
  const lastIndex = frames.length - 1;
  if (kept[kept.length - 1] !== lastIndex) kept.push(lastIndex);
  return selectEvenly(kept, Math.max(1, maxFrames));
}

function splitBandFrames(raw: Buffer, frameSize: number): Uint8Array[] {
  const frames: Uint8Array[] = [];
  for (let offset = 0; offset + frameSize <= raw.length; offset += frameSize) {
    frames.push(new Uint8Array(raw.subarray(offset, offset + frameSize)));
  }
  return frames;
}

async function readBandFrames(
  videoPath: string,
  filter: string,
  frameSize: number,
  label: string,
): Promise<Uint8Array[]> {
  const rawPath = `${videoPath}.${label}.${frameSize}.gray`;
  try {
    await run("ffmpeg", [
      "-y",
      "-i",
      videoPath,
      "-vf",
      filter,
      "-f",
      "rawvideo",
      "-pix_fmt",
      "gray",
      rawPath,
    ]);
    const raw = await fs.readFile(rawPath);
    return splitBandFrames(raw, frameSize);
  } finally {
    await fs.rm(rawPath, { force: true });
  }
}

export function selectEvenly<T>(items: T[], max: number): T[] {
  if (max <= 0) return [];
  if (items.length <= max) return items;
  if (max === 1) return [items[0]];
  const picked: T[] = [];
  const last = items.length - 1;
  for (let index = 0; index < max; index += 1) {
    const at = Math.round((index * last) / (max - 1));
    const item = items[at];
    if (picked[picked.length - 1] !== item) picked.push(item);
  }
  return picked;
}

export async function extractFrames(videoPath: string, framesDir: string): Promise<string[]> {
  await fs.mkdir(framesDir, { recursive: true });
  const duration = await probeDurationSeconds(videoPath);
  const plan = planFrameCapture(duration);
  const candidateDir = path.join(framesDir, "candidates");
  await fs.mkdir(candidateDir, { recursive: true });
  const pattern = path.join(candidateDir, "candidate-%03d.jpg");
  await run("ffmpeg", [
    "-y",
    "-i",
    videoPath,
    "-vf",
    `fps=${plan.fps},${ocrFrameScaleFilter()}`,
    "-frames:v",
    String(plan.maxFrames),
    "-q:v",
    "4",
    pattern,
  ]);
  const candidates = (await fs.readdir(candidateDir))
    .filter((name) => name.endsWith(".jpg"))
    .sort()
    .map((name) => path.join(candidateDir, name));
  if (candidates.length === 0) return [];

  const fpsFilter = `fps=${plan.fps}`;
  const bottomSize = 80 * 24;
  const centerSize = 80 * 24;
  let selectedIndexes = candidates.map((_, index) => index);
  try {
    const [bottomFrames, centerFrames] = await Promise.all([
      readBandFrames(
        videoPath,
        `${fpsFilter},crop=iw:ih*0.22:0:ih*0.70,scale=80:24,format=gray`,
        bottomSize,
        "caption",
      ),
      readBandFrames(
        videoPath,
        `${fpsFilter},crop=iw:ih*0.28:0:ih*0.32,scale=80:24,format=gray`,
        centerSize,
        "title",
      ),
    ]);
    const count = Math.min(candidates.length, bottomFrames.length, centerFrames.length);
    if (count > 0) {
      selectedIndexes = selectCaptionChangeIndexes(
        Array.from({ length: count }, (_, index) => ({
          bottom: bottomFrames[index],
          center: centerFrames[index],
        })),
      );
    }
  } catch {
    selectedIndexes = selectEvenly(
      candidates.map((_, index) => index),
      MAX_OCR_FRAMES,
    );
  }

  const selected: string[] = [];
  for (const [offset, candidateIndex] of selectedIndexes.entries()) {
    const source = candidates[candidateIndex];
    if (!source) continue;
    const target = path.join(framesDir, `frame-${String(offset + 1).padStart(3, "0")}.jpg`);
    await fs.copyFile(source, target);
    selected.push(target);
  }
  await fs.rm(candidateDir, { recursive: true, force: true });
  return selected;
}

export function extensionFor(filename: string, contentType: string): string {
  const fromName = path.extname(filename).toLowerCase();
  if ([".mp4", ".webm", ".mov", ".mkv", ".m4v"].includes(fromName)) return fromName;
  if (contentType.includes("webm")) return ".webm";
  if (contentType.includes("quicktime")) return ".mov";
  return ".mp4";
}
