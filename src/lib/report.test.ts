import { describe, expect, it } from "vitest";
import {
  normalizeClaimFinding,
  normalizeReport,
  validateReport,
} from "./report";
import type { ClaimDraft } from "./types";

const draft: ClaimDraft = {
  id: "claim-1",
  text: "The city water supply was poisoned last night.",
  isThreatClaim: true,
};

const source = {
  title: "City boil notice",
  url: "https://example.com/boil-notice",
  snippet: "Officials issued a boil notice after a pipe failure. Tests did not find poison.",
};

describe("report structure", () => {
  it("accepts a complete claim-by-claim report", () => {
    const finding = normalizeClaimFinding(
      draft,
      {
        verdict: "contradicted",
        explanation: "The city notice describes a pipe failure and a boil notice, not poisoning.",
        sources: [source],
        sourceStance: "mainstream",
        contradictions: ["No poison was reported in the official notice."],
        persuasionTactics: ["fear", "missing context"],
        isThreatClaim: true,
        threat: {
          assessment: "exaggerated",
          confidence: "medium",
          explanation: "A boil notice is a real precaution, but the poisoning claim is not supported.",
        },
      },
      [source],
    );
    const report = normalizeReport(
      { summary: "The poisoning claim is contradicted by the city notice.", overall: "contradicted" },
      [finding],
      ["Public search is limited to sources returned at run time."],
    );
    expect(validateReport(report)).toEqual([]);
    expect(report.claims[0].threat?.assessment).toBe("exaggerated");
    expect(report.claims[0].sources[0].url).toBe(source.url);
  });

  it("forces an unclear verdict when no citable source is attached", () => {
    const finding = normalizeClaimFinding(
      draft,
      {
        verdict: "supported",
        explanation: "Looks true.",
        sources: [{ title: "Bad", url: "javascript:alert(1)", snippet: "" }],
        persuasionTactics: ["fear", "mind control"],
      },
      [],
    );
    expect(finding.verdict).toBe("unclear");
    expect(finding.sources).toEqual([]);
    expect(finding.persuasionTactics).toEqual(["fear"]);
    expect(finding.threat).toBeDefined();
    const report = normalizeReport({}, [finding], []);
    expect(validateReport(report)).toEqual([]);
  });

  it("rejects a report that is missing required fields", () => {
    const issues = validateReport({
      summary: "",
      overall: "maybe",
      claims: [{ id: "claim-1", claim: "Something happened.", verdict: "supported", sources: [] }],
      limitations: [],
    });
    expect(issues.length).toBeGreaterThan(0);
  });
});
