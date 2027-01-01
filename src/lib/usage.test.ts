import { describe, expect, it, vi } from "vitest";
import {
  countOpenAI,
  countTavily,
  getApiUsage,
  logApiUsage,
  readOpenAIUsage,
  recordOpenAITokens,
  resetApiUsage,
  stepForOpenAIPurpose,
} from "./usage";

describe("per-job API usage", () => {
  it("counts OpenAI and Tavily calls separately and logs the totals", () => {
    const jobId = `usage-${Date.now()}`;
    resetApiUsage(jobId);
    countOpenAI(jobId);
    countOpenAI(jobId);
    countTavily(jobId);
    expect(getApiUsage(jobId)).toMatchObject({ openai: 2, tavily: 1 });

    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    expect(logApiUsage(jobId)).toMatchObject({ openai: 2, tavily: 1 });
    expect(info.mock.calls.flat().join("\n")).toContain("api usage openai=2 tavily=1");
    info.mockRestore();
  });

  it("reads chat and transcription usage objects and ignores missing usage", () => {
    expect(
      readOpenAIUsage({
        usage: { prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1280 },
        choices: [{ message: { content: "SECRET PROMPT SHOULD NOT BE LOGGED" } }],
      }),
    ).toEqual({ prompt: 1200, completion: 80, total: 1280, calls: 1, missingUsage: 0 });
    expect(
      readOpenAIUsage({
        text: "full transcript must stay out of logs",
        usage: { type: "tokens", input_tokens: 400, output_tokens: 50, total_tokens: 450 },
      }),
    ).toEqual({ prompt: 400, completion: 50, total: 450, calls: 1, missingUsage: 0 });
    expect(readOpenAIUsage({ text: "whisper reply" })).toBeNull();
    expect(readOpenAIUsage({ usage: { type: "duration", seconds: 12 } })).toBeNull();
  });

  it("maps each OpenAI purpose to a pipeline step", () => {
    expect(stepForOpenAIPurpose("transcribe")).toBe("transcription");
    expect(stepForOpenAIPurpose("read frame")).toBe("frame OCR");
    expect(stepForOpenAIPurpose("split claims")).toBe("claim split");
    expect(stepForOpenAIPurpose("research claim")).toBe("research");
    expect(stepForOpenAIPurpose("review intent")).toBe("intent");
    expect(stepForOpenAIPurpose("review advice")).toBe("advice");
    expect(stepForOpenAIPurpose("review terms")).toBe("terms");
    expect(stepForOpenAIPurpose("write report")).toBe("report");
    expect(stepForOpenAIPurpose("unknown call")).toBe("other");
  });

  it("keeps per-step and per-job token totals and logs missing usage", () => {
    const jobId = `tokens-${Date.now()}`;
    resetApiUsage(jobId);
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);

    recordOpenAITokens(jobId, "transcribe", { text: "do not log this transcript" });
    recordOpenAITokens(jobId, "read frame", {
      usage: { prompt_tokens: 9000, completion_tokens: 200, total_tokens: 9200 },
      choices: [{ message: { content: "do not log this ocr prompt" } }],
    });
    recordOpenAITokens(jobId, "split claims", {
      usage: { prompt_tokens: 800, completion_tokens: 40, total_tokens: 840 },
    });
    recordOpenAITokens(jobId, "research claim", {
      usage: { prompt_tokens: 1500, completion_tokens: 300, total_tokens: 1800 },
    });
    recordOpenAITokens(jobId, "review intent", {
      usage: { prompt_tokens: 700, completion_tokens: 120, total_tokens: 820 },
    });
    recordOpenAITokens(jobId, "review advice", {
      usage: { prompt_tokens: 500, completion_tokens: 90, total_tokens: 590 },
    });
    recordOpenAITokens(jobId, "review terms", {
      usage: { prompt_tokens: 400, completion_tokens: 70, total_tokens: 470 },
    });
    recordOpenAITokens(jobId, "write report", {
      usage: { prompt_tokens: 600, completion_tokens: 110, total_tokens: 710 },
    });

    const totals = getApiUsage(jobId);
    expect(totals.tokens).toMatchObject({
      prompt: 13500,
      completion: 930,
      total: 14430,
      calls: 8,
      missingUsage: 1,
    });
    expect(totals.tokens?.steps.transcription).toMatchObject({
      prompt: 0,
      completion: 0,
      total: 0,
      calls: 1,
      missingUsage: 1,
    });
    expect(totals.tokens?.steps["frame OCR"]).toMatchObject({ total: 9200, calls: 1 });
    expect(totals.tokens?.steps.report).toMatchObject({ total: 710, calls: 1 });

    logApiUsage(jobId);
    const logged = info.mock.calls.flat().join("\n");
    expect(logged).toContain("openai tokens purpose=transcribe step=transcription usage=none");
    expect(logged).toContain("openai tokens purpose=read frame step=frame OCR prompt=9000 completion=200 total=9200");
    expect(logged).toContain("openai tokens job prompt=13500 completion=930 total=14430 calls=8 missing_usage=1");
    expect(logged).toContain("openai tokens step=transcription prompt=0 completion=0 total=0 calls=1 missing_usage=1");
    expect(logged).toContain("openai tokens step=frame OCR prompt=9000 completion=200 total=9200 calls=1");
    expect(logged).toContain("openai tokens step=claim split prompt=800 completion=40 total=840 calls=1");
    expect(logged).toContain("openai tokens step=research prompt=1500 completion=300 total=1800 calls=1");
    expect(logged).toContain("openai tokens step=intent prompt=700 completion=120 total=820 calls=1");
    expect(logged).toContain("openai tokens step=advice prompt=500 completion=90 total=590 calls=1");
    expect(logged).toContain("openai tokens step=terms prompt=400 completion=70 total=470 calls=1");
    expect(logged).toContain("openai tokens step=report prompt=600 completion=110 total=710 calls=1");
    expect(logged).not.toContain("do not log this transcript");
    expect(logged).not.toContain("do not log this ocr prompt");
    info.mockRestore();
  });
});
