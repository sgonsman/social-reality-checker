import { describe, expect, it } from "vitest";
import {
  confirmationMessage,
  decideMissingVideo,
  hasUsableText,
} from "./confirm";

const PAGE_TEXT =
  "Officials issued a boil notice after a pipe failure at the city reservoir.";

describe("transcript confirmation decisions", () => {
  it("treats short or blank text as unusable", () => {
    expect(hasUsableText("")).toBe(false);
    expect(hasUsableText("Too short.")).toBe(false);
    expect(hasUsableText(PAGE_TEXT)).toBe(true);
  });

  it("asks for confirmation when a video is missing but page text exists", () => {
    const decision = decideMissingVideo({ pageText: PAGE_TEXT });
    expect(decision.action).toBe("confirm");
    expect(decision.reason).toMatch(/no video file was found/i);
    expect(confirmationMessage(decision.reason)).toMatch(/confirm it is OK to use/i);
    expect(confirmationMessage(decision.reason)).toMatch(/upload a screen recording/i);
  });

  it("asks for confirmation when a fetch error still left page text", () => {
    const decision = decideMissingVideo({
      pageText: PAGE_TEXT,
      fetchFailed: true,
      fetchMessage: "The site returned HTTP 403, which usually means automated access is blocked.",
    });
    expect(decision.action).toBe("confirm");
    expect(decision.reason).toMatch(/403/);
    expect(decision.reason).toMatch(/page text was still acquired/i);
  });

  it("keeps asking for a screen recording when no usable text was acquired", () => {
    expect(decideMissingVideo({ pageText: "Hi" }).action).toBe("needs_upload");
    const failed = decideMissingVideo({
      fetchFailed: true,
      fetchMessage: "The page could not be fetched.",
    });
    expect(failed.action).toBe("needs_upload");
    expect(failed.reason).toMatch(/upload a screen recording/i);
  });
});
