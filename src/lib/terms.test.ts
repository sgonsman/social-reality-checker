import { describe, expect, it } from "vitest";
import {
  assessTermCurrency,
  detectUnfamiliarTerms,
  planTermSearches,
} from "./terms";
import { MAX_TERM_SEARCHES } from "./limits";
import type { ClaimFinding } from "./types";

const NOW = new Date("2026-12-27T00:00:00Z");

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

describe("term and currency research", () => {
  it("detects an unfamiliar acronym from a warning without treating a plain news sentence as a term", () => {
    const terms = detectUnfamiliarTerms(
      "FBI warns Apple and Android users to avoid RCS messaging.",
      [{ id: "claim-1", text: "FBI warns Apple and Android users to avoid RCS messaging.", isThreatClaim: true }],
    );
    expect(terms.map((item) => item.term)).toEqual(expect.arrayContaining(["FBI", "RCS"]));
    expect(terms.every((item) => item.timeSensitive)).toBe(true);
    expect(detectUnfamiliarTerms("Officials issued a boil notice after a pipe failure last night.")).toEqual([]);
  });

  it("marks a 2024 source as dated and says newer evidence was not found", () => {
    const assessed = assessTermCurrency(
      [
        {
          title: "FBI warns users to avoid RCS messaging",
          url: "https://example.com/rcs-2024",
          snippet: "A 2024 report on the warning.",
          publishedDate: "2024-12-18",
        },
      ],
      true,
      NOW,
    );
    expect(assessed.currency).toBe("dated");
    expect(assessed.explanation).toMatch(/2024-12-18/);
    expect(assessed.explanation).toMatch(/newer evidence was found/i);
  });

  it("marks currency unclear when sources have no usable date", () => {
    const assessed = assessTermCurrency(
      [
        {
          title: "RCS messaging overview",
          url: "https://example.com/rcs",
          snippet: "RCS is a messaging protocol.",
        },
      ],
      true,
      NOW,
    );
    expect(assessed.currency).toBe("unclear");
  });

  it("plans at most two extra searches when claim sources do not explain the term or its currency", () => {
    const terms = detectUnfamiliarTerms("FBI warns users to avoid RCS messaging.");
    const plan = planTermSearches(
      terms,
      [
        finding({
          claim: "FBI warns users to avoid RCS messaging.",
          explanation: "The clip cites a warning.",
          sources: [
            {
              title: "Clip recap",
              url: "https://example.com/clip",
              snippet: "The speaker mentions a warning.",
            },
          ],
        }),
      ],
      [],
      MAX_TERM_SEARCHES,
      NOW,
    );
    expect(plan.queries.length).toBeGreaterThan(0);
    expect(plan.queries.length).toBeLessThanOrEqual(MAX_TERM_SEARCHES);
    expect(plan.reusedDefinition).toBe(false);
  });

  it("reuses claim sources when they already define the term and a recent source establishes currency", () => {
    const terms = [{ term: "RCS", timeSensitive: true }];
    const plan = planTermSearches(
      terms,
      [
        finding({
          claim: "FBI warns users to avoid RCS messaging.",
          verdict: "supported",
          explanation: "RCS is a messaging protocol. A 2026 notice says the earlier warning is still discussed.",
          sources: [
            {
              title: "RCS messaging protocol",
              url: "https://example.com/rcs-2026",
              snippet: "RCS is a messaging standard used between phones.",
              publishedDate: "2026-11-02",
            },
          ],
        }),
      ],
      [],
      MAX_TERM_SEARCHES,
      NOW,
    );
    expect(plan.reusedDefinition).toBe(true);
    expect(plan.reusedCurrency).toBe(true);
    expect(plan.queries).toEqual([]);
  });
});
