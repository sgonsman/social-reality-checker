import fs from "node:fs/promises";
import path from "node:path";
import { openaiConfig } from "./env";

async function openaiError(response: Response, action: string): Promise<Error> {
  const body = await response.text();
  return new Error(`${action} failed (${response.status}): ${body.slice(0, 300)}`);
}

export async function transcribeAudio(audioPath: string): Promise<string> {
  const config = openaiConfig();
  const bytes = await fs.readFile(audioPath);
  const form = new FormData();
  form.set("model", config.transcribeModel);
  form.set("file", new Blob([new Uint8Array(bytes)], { type: "audio/wav" }), path.basename(audioPath));
  const response = await fetch(`${config.baseUrl}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.apiKey}` },
    body: form,
    signal: AbortSignal.timeout(120000),
  });
  if (!response.ok) throw await openaiError(response, "Transcription");
  const json = (await response.json()) as { text?: string };
  return (json.text ?? "").trim();
}

export async function readFrameText(imagePath: string): Promise<string> {
  const config = openaiConfig();
  const bytes = await fs.readFile(imagePath);
  const dataUrl = `data:image/jpeg;base64,${bytes.toString("base64")}`;
  const response = await fetch(`${config.baseUrl}/chat/completions`, {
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
  });
  if (!response.ok) throw await openaiError(response, "On-screen text reading");
  const json = (await response.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  return (json.choices?.[0]?.message?.content ?? "").trim();
}

export async function completeJson(system: string, user: string): Promise<unknown> {
  const config = openaiConfig();
  const response = await fetch(`${config.baseUrl}/chat/completions`, {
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
  });
  if (!response.ok) throw await openaiError(response, "Model request");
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
