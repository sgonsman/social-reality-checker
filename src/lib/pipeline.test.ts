import { beforeEach, describe, expect, it, vi } from "vitest";
import { createJob, getJob } from "./jobs";
import { initialSteps } from "./steps";
import type { JobRecord } from "./types";

const fetchPost = vi.fn();
const completeJson = vi.fn();
const searchClaim = vi.fn();
const missingKeyNames = vi.fn(() => [] as string[]);
const transcribeAudio = vi.fn();
const transcribeAudioFiles = vi.fn();
const readFrameText = vi.fn();
const readFramesText = vi.fn();

vi.mock("./fetch-post", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./fetch-post")>();
  return {
    ...actual,
    fetchPost: (...args: unknown[]) => fetchPost(...args),
  };
});

vi.mock("./openai", () => ({
  completeJson: (...args: unknown[]) => completeJson(...args),
  transcribeAudio: (...args: unknown[]) => transcribeAudio(...args),
  transcribeAudioFiles: (...args: unknown[]) => transcribeAudioFiles(...args),
  readFrameText: (...args: unknown[]) => readFrameText(...args),
  readFramesText: (...args: unknown[]) => readFramesText(...args),
}));

vi.mock("./search", () => ({
  searchClaim: (...args: unknown[]) => searchClaim(...args),
}));

vi.mock("./env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./env")>();
  return {
    ...actual,
    missingKeyNames: () => missingKeyNames(),
  };
});

const PAGE_TEXT =
  "Officials issued a boil notice after a pipe failure at the city reservoir last night.";

function makeJob(id: string): JobRecord {
  return createJob({
    id,
    createdAt: new Date().toISOString(),
    status: "queued",
    inputKind: "url",
    sourceLabel: "https://social.example/post/1",
    steps: initialSteps("url"),
    message: "Starting the fact-check.",
  });
}

describe("pipeline transcript confirmation", () => {
  beforeEach(() => {
    fetchPost.mockReset();
    completeJson.mockReset();
    searchClaim.mockReset();
    missingKeyNames.mockReset();
    transcribeAudio.mockReset();
    transcribeAudioFiles.mockReset();
    readFrameText.mockReset();
    readFramesText.mockReset();
    missingKeyNames.mockReturnValue([]);
    completeJson.mockImplementation(async (_system: string, user: string) => {
      if (user.includes("intent-review")) {
        return {
          inferredImpression: "The post asks the reader to treat the boil notice as the main event.",
          howClaimsCreateImpression: "The wording presents the boil notice as the takeaway.",
          contextChangesImpression: "no",
          fullerContext: "The city notice matches the acquired transcript.",
          evidenceSupportsImpression: "yes",
          carefulReaderChecks: ["Read the city notice in full."],
          sources: [
            {
              title: "City boil notice",
              url: "https://example.com/boil-notice",
              snippet: "Officials issued a boil notice.",
            },
          ],
        };
      }
      if (user.includes('"intent"') && !user.includes("intent-review")) {
        return {
          summary: "The boil-notice claim is supported by the city notice.",
          overall: "supported",
          limitations: [],
        };
      }
      if (user.includes('"claims"') && user.includes("sources")) {
        return {
          findings: [
            {
              id: "claim-1",
              claim: "Officials issued a boil notice after a pipe failure at the city reservoir last night.",
              isThreatClaim: false,
              verdict: "supported",
              explanation: "The city notice matches the claim.",
              sources: [
                {
                  title: "City boil notice",
                  url: "https://example.com/boil-notice",
                  snippet: "Officials issued a boil notice.",
                },
              ],
              sourceStance: "mainstream",
              contradictions: [],
              persuasionTactics: [],
            },
          ],
        };
      }
      if (user.includes("Officials issued a boil notice")) {
        return {
          claims: [
            {
              text: "Officials issued a boil notice after a pipe failure at the city reservoir last night.",
              isThreatClaim: false,
            },
          ],
        };
      }
      return {
        summary: "The boil-notice claim is supported by the city notice.",
        overall: "supported",
        limitations: [],
      };
    });
    searchClaim.mockResolvedValue([
      {
        title: "City boil notice",
        url: "https://example.com/boil-notice",
        snippet: "Officials issued a boil notice.",
      },
    ]);
  });

  it("pauses before claim splitting when a URL yields page text but no video", async () => {
    const { runPipeline } = await import("./pipeline");
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    fetchPost.mockResolvedValue({
      kind: "page",
      sourceUrl: "https://social.example/post/1",
      finalUrl: "https://social.example/post/1",
      contentType: "text/html",
      pageText: PAGE_TEXT,
      videoUnavailableReason: "No video file was found on the public page.",
    });

    makeJob("pause-page-text");
    await runPipeline("pause-page-text", { url: "https://social.example/post/1" });

    const job = getJob("pause-page-text");
    expect(job?.status).toBe("needs_confirmation");
    expect(job?.transcript?.text).toContain(PAGE_TEXT);
    expect(job?.claims).toBeUndefined();
    expect(job?.report).toBeUndefined();
    expect(completeJson).not.toHaveBeenCalled();
    expect(searchClaim).not.toHaveBeenCalled();
    expect(info.mock.calls.flat().join("\n")).not.toContain(PAGE_TEXT);
    info.mockRestore();
  });

  it("continues the fact-check only after the acquired transcript is confirmed", async () => {
    const { continueConfirmedTranscript, runPipeline } = await import("./pipeline");
    fetchPost.mockResolvedValue({
      kind: "page",
      sourceUrl: "https://social.example/post/1",
      finalUrl: "https://social.example/post/1",
      contentType: "text/html",
      pageText: PAGE_TEXT,
      videoUnavailableReason: "The advertised video could not be fetched. Some page text was still acquired.",
    });

    makeJob("confirm-page-text");
    await runPipeline("confirm-page-text", { url: "https://social.example/post/1" });
    expect(getJob("confirm-page-text")?.status).toBe("needs_confirmation");

    await continueConfirmedTranscript("confirm-page-text");
    const job = getJob("confirm-page-text");
    expect(job?.status).toBe("done");
    expect(job?.claims?.length).toBeGreaterThan(0);
    expect(job?.report).toBeTruthy();
    expect(job?.report?.intentReview.inferredImpression).toMatch(/boil notice/i);
    expect(job?.report?.overall).toBe("supported");
    expect(job?.steps.some((step) => step.id === "review_intent" && step.state === "done")).toBe(true);
    expect(completeJson).toHaveBeenCalled();
    expect(searchClaim).toHaveBeenCalledTimes(1);
    expect(searchClaim.mock.calls[0]?.[1]).toMatchObject({ claimId: "claim-1" });
  });

  it("asks for a screen recording when the fetch fails and no text was acquired", async () => {
    const { NeedsUploadError } = await import("./fetch-post");
    const { runPipeline } = await import("./pipeline");
    fetchPost.mockRejectedValue(
      new NeedsUploadError("The page could not be fetched. Upload a screen recording of the post instead."),
    );

    makeJob("needs-upload");
    await runPipeline("needs-upload", { url: "https://social.example/post/1" });

    const job = getJob("needs-upload");
    expect(job?.status).toBe("needs_upload");
    expect(job?.transcript).toBeUndefined();
    expect(completeJson).not.toHaveBeenCalled();
  });
});
