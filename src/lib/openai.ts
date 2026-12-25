import fs from "node:fs/promises";
import path from "node:path";
import { openaiConfig } from "./env";
import { logJob, logJobError, shortErrorBody } from "./log";

export type OpenAIPurpose =
  | "transcribe"
  | "read frame"
  | "split claims"
  | "research claim"
  | "review intent"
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

async function loggedFetch(
  meta: CallMeta,
  model: string,
  url: string,
  init: RequestInit,
): Promise<Response> {
  const started = Date.now();
  const detail = meta.detail ? ` ${meta.detail}` : "";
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

export async function readFrameText(imagePath: string, jobId: string): Promise<string> {
  const config = openaiConfig();
  const bytes = await fs.readFile(imagePath);
  const dataUrl = `data:image/jpeg;base64,${bytes.toString("base64")}`;
  const response = await loggedFetch(
    { jobId, purpose: "read frame", detail: `file=${path.basename(imagePath)}` },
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
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: "Read every piece of visible text in this frame: captions, headlines, overlays, stickers, and UI labels that belong to the post. Return plain text only. If nothing is readable, return an empty string.",
              },
              { type: "image_url", image_url: { url: dataUrl } },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(60000),
    },
  );
  if (!response.ok) {
    throw new Error(`On-screen text reading failed (${response.status}).`);
  }
  const json = (await response.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  return (json.choices?.[0]?.message?.content ?? "").trim();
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
