import { describe, expect, it } from "vitest";
import {
  compactCombinedTranscript,
  compactSources,
  compactTranscript,
  decideFactIntentGap,
  normalizeClaimFinding,
  normalizeReport,
  shortReportView,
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
      {
        inferredImpression: "The post asks the reader to believe the water was poisoned.",
        howClaimsCreateImpression: "The wording presents a pipe failure as deliberate poisoning.",
        contextChangesImpression: "yes",
        fullerContext: "The city notice describes a boil notice after a pipe failure, not poisoning.",
        evidenceSupportsImpression: "no",
        carefulReaderChecks: ["Read the city notice in full."],
        sources: [source],
      },
    );
    expect(validateReport(report)).toEqual([]);
    expect(report.claims[0].threat?.assessment).toBe("exaggerated");
    expect(report.claims[0].sources[0].url).toBe(source.url);
    expect(report.intentReview.contextChangesImpression).toBe("yes");
    expect(report.overall).toBe("contradicted");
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
    expect(report.intentReview.inferredImpression).toBeTruthy();
    expect(report.intentReview.carefulReaderChecks.length).toBeGreaterThan(0);
  });

  it("keeps the intent review separate from the claim verdicts", () => {
    const finding = normalizeClaimFinding(
      {
        id: "claim-1",
        text: "The civil rights bill was flawed and a mistake.",
        isThreatClaim: false,
      },
      {
        verdict: "supported",
        explanation: "The clip matches the spoken words.",
        sources: [
          {
            title: "Interview transcript",
            url: "https://example.com/full-remarks",
            snippet: "He said the later interpretation was the problem, and that equality was good.",
          },
        ],
        sourceStance: "mainstream",
        contradictions: [],
        persuasionTactics: [],
        isThreatClaim: false,
      },
      [],
    );
    const report = normalizeReport(
      { summary: "The quoted words match the clip.", overall: "supported" },
      [finding],
      [],
      {
        inferredImpression: "The clip asks the reader to believe the speaker opposed civil rights.",
        howClaimsCreateImpression:
          "A short clip of an accurate quote omits the surrounding remarks about later interpretation.",
        contextChangesImpression: "yes",
        fullerContext:
          "The fuller remarks say the later interpretation and how it worked out were the problem, and that he believed equality was good.",
        evidenceSupportsImpression: "no",
        carefulReaderChecks: [
          "Watch or read the fuller remarks around the quoted sentence.",
          "Check whether the clip leaves out a later qualification.",
        ],
        sources: finding.sources,
      },
    );
    expect(validateReport(report)).toEqual([]);
    expect(report.overall).toBe("supported");
    expect(report.claims[0].verdict).toBe("supported");
    expect(report.intentReview.contextChangesImpression).toBe("yes");
    expect(report.intentReview.evidenceSupportsImpression).toBe("no");
  });

  it("builds a short report with the overall reading, claim results, and intended belief", () => {
    const finding = normalizeClaimFinding(
      draft,
      {
        verdict: "contradicted",
        explanation: "The city notice describes a pipe failure and a boil notice, not poisoning.",
        sources: [source],
        sourceStance: "mainstream",
        contradictions: ["No poison was reported in the official notice."],
        persuasionTactics: ["fear"],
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
      [],
      {
        inferredImpression: "The post asks the reader to believe the water was poisoned.",
        howClaimsCreateImpression: "The wording presents a pipe failure as deliberate poisoning.",
        contextChangesImpression: "yes",
        fullerContext: "The city notice describes a boil notice after a pipe failure, not poisoning.",
        evidenceSupportsImpression: "no",
        carefulReaderChecks: ["Read the city notice in full."],
        sources: [source],
      },
    );
    const short = shortReportView(report);
    expect(short.overall).toBe("contradicted");
    expect(short.summary).toMatch(/contradicted/i);
    expect(short.claims).toEqual([
      {
        id: "claim-1",
        claim: finding.claim,
        verdict: "contradicted",
        explanation: finding.explanation,
      },
    ]);
    expect(short.asksReaderToBelieve).toMatch(/water was poisoned/i);
    expect(short.factIntentGap).toBe("gap");
    expect(short.adviceReview.recommendsActionOrBelief).toBe(false);
    expect(short.termReview.terms).toEqual([]);
    expect(short.broaderContext.subjectResponse.status).toBe("unclear");
    expect(short).not.toHaveProperty("limitations");
  });

  it("puts a short advice reading on the first screen when a post recommends an action", () => {
    const finding = normalizeClaimFinding(
      {
        id: "claim-1",
        text: "People need to change these iPhone settings right away.",
        isThreatClaim: false,
      },
      {
        verdict: "unclear",
        explanation: "The clip recommends changing settings, but the sources do not settle the warning.",
        sources: [
          {
            title: "Apple Significant Locations",
            url: "https://example.com/apple-significant-locations",
            snippet: "Significant Locations stores places you visit so the phone can learn routines.",
          },
        ],
        sourceStance: "unknown",
        contradictions: [],
        persuasionTactics: ["false urgency"],
        isThreatClaim: false,
      },
      [],
    );
    const report = normalizeReport(
      { summary: "The settings claim remains unclear.", overall: "unclear" },
      [finding],
      [],
      {
        inferredImpression: "The post asks the reader to treat an immediate settings change as necessary.",
        howClaimsCreateImpression: "Urgency and a cited warning push a settings change.",
        contextChangesImpression: "unclear",
        fullerContext: "The sources found here do not settle the cited warning.",
        evidenceSupportsImpression: "unclear",
        carefulReaderChecks: ["Read the official setting documentation."],
        sources: finding.sources,
      },
      {
        recommendsActionOrBelief: true,
        kind: "action",
        requestedAction: "Change the named iPhone settings right away.",
        whatItDoes: "Significant Locations stores places the phone uses to learn routines.",
        reasonAndUrgency: "unclear",
        reasonAndUrgencyExplanation:
          "The sources found in this check do not show that the cited warning matches this settings list.",
        consequences:
          "Turning the setting off can limit location history and may reduce convenience features that use those routines.",
        sources: finding.sources,
      },
      finding.sources,
      {
        recommendsActionOrBelief: true,
        kind: "action",
        requestedAction: "Change the named iPhone settings right away.",
        statedReason: "The post cites a warning.",
        keyTerms: ["iphone", "settings"],
      },
    );
    expect(validateReport(report)).toEqual([]);
    const short = shortReportView(report);
    expect(short.adviceReview.requestedAction).toMatch(/iphone settings/i);
    expect(short.adviceReview.whatItDoes).toMatch(/Significant Locations/i);
    expect(short.adviceReview.reasonAndUrgency).toBe("unclear");
    expect(short.adviceReview.consequences).toMatch(/convenience/i);
    expect(short.adviceReview.shortSummary).toMatch(/If you follow or believe it/i);
  });

  it("keeps advice unclear when no public source is attached", () => {
    const finding = normalizeClaimFinding(
      {
        id: "claim-1",
        text: "People need to change these iPhone settings right away.",
        isThreatClaim: false,
      },
      {
        verdict: "unclear",
        explanation: "No sources were found.",
        sources: [],
        sourceStance: "unknown",
        contradictions: [],
        persuasionTactics: [],
        isThreatClaim: false,
      },
      [],
    );
    const report = normalizeReport(
      { summary: "The settings claim remains unclear.", overall: "unclear" },
      [finding],
      [],
      undefined,
      {
        recommendsActionOrBelief: true,
        kind: "action",
        requestedAction: "Change these iPhone settings right away.",
        whatItDoes: "These settings stop the FBI from tracking the phone.",
        reasonAndUrgency: "supported",
        reasonAndUrgencyExplanation: "The FBI issued this warning.",
        consequences: "The reader will be safe.",
        sources: [],
      },
    );
    expect(validateReport(report)).toEqual([]);
    expect(report.adviceReview.reasonAndUrgency).toBe("unclear");
    expect(report.adviceReview.whatItDoes).toMatch(/unclear/i);
    expect(report.adviceReview.consequences).toMatch(/unclear/i);
    expect(report.adviceReview.reasonAndUrgencyExplanation).not.toMatch(/FBI issued this warning/i);
  });

  it("calls out a gap when supported claims are used to push a broader takeaway", () => {
    const finding = normalizeClaimFinding(
      {
        id: "claim-1",
        text: "The 2015 smart-TV privacy policy warned that spoken words could be sent to a third party.",
        isThreatClaim: false,
      },
      {
        verdict: "supported",
        explanation: "The published policy included that warning.",
        sources: [
          {
            title: "Archived privacy policy",
            url: "https://example.com/tv-policy",
            snippet: "Spoken words could be transmitted to a third party.",
          },
        ],
        sourceStance: "mainstream",
        contradictions: [],
        persuasionTactics: [],
        isThreatClaim: false,
      },
      [],
    );
    const gap = decideFactIntentGap({
      overall: "supported",
      claims: [finding],
      evidenceSupportsImpression: "partly",
      contextChangesImpression: "yes",
      inferredImpression: "The post asks the reader to treat the TV maker as a proven surveillance threat.",
    });
    expect(gap.gap).toBe("gap");
    const report = normalizeReport(
      { summary: "The privacy-policy wording is supported.", overall: "supported" },
      [finding],
      [],
      {
        inferredImpression: "The post asks the reader to treat the TV maker as a proven surveillance threat.",
        howClaimsCreateImpression: "A real policy sentence is used as a countdown of dangerous brands.",
        contextChangesImpression: "yes",
        fullerContext: "The policy warning is real, but the post does not show that the TV is always listening.",
        evidenceSupportsImpression: "partly",
        factIntentGap: "gap",
        factIntentGapExplanation:
          "The policy sentence can be accurate, but that fact does not by itself establish the larger surveillance takeaway.",
        broaderContext: {
          subjectResponse: {
            status: "found",
            reading: "The company later edited the policy wording.",
          },
          howCommon: { status: "unclear", reading: "It is unclear from the sources found in this check." },
          ordinaryFailure: { status: "unclear", reading: "It is unclear from the sources found in this check." },
          concealmentHistory: { status: "unclear", reading: "It is unclear from the sources found in this check." },
        },
        carefulReaderChecks: ["Read the later policy wording, not only the quoted sentence."],
        sources: finding.sources,
      },
    );
    expect(validateReport(report)).toEqual([]);
    expect(report.overall).toBe("supported");
    expect(report.intentReview.factIntentGap).toBe("gap");
    expect(report.intentReview.broaderContext.subjectResponse.status).toBe("found");
    expect(report.intentReview.broaderContext.concealmentHistory.status).toBe("unclear");
    const short = shortReportView(report);
    expect(short.factIntentGapExplanation).toMatch(/does not by itself establish/i);
    expect(short.broaderContext.howCommon.reading).toMatch(/unclear/i);
  });

  it("keeps on-screen text in later prompts instead of sending only the opening audio", () => {
    const compacted = compactCombinedTranscript({
      text: "[Audio]\nspoken words\n\n[On-screen text]\nNUMBER 4\nVIZIO",
      sections: [
        { kind: "audio", text: "Tonight we are counting down five tech brands already sitting in your home." },
        { kind: "on_screen", text: "NUMBER 4\nVIZIO\n11 MILLION TVS TRACKED." },
      ],
    });
    expect(compacted).toContain("[On-screen text]");
    expect(compacted).toContain("VIZIO");
    expect(compacted).toContain("[Audio]");
  });

  it("shortens transcript and source snippets before later model prompts", () => {
    expect(compactTranscript("one   two\nthree")).toBe("one two three");
    expect(compactTranscript("a".repeat(50), 10).endsWith("…")).toBe(true);
    const compacted = compactSources(
      [
        {
          title: "City boil notice",
          url: "https://example.com/boil-notice",
          snippet: "x".repeat(400),
        },
      ],
      1,
    );
    expect(compacted[0].snippet.length).toBeLessThan(200);
  });

  it("rejects a report that is missing required fields", () => {
    const issues = validateReport({
      summary: "",
      overall: "maybe",
      claims: [{ id: "claim-1", claim: "Something happened.", verdict: "supported", sources: [] }],
      limitations: [],
    });
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.some((issue) => issue.path === "intentReview")).toBe(true);
    expect(issues.some((issue) => issue.path === "adviceReview")).toBe(true);
    expect(issues.some((issue) => issue.path === "termReview")).toBe(true);
  });

  it("keeps a dated warning from being treated as current", () => {
    const finding = normalizeClaimFinding(
      {
        id: "claim-1",
        text: "FBI warns Apple and Android users to avoid RCS messaging.",
        isThreatClaim: true,
      },
      {
        verdict: "supported",
        explanation: "A 2024 article reported the warning.",
        sources: [
          {
            title: "FBI warns users to avoid RCS messaging",
            url: "https://example.com/rcs-2024",
            snippet: "The article describes the warning.",
            publishedDate: "2024-12-18",
          },
        ],
        sourceStance: "mainstream",
        contradictions: [],
        persuasionTactics: [],
        isThreatClaim: true,
        threat: {
          assessment: "unclear",
          confidence: "low",
          explanation: "The dated article does not show whether the issue is still current.",
        },
      },
      [],
    );
    const report = normalizeReport(
      { summary: "The warning claim matches a 2024 article.", overall: "supported" },
      [finding],
      [],
      {
        inferredImpression: "The post asks the reader to treat RCS messaging as a current danger.",
        howClaimsCreateImpression: "A warning headline is used as urgent advice.",
        contextChangesImpression: "unclear",
        fullerContext: "The cited article is from 2024.",
        evidenceSupportsImpression: "unclear",
        carefulReaderChecks: ["Check whether a newer official notice exists."],
        sources: finding.sources,
      },
      undefined,
      [],
      undefined,
      {
        terms: [
          {
            term: "RCS",
            whatItIs: "RCS is a messaging protocol.",
            whyItMatters: "The post uses the warning as a reason to change settings.",
            currency: "current",
            currencyExplanation: "The issue is still current.",
            sources: finding.sources,
          },
        ],
        shortSummary: "RCS is a messaging protocol.",
        sources: finding.sources,
      },
      finding.sources,
      [{ term: "RCS", timeSensitive: true }],
    );
    expect(validateReport(report)).toEqual([]);
    expect(report.termReview.terms[0].currency).toBe("dated");
    expect(report.termReview.terms[0].currencyExplanation).toMatch(/2024-12-18/);
    const short = shortReportView(report);
    expect(short.termReview.terms[0].whatItIs).toMatch(/messaging protocol/i);
    expect(short.claims[0].explanation).toMatch(/2024/);
  });
});

