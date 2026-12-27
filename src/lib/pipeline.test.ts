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
      if (user.includes("advice-review")) {
        return {
          recommendsActionOrBelief: true,
          kind: "action",
          requestedAction: "Change these iPhone settings right away.",
          whatItDoes: "The named settings control location history and lock-screen access.",
          reasonAndUrgency: "unclear",
          reasonAndUrgencyExplanation:
            "The sources found in this check do not show that the cited warning matches this list.",
          consequences: "Changing the settings can limit some convenience features.",
          sources: [
            {
              title: "Apple settings documentation",
              url: "https://example.com/apple-settings",
              snippet: "Significant Locations stores places you visit.",
            },
          ],
        };
      }
      if (user.includes("term-review")) {
        return {
          terms: [
            {
              term: "FBI",
              whatItIs: "It is unclear from the sources found in this check.",
              whyItMatters: "The post cites a warning.",
              currency: "unclear",
              currencyExplanation: "It is unclear whether this is still current.",
              sources: [],
            },
          ],
          shortSummary: "The cited warning remains unclear.",
          sources: [],
        };
      }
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
    expect(job?.report?.adviceReview.recommendsActionOrBelief).toBe(false);
  });

  it("adds bounded advice searches when a post recommends an action the claim sources do not explain", async () => {
    const { continueConfirmedTranscript, runPipeline } = await import("./pipeline");
    const adviceText =
      "FBI WARNING. People need to change these iPhone settings right away. Turn off Significant Locations.";
    fetchPost.mockResolvedValue({
      kind: "page",
      sourceUrl: "https://social.example/post/iphone",
      finalUrl: "https://social.example/post/iphone",
      contentType: "text/html",
      pageText: adviceText,
      videoUnavailableReason: "No video file was found on the public page.",
    });
    completeJson.mockImplementation(async (_system: string, user: string) => {
      if (user.includes("advice-review")) {
        return {
          recommendsActionOrBelief: true,
          kind: "action",
          requestedAction: "Change these iPhone settings right away.",
          whatItDoes: "Significant Locations stores places you visit.",
          reasonAndUrgency: "unclear",
          reasonAndUrgencyExplanation: "The cited warning is not settled by the sources found here.",
          consequences: "Turning the setting off can reduce convenience features that use location history.",
          sources: [
            {
              title: "Apple Significant Locations",
              url: "https://example.com/apple-significant-locations",
              snippet: "Significant Locations stores places you visit.",
            },
          ],
        };
      }
      if (user.includes("term-review")) {
        return {
          terms: [
            {
              term: "FBI",
              whatItIs: "It is unclear from the sources found in this check.",
              whyItMatters: "The post cites a warning.",
              currency: "unclear",
              currencyExplanation:
                "The best dated source found in this check is from 2024-12-18. No newer evidence was found, so it is unclear whether this is still current.",
              sources: [
                {
                  title: "Warning recap",
                  url: "https://example.com/warning-2024",
                  snippet: "A 2024 article described the warning.",
                  publishedDate: "2024-12-18",
                },
              ],
            },
          ],
          shortSummary: "The cited warning is dated.",
          sources: [],
        };
      }
      if (user.includes("intent-review")) {
        return {
          inferredImpression: "The post asks the reader to change iPhone settings immediately.",
          howClaimsCreateImpression: "Urgency and a cited warning push a settings change.",
          contextChangesImpression: "unclear",
          fullerContext: "The sources do not settle the cited warning.",
          evidenceSupportsImpression: "unclear",
          carefulReaderChecks: ["Read the official setting documentation."],
          sources: [],
        };
      }
      if (user.includes('"intent"') && !user.includes("intent-review")) {
        return {
          summary: "The settings recommendation remains unclear.",
          overall: "unclear",
          limitations: [],
        };
      }
      if (user.includes('"claims"') && user.includes("sources")) {
        return {
          findings: [
            {
              id: "claim-1",
              claim: "People need to change these iPhone settings right away.",
              isThreatClaim: false,
              verdict: "unclear",
              explanation: "The clip recommends a settings change.",
              sources: [
                {
                  title: "Clip recap",
                  url: "https://example.com/clip",
                  snippet: "The speaker says to change the settings immediately.",
                },
              ],
              sourceStance: "unknown",
              contradictions: [],
              persuasionTactics: ["false urgency"],
            },
          ],
        };
      }
      if (user.includes("iPhone settings")) {
        return {
          claims: [
            {
              text: "People need to change these iPhone settings right away.",
              isThreatClaim: false,
            },
          ],
        };
      }
      return { summary: "The settings recommendation remains unclear.", overall: "unclear", limitations: [] };
    });
    searchClaim.mockImplementation(async (_query: string, meta: { claimId: string }) => {
      if (meta.claimId.startsWith("advice-") || meta.claimId.startsWith("term-")) {
        return [
          {
            title: "Apple Significant Locations",
            url: "https://example.com/apple-significant-locations",
            snippet: "Significant Locations stores places you visit.",
            publishedDate: "2026-03-01",
          },
        ];
      }
      return [
        {
          title: "Clip recap",
          url: "https://example.com/clip",
          snippet: "The speaker says to change the settings immediately.",
        },
      ];
    });

    makeJob("advice-settings");
    await runPipeline("advice-settings", { url: "https://social.example/post/iphone" });
    await continueConfirmedTranscript("advice-settings");
    const job = getJob("advice-settings");
    expect(job?.status).toBe("done");
    expect(job?.report?.adviceReview.recommendsActionOrBelief).toBe(true);
    expect(job?.report?.adviceReview.whatItDoes).toMatch(/Significant Locations/i);
    expect(job?.report?.adviceReview.reasonAndUrgency).toBe("unclear");
    const adviceSearches = searchClaim.mock.calls.filter((call) =>
      String(call[1]?.claimId ?? "").startsWith("advice-"),
    );
    expect(adviceSearches.length).toBeGreaterThan(0);
    expect(adviceSearches.length).toBeLessThanOrEqual(2);
    const termSearches = searchClaim.mock.calls.filter((call) =>
      String(call[1]?.claimId ?? "").startsWith("term-"),
    );
    expect(termSearches.length).toBeLessThanOrEqual(2);
    expect(searchClaim.mock.calls.length).toBeLessThanOrEqual(5);
    expect(job?.report?.termReview.terms.length).toBeGreaterThan(0);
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
