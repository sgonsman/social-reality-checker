import { describe, expect, it } from "vitest";
import { claimsFromModelJson, isThreatClaim, limitClaims, mergeThinClaims, splitClaims } from "./claims";

const TRANSCRIPT = `[Audio]
Hey everyone. The city water supply was poisoned last night. Share this before they delete it.
Officials said the reservoir is under a boil notice after a pipe failure.

[On-screen text]
CITY WATER IS POISONED
Boil notice issued after pipe failure
`;

describe("splitClaims", () => {
  it("splits a transcript into distinct checkable claims", () => {
    const claims = splitClaims(TRANSCRIPT);
    expect(claims.length).toBeGreaterThanOrEqual(2);
    expect(claims.some((claim) => /poisoned/i.test(claim.text))).toBe(true);
    expect(claims.some((claim) => /boil notice/i.test(claim.text))).toBe(true);
    expect(claims.every((claim) => claim.id.startsWith("claim-"))).toBe(true);
  });

  it("drops greetings, headings, and duplicate lines", () => {
    const claims = splitClaims(TRANSCRIPT);
    expect(claims.some((claim) => /^hey /i.test(claim.text))).toBe(false);
    expect(claims.some((claim) => claim.text === "[Audio]")).toBe(false);
    const texts = claims.map((claim) => claim.text.toLowerCase());
    expect(new Set(texts).size).toBe(texts.length);
  });

  it("flags threat language without treating every claim as a threat", () => {
    expect(isThreatClaim("The city water supply was poisoned last night.")).toBe(true);
    expect(isThreatClaim("The library will open at noon on Saturday.")).toBe(false);
    const claims = splitClaims(TRANSCRIPT);
    expect(claims.some((claim) => claim.isThreatClaim)).toBe(true);
  });

  it("falls back to the heuristic splitter when model JSON is unusable", () => {
    const claims = claimsFromModelJson({ nope: true }, TRANSCRIPT);
    expect(claims.length).toBeGreaterThan(0);
  });

  it("keeps model claims when the JSON is well formed", () => {
    const claims = claimsFromModelJson(
      {
        claims: [
          { text: "The city water supply was poisoned last night.", isThreatClaim: true },
          { text: "Officials issued a boil notice after a pipe failure.", isThreatClaim: false },
        ],
      },
      TRANSCRIPT,
    );
    expect(claims).toHaveLength(2);
    expect(claims[0].isThreatClaim).toBe(true);
    expect(claims[1].isThreatClaim).toBe(false);
  });

  it("keeps threat claims first when a long list has to be capped", () => {
    const claims = Array.from({ length: 10 }, (_, index) => ({
      id: `claim-${index + 1}`,
      text: `Claim number ${index + 1} is a checkable statement.`,
      isThreatClaim: index >= 8,
    }));
    const limited = limitClaims(claims, 8);
    expect(limited).toHaveLength(8);
    expect(limited.filter((claim) => claim.isThreatClaim)).toHaveLength(2);
    expect(limited.map((claim) => claim.text)).toEqual([
      "Claim number 1 is a checkable statement.",
      "Claim number 2 is a checkable statement.",
      "Claim number 3 is a checkable statement.",
      "Claim number 4 is a checkable statement.",
      "Claim number 5 is a checkable statement.",
      "Claim number 6 is a checkable statement.",
      "Claim number 9 is a checkable statement.",
      "Claim number 10 is a checkable statement.",
    ]);
  });

  it("merges thin navigation steps into the setting change they support", () => {
    const merged = mergeThinClaims([
      { id: "claim-1", text: "Change these settings on your iPhone.", isThreatClaim: false },
      { id: "claim-2", text: "Go to Apps.", isThreatClaim: false },
      { id: "claim-3", text: "Now go to Safari.", isThreatClaim: false },
      { id: "claim-4", text: "Go down to Advanced.", isThreatClaim: false },
      {
        id: "claim-5",
        text: "Shut off Privacy Preserving and Measurement.",
        isThreatClaim: false,
      },
      { id: "claim-6", text: "FBI WARNING", isThreatClaim: false },
      {
        id: "claim-7",
        text: "FBI warns Apple and Android users to avoid RCS messaging.",
        isThreatClaim: true,
      },
    ]);
    expect(merged.length).toBeLessThan(5);
    expect(merged.some((claim) => /Privacy Preserving/i.test(claim.text) && /Safari/i.test(claim.text))).toBe(
      true,
    );
    expect(merged.some((claim) => /^Go to Apps\.?$/i.test(claim.text))).toBe(false);
    expect(merged.some((claim) => /RCS messaging/i.test(claim.text))).toBe(true);
  });
});
