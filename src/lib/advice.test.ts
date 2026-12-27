import { describe, expect, it } from "vitest";
import {
  detectRecommendedAdvice,
  planAdviceSearches,
} from "./advice";
import { MAX_ADVICE_SEARCHES } from "./limits";
import type { ClaimDraft, ClaimFinding } from "./types";

const IPHONE_TRANSCRIPT = `FBI WARNING. TOP IPHONE SETTINGS YOU SHOULD CHANGE IMMEDIATELY.
People need to change these iPhone settings right away.
Turn off Significant Locations and Lock Screen widgets.`;

const iPhoneClaims: ClaimDraft[] = [
  {
    id: "claim-1",
    text: "People need to change these iPhone settings right away.",
    isThreatClaim: false,
  },
  {
    id: "claim-2",
    text: "The FBI issued a warning about iPhone settings.",
    isThreatClaim: true,
  },
];

function finding(partial: Partial<ClaimFinding> & Pick<ClaimFinding, "claim">): ClaimFinding {
  return {
    id: "claim-1",
    isThreatClaim: false,
    verdict: "unclear",
    explanation: "The sources were not enough to settle this claim.",
    sources: [],
    sourceStance: "unknown",
    contradictions: [],
    persuasionTactics: [],
    ...partial,
  };
}

describe("recommended advice research", () => {
  it("detects an urgent settings recommendation and ignores a plain news sentence", () => {
    const advice = detectRecommendedAdvice(IPHONE_TRANSCRIPT, iPhoneClaims);
    expect(advice.recommendsActionOrBelief).toBe(true);
    expect(advice.kind).toBe("action");
    expect(advice.requestedAction).toMatch(/iphone settings/i);
    expect(advice.keyTerms.some((term) => /iphone|settings|locations/i.test(term))).toBe(true);

    const news = detectRecommendedAdvice(
      "Officials issued a boil notice after a pipe failure at the city reservoir last night.",
    );
    expect(news.recommendsActionOrBelief).toBe(false);
    expect(news.kind).toBe("none");
  });

  it("plans at most two extra searches when claim research does not answer the advice questions", () => {
    const advice = detectRecommendedAdvice(IPHONE_TRANSCRIPT, iPhoneClaims);
    const plan = planAdviceSearches(advice, [
      finding({
        claim: iPhoneClaims[0].text,
        explanation: "The clip tells viewers to change settings quickly.",
        sources: [
          {
            title: "Clip recap",
            url: "https://example.com/clip",
            snippet: "The speaker says to change the settings immediately.",
          },
        ],
      }),
    ]);
    expect(plan.queries.length).toBeGreaterThan(0);
    expect(plan.queries.length).toBeLessThanOrEqual(MAX_ADVICE_SEARCHES);
    expect(plan.queries.map((item) => item.purpose)).toEqual(["function", "consequences"]);
    expect(plan.reusedFunction).toBe(false);
    expect(plan.reusedConsequences).toBe(false);
  });

  it("reuses claim research and skips extra searches when those sources already answer the questions", () => {
    const advice = detectRecommendedAdvice(IPHONE_TRANSCRIPT, iPhoneClaims);
    const plan = planAdviceSearches(advice, [
      finding({
        claim: "Significant Locations is an iPhone privacy setting.",
        verdict: "supported",
        explanation:
          "Apple documentation says Significant Locations stores places you visit. Turning the iPhone setting off is a privacy tradeoff and can reduce convenience features.",
        sources: [
          {
            title: "Apple privacy documentation",
            url: "https://example.com/apple-significant-locations",
            snippet:
              "Significant Locations is an iPhone setting. Disabling it limits location history. The FBI page found in this search does not match the clip's warning wording.",
          },
        ],
      }),
    ]);
    expect(plan.reusedFunction).toBe(true);
    expect(plan.reusedConsequences).toBe(true);
    expect(plan.queries).toEqual([]);
  });

  it("does not plan advice searches when the post recommends no action or belief", () => {
    const advice = detectRecommendedAdvice(
      "Officials issued a boil notice after a pipe failure at the city reservoir last night.",
    );
    expect(planAdviceSearches(advice, []).queries).toEqual([]);
  });
});
