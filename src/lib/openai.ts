import fs from "node:fs/promises";
import path from "node:path";
import { FRAME_VISION_DETAIL, OCR_BATCH_SIZE } from "./limits";
import { openaiConfig } from "./env";
import { logJob, logJobError, shortErrorBody } from "./log";
import { resizeFrameForVision } from "./media";
import { countOpenAI, recordOpenAITokens } from "./usage";

export type OpenAIPurpose =
  | "transcribe"
  | "read frame"
  | "split claims"
  | "research claim"
  | "review intent"
  | "review advice"
  | "review terms"
  | "write report";

interface CallMeta {
  jobId: string;
  purpose: OpenAIPurpose;
  detail?: string;
}

async function readErrorBody(response: Response): Promise<string> {
  try {
    return shortErrorBody(await response.text());
  } catch {
    return "";
  }
}

async function recordUsageFromResponse(meta: CallMeta, response: Response): Promise<void> {
  try {
    const payload = await response.clone().json();
    recordOpenAITokens(meta.jobId, meta.purpose, payload);
  } catch {
    recordOpenAITokens(meta.jobId, meta.purpose, null);
  }
}

async function loggedFetch(
  meta: CallMeta,
  model: string,
  url: string,
  init: RequestInit,
): Promise<Response> {
  const started = Date.now();
  const detail = meta.detail ? ` ${meta.detail}` : "";
  countOpenAI(meta.jobId);
  logJob(meta.jobId, `openai start purpose=${meta.purpose} model=${model}${detail}`);
  try {
    const response = await fetch(url, init);
    const duration = Date.now() - started;
    if (!response.ok) {
      const body = await readErrorBody(response);
      logJobError(
        meta.jobId,
        `openai finish purpose=${meta.purpose} model=${model} status=${response.status} duration_ms=${duration} error=${body || "request failed"}`,
      );
    } else {
      logJob(
        meta.jobId,
        `openai finish purpose=${meta.purpose} model=${model} status=${response.status} duration_ms=${duration}`,
      );
      await recordUsageFromResponse(meta, response);
    }
    return response;
  } catch (error) {
    const duration = Date.now() - started;
    const message = error instanceof Error ? error.message : "network error";
    logJobError(
      meta.jobId,
      `openai finish purpose=${meta.purpose} model=${model} status=none duration_ms=${duration} error=${shortErrorBody(message)}`,
    );
    throw error;
  }
}

function audioMimeType(audioPath: string): string {
  const ext = path.extname(audioPath).toLowerCase();
  if (ext === ".mp3") return "audio/mpeg";
  if (ext === ".m4a") return "audio/mp4";
  if (ext === ".webm") return "audio/webm";
  if (ext === ".ogg") return "audio/ogg";
  return "audio/wav";
}

