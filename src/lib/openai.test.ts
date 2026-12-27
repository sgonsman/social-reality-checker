import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { chunkFrames, completeJson, readFramesText, textFromOcrJson, transcribeAudio } from "./openai";
import { getApiUsage, resetApiUsage } from "./usage";

describe("batched on-screen text reading", () => {
  it("groups frames so one vision request can read several images", () => {
    expect(chunkFrames(["a", "b", "c", "d", "e"], 4)).toEqual([["a", "b", "c", "d"], ["e"]]);
  });

  it("keeps the OCR text returned for each frame and does not invent missing lines", () => {
    expect(
      textFromOcrJson(
        JSON.stringify({
          frames: [
            { index: 1, text: "SENT TO A THIRD PARTY." },
            { index: 2, text: "" },
            { index: 3, text: "YOUR ENEMY THE DEVIL" },
          ],
        }),
        3,
      ),
    ).toEqual(["SENT TO A THIRD PARTY.", "", "YOUR ENEMY THE DEVIL"]);
  });

  it("keeps later-batch OCR when the model uses filename numbers or zero-based indexes", () => {
    expect(
      textFromOcrJson(
        JSON.stringify({
          frames: [
            { index: 5, text: "NUMBER 4" },
            { index: 6, text: "VIZIO" },
            { index: 7, text: "11 MILLION TVS TRACKED." },
            { index: 8, text: "HE SWITCHED IT OFF." },
          ],
        }),
        4,
      ),
    ).toEqual(["NUMBER 4", "VIZIO", "11 MILLION TVS TRACKED.", "HE SWITCHED IT OFF."]);
    expect(
      textFromOcrJson(
        "```json\n" +
          JSON.stringify({
            frames: [
              { index: 0, text: "5 SATANIC TECH BRANDS" },
              { index: 1, text: "IN YOUR HOME" },
            ],
          }) +
          "\n```",
        2,
      ),
    ).toEqual(["5 SATANIC TECH BRANDS", "IN YOUR HOME"]);
  });
});

describe("OpenAI token usage logging", () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.OPENAI_API_KEY;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalKey;
    vi.restoreAllMocks();
  });

  it("records chat usage from the API response and still parses the model JSON", async () => {
    process.env.OPENAI_API_KEY = "sk-test-key";
    const jobId = `openai-tokens-${Date.now()}`;
    resetApiUsage(jobId);
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"claims":[{"text":"A claim"}]}' } }],
          usage: { prompt_tokens: 321, completion_tokens: 45, total_tokens: 366 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    ) as typeof fetch;

    const result = await completeJson("system prompt must stay private", "user prompt must stay private", {
      jobId,
      purpose: "split claims",
    });

    expect(result).toEqual({ claims: [{ text: "A claim" }] });
    expect(getApiUsage(jobId)).toMatchObject({ openai: 1 });
    expect(getApiUsage(jobId).tokens).toMatchObject({
      prompt: 321,
      completion: 45,
      total: 366,
      calls: 1,
      missingUsage: 0,
    });
    const logged = info.mock.calls.flat().join("\n");
    expect(logged).toContain("openai tokens purpose=split claims step=claim split prompt=321 completion=45 total=366");
    expect(logged).not.toContain("system prompt must stay private");
    expect(logged).not.toContain("user prompt must stay private");
    expect(logged).not.toContain("sk-test-key");
  });

  it("logs that transcription usage is missing when the API omits it", async () => {
    process.env.OPENAI_API_KEY = "sk-test-key";
    const jobId = `openai-transcribe-${Date.now()}`;
    resetApiUsage(jobId);
    const audioPath = path.join(os.tmpdir(), `src-usage-${Date.now()}.wav`);
    await fs.writeFile(audioPath, Buffer.from("RIFF"));
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ text: "full transcript must stay out of the log" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ) as typeof fetch;

    await expect(transcribeAudio(audioPath, jobId)).resolves.toBe("full transcript must stay out of the log");
    expect(getApiUsage(jobId).tokens).toMatchObject({ calls: 1, missingUsage: 1, total: 0 });
    const logged = info.mock.calls.flat().join("\n");
    expect(logged).toContain("openai tokens purpose=transcribe step=transcription usage=none");
    expect(logged).not.toContain("full transcript must stay out of the log");
    await fs.unlink(audioPath);
  });

  it("records frame OCR usage from a vision chat response", async () => {
    process.env.OPENAI_API_KEY = "sk-test-key";
    const jobId = `openai-ocr-${Date.now()}`;
    resetApiUsage(jobId);
    const framePath = path.join(os.tmpdir(), `src-frame-${Date.now()}.jpg`);
    await fs.writeFile(framePath, Buffer.from("jpeg"));
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"frames":[{"index":1,"text":"ON SCREEN"}]}' } }],
          usage: { prompt_tokens: 1800, completion_tokens: 20, total_tokens: 1820 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    ) as typeof fetch;

    await expect(readFramesText([framePath], jobId)).resolves.toEqual(["ON SCREEN"]);
    expect(getApiUsage(jobId).tokens?.steps["frame OCR"]).toMatchObject({
      prompt: 1800,
      completion: 20,
      total: 1820,
      calls: 1,
    });
    await fs.unlink(framePath);
  });
});

