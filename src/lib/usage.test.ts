import { describe, expect, it, vi } from "vitest";
import { countOpenAI, countTavily, getApiUsage, logApiUsage, resetApiUsage } from "./usage";

describe("per-job API usage", () => {
  it("counts OpenAI and Tavily calls separately and logs the totals", () => {
    const jobId = `usage-${Date.now()}`;
    resetApiUsage(jobId);
    countOpenAI(jobId);
    countOpenAI(jobId);
    countTavily(jobId);
    expect(getApiUsage(jobId)).toEqual({ openai: 2, tavily: 1 });

    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    expect(logApiUsage(jobId)).toEqual({ openai: 2, tavily: 1 });
    expect(info.mock.calls.flat().join("\n")).toContain("api usage openai=2 tavily=1");
    info.mockRestore();
  });
});