export async function transcribeAudio(
  audioPath: string,
  jobId: string,
  detail?: string,
): Promise<string> {
  const config = openaiConfig();
  const bytes = await fs.readFile(audioPath);
  const form = new FormData();
  form.set("model", config.transcribeModel);
  form.set(
    "file",
    new Blob([new Uint8Array(bytes)], { type: audioMimeType(audioPath) }),
    path.basename(audioPath),
  );
  const response = await loggedFetch(
    { jobId, purpose: "transcribe", detail },
    config.transcribeModel,
    `${config.baseUrl}/audio/transcriptions`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${config.apiKey}` },
      body: form,
      signal: AbortSignal.timeout(300000),
    },
  );
  if (!response.ok) {
    throw new Error(`Transcription failed (${response.status}).`);
  }
  const json = (await response.json()) as { text?: string };
  return (json.text ?? "").trim();
}

export async function transcribeAudioFiles(audioPaths: string[], jobId: string): Promise<string> {
  const parts: string[] = [];
  for (const [index, audioPath] of audioPaths.entries()) {
    const detail =
      audioPaths.length > 1 ? `chunk=${index + 1}/${audioPaths.length}` : undefined;
    const text = await transcribeAudio(audioPath, jobId, detail);
    if (text) parts.push(text);
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

const FRAME_OCR_PROMPT =
  "Read every piece of visible text that belongs to the post in these frames: captions, headlines, title cards, overlays, stickers, and labels. Keep the line breaks that appear on screen. Return JSON only: {\"frames\":[{\"index\":1,\"text\":\"...\"}]}. Use the 1-based frame index from this request, not the filename number. Copy the readable text as it appears. If a frame has no readable post text, use an empty string. Do not invent words that are not visible. Ignore phone status bars and browser chrome.";

export function chunkFrames<T>(items: T[], size = OCR_BATCH_SIZE): T[][] {
  const batches: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    batches.push(items.slice(index, index + size));
  }
  return batches;
}

async function imageDataUrl(imagePath: string): Promise<string> {
  await resizeFrameForVision(imagePath);
  const bytes = await fs.readFile(imagePath);
  return `data:image/jpeg;base64,${bytes.toString("base64")}`;
}

function stripJsonFence(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function ocrIndex(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const match = value.match(/(\d+)/);
    if (match) return Number(match[1]);
  }
  return null;
}

function mapOcrFrames(
  frames: Array<{ index?: unknown; text?: unknown }>,
  expected: number,
): string[] {
  const texts = Array.from({ length: expected }, () => "");
  const indexed = frames.map((frame, offset) => ({
    index: ocrIndex(frame.index),
    text: typeof frame.text === "string" ? frame.text.trim() : "",
    offset,
  }));
  const numeric = indexed.map((frame) => frame.index).filter((index): index is number => index !== null);
  const usesZeroBased =
    numeric.length > 0 && numeric.every((index) => index >= 0 && index < expected) && numeric.includes(0);
  const usesRequestIndexes =
    numeric.length > 0 && numeric.every((index) => index >= 1 && index <= expected);

  if (usesRequestIndexes || usesZeroBased) {
    for (const frame of indexed) {
      const slot = frame.index === null ? frame.offset : usesZeroBased ? frame.index : frame.index - 1;
      if (slot >= 0 && slot < expected && !texts[slot]) texts[slot] = frame.text;
    }
    return texts;
  }

  if (indexed.length === expected) {
    return indexed.map((frame) => frame.text);
  }

  const sorted = [...indexed].sort((left, right) => (left.index ?? left.offset) - (right.index ?? right.offset));
  sorted.forEach((frame, offset) => {
    if (offset < expected) texts[offset] = frame.text;
  });
  return texts;
}

export function textFromOcrJson(raw: string, expected: number): string[] {
  const trimmed = stripJsonFence(raw);
  if (!trimmed) return Array.from({ length: expected }, () => "");
  try {
    const parsed = JSON.parse(trimmed) as {
      frames?: Array<{ index?: unknown; text?: unknown }>;
      text?: string;
    };
    if (Array.isArray(parsed.frames)) {
      return mapOcrFrames(parsed.frames, expected);
    }
    if (typeof parsed.text === "string") {
      return [parsed.text.trim(), ...Array.from({ length: Math.max(0, expected - 1) }, () => "")];
    }
  } catch {
    // Fall through to plain text from a single-frame or unstructured reply.
  }
  if (expected === 1) return [trimmed];
  return [trimmed, ...Array.from({ length: expected - 1 }, () => "")];
}

export async function readFrameText(imagePath: string, jobId: string): Promise<string> {
  const [text] = await readFramesText([imagePath], jobId);
  return text ?? "";
}

export async function readFramesText(imagePaths: string[], jobId: string): Promise<string[]> {
  if (imagePaths.length === 0) return [];
  const texts: string[] = [];
  for (const batch of chunkFrames(imagePaths)) {
    texts.push(...(await readFrameBatch(batch, jobId)));
  }
  return texts;
}

async function readFrameBatch(imagePaths: string[], jobId: string): Promise<string[]> {
  const config = openaiConfig();
  const content: Array<
    | { type: "text"; text: string }
    | { type: "image_url"; image_url: { url: string; detail: typeof FRAME_VISION_DETAIL } }
  > = [
    {
      type: "text",
      text: `${FRAME_OCR_PROMPT} Frames in this request: ${imagePaths
        .map((imagePath, index) => `${index + 1}=${path.basename(imagePath)}`)
        .join(", ")}.`,
    },
  ];
  for (const imagePath of imagePaths) {
    content.push({
      type: "image_url",
      image_url: { url: await imageDataUrl(imagePath), detail: FRAME_VISION_DETAIL },
    });
  }

  const response = await loggedFetch(
    {
      jobId,
      purpose: "read frame",
      detail: `files=${imagePaths.map((imagePath) => path.basename(imagePath)).join(",")}`,
    },
    config.visionModel,
    `${config.baseUrl}/chat/completions`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.visionModel,
        temperature: 0,
        max_tokens: 2400,
        response_format: { type: "json_object" },
        messages: [{ role: "user", content }],
      }),
      signal: AbortSignal.timeout(90000),
    },
  );
  if (!response.ok) {
    throw new Error(`On-screen text reading failed (${response.status}).`);
  }
  const json = (await response.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  return textFromOcrJson(json.choices?.[0]?.message?.content ?? "", imagePaths.length);
}

export async function completeJson(
  system: string,
  user: string,
  meta: {
    jobId: string;
    purpose: Exclude<OpenAIPurpose, "transcribe" | "read frame">;
    detail?: string;
  },
): Promise<unknown> {
  const config = openaiConfig();
  const response = await loggedFetch(
    meta,
    config.model,
    `${config.baseUrl}/chat/completions`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
      signal: AbortSignal.timeout(90000),
    },
  );
  if (!response.ok) {
    throw new Error(`Model request failed (${response.status}).`);
  }
  const json = (await response.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const content = json.choices?.[0]?.message?.content ?? "{}";
  try {
    return JSON.parse(content);
  } catch {
    throw new Error("The model returned text that was not valid JSON.");
  }
}
