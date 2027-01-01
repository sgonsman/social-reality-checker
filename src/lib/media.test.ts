import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { MAX_OCR_FRAMES, OCR_FRAME_MAX_WIDTH, TRANSCRIBE_MAX_BYTES } from "./limits";
import {
  fileSizeBytes,
  ocrFrameScaleFilter,
  planFrameCapture,
  planTranscriptionChunks,
  extractFrames,
  prepareAudioForTranscription,
  probeImageSize,
  resizeFrameForVision,
  selectCaptionChangeIndexes,
  selectEvenly,
} from "./media";

const tempDirs: string[] = [];

function run(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.slice(-400) || `exit ${code}`));
    });
  });
}

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "src-media-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe("transcription chunk planning", () => {
  it("keeps a short compressed file as one piece", () => {
    const plan = planTranscriptionChunks({
      durationSeconds: 360,
      fileBytes: 2 * 1024 * 1024,
    });
    expect(plan.needsSplit).toBe(false);
  });

  it("splits audio that is over the speech-to-text size cap", () => {
    const plan = planTranscriptionChunks({
      durationSeconds: 40 * 60,
      fileBytes: TRANSCRIBE_MAX_BYTES + 5 * 1024 * 1024,
    });
    expect(plan.needsSplit).toBe(true);
    expect(plan.chunkSeconds).toBeLessThanOrEqual(10 * 60);
    expect(plan.chunkSeconds).toBeGreaterThanOrEqual(15);
  });

  it("splits long audio even when the compressed file is under the size cap", () => {
    const plan = planTranscriptionChunks({
      durationSeconds: 25 * 60,
      fileBytes: 8 * 1024 * 1024,
    });
    expect(plan.needsSplit).toBe(true);
    expect(plan.chunkSeconds).toBe(10 * 60);
  });
});

function band(fill: number, size = 8): Uint8Array {
  return new Uint8Array(Array.from({ length: size }, () => fill));
}

describe("frame capture planning", () => {
  it("scans a long recording across the whole duration instead of only the opening seconds", () => {
    const plan = planFrameCapture(396);
    expect(plan.fps).toBe(1);
    expect(plan.maxFrames).toBeGreaterThan(300);
    expect(plan.interval * (plan.maxFrames - 1)).toBeGreaterThan(300);
  });

  it("keeps one frame per second on a short clip", () => {
    expect(planFrameCapture(8)).toEqual({ interval: 1, maxFrames: 8, fps: 1 });
  });

  it("keeps the first and last items when thinning a long list", () => {
    expect(selectEvenly(["a", "b", "c", "d", "e"], 3)).toEqual(["a", "c", "e"]);
  });

  it("keeps frames when the caption or title band changes and drops repeats", () => {
    const frames = [
      { bottom: band(10), center: band(10) },
      { bottom: band(10), center: band(10) },
      { bottom: band(80), center: band(10) },
      { bottom: band(80), center: band(10) },
      { bottom: band(80), center: band(90) },
    ];
    expect(selectCaptionChangeIndexes(frames, { maxFrames: 8 })).toEqual([0, 2, 4]);
  });

  it("caps caption-change frames without dropping the start and end of the recording", () => {
    const frames = Array.from({ length: 12 }, (_, index) => ({
      bottom: band(index * 30),
      center: band(index * 30),
    }));
    const selected = selectCaptionChangeIndexes(frames, {
      bottomThreshold: 10,
      centerThreshold: 10,
      maxFrames: 4,
    });
    expect(selected[0]).toBe(0);
    expect(selected[selected.length - 1]).toBe(11);
    expect(selected.length).toBeLessThanOrEqual(4);
  });

  it("captures frames from the end of a longer clip, not only the opening", async () => {
    const dir = await makeTempDir();
    const videoPath = path.join(dir, "clip.mp4");
    await run("ffmpeg", [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=red:s=320x240:d=2",
      "-f",
      "lavfi",
      "-i",
      "color=c=blue:s=320x240:d=2",
      "-filter_complex",
      "[0:v][1:v]concat=n=2:v=1:a=0",
      "-c:v",
      "libx264",
      videoPath,
    ]);
    const frames = await extractFrames(videoPath, path.join(dir, "frames"));
    expect(frames.length).toBeGreaterThanOrEqual(2);
    expect(frames.length).toBeLessThanOrEqual(MAX_OCR_FRAMES);
  });

  it("shrinks extracted frames so a tall phone recording is at most 512px wide", async () => {
    const dir = await makeTempDir();
    const videoPath = path.join(dir, "phone.mp4");
    await run("ffmpeg", [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=white:s=1080x1920:d=1",
      "-c:v",
      "libx264",
      videoPath,
    ]);
    const frames = await extractFrames(videoPath, path.join(dir, "frames"));
    expect(frames.length).toBeGreaterThanOrEqual(1);
    const size = await probeImageSize(frames[0]);
    expect(size.width).toBe(OCR_FRAME_MAX_WIDTH);
    expect(size.height).toBeGreaterThan(size.width);
    expect(ocrFrameScaleFilter()).toBe(`scale='min(${OCR_FRAME_MAX_WIDTH},iw)':-2`);
  });

  it("resizes a wide frame before vision upload and leaves a smaller frame alone", async () => {
    const dir = await makeTempDir();
    const largePath = path.join(dir, "large.jpg");
    const smallPath = path.join(dir, "small.jpg");
    await run("ffmpeg", ["-y", "-f", "lavfi", "-i", "color=c=black:s=1080x1920:d=1", "-frames:v", "1", largePath]);
    await run("ffmpeg", ["-y", "-f", "lavfi", "-i", "color=c=black:s=320x240:d=1", "-frames:v", "1", smallPath]);

    await resizeFrameForVision(largePath);
    const resized = await probeImageSize(largePath);
    expect(resized.width).toBe(OCR_FRAME_MAX_WIDTH);
    expect(resized.height).toBeGreaterThan(resized.width);

    await resizeFrameForVision(smallPath);
    expect(await probeImageSize(smallPath)).toEqual({ width: 320, height: 240 });
  });
});

describe("prepareAudioForTranscription", () => {
  it("compresses extracted speech and keeps a short clip under the API size cap", async () => {
    const dir = await makeTempDir();
    const videoPath = path.join(dir, "clip.mp4");
    await run("ffmpeg", [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=2",
      "-f",
      "lavfi",
      "-i",
      "color=c=black:s=320x240:d=2",
      "-shortest",
      "-c:v",
      "libx264",
      "-c:a",
      "aac",
      videoPath,
    ]);

    const prepared = await prepareAudioForTranscription(videoPath, dir);
    expect(prepared.hasAudio).toBe(true);
    expect(prepared.split).toBe(false);
    expect(prepared.chunks).toHaveLength(1);
    expect(prepared.compressedBytes).toBeGreaterThan(256);
    expect(prepared.compressedBytes).toBeLessThan(TRANSCRIBE_MAX_BYTES);
    expect(await fileSizeBytes(prepared.chunks[0])).toBe(prepared.compressedBytes);
    expect(prepared.chunks[0].endsWith(".mp3") || prepared.chunks[0].endsWith(".m4a") || prepared.chunks[0].endsWith(".wav")).toBe(
      true,
    );
  });
});
