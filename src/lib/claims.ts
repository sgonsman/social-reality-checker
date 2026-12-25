import { MAX_RESEARCH_CLAIMS } from "./limits";
import type { ClaimDraft } from "./types";

const THREAT_PATTERN =
  /\b(threat|danger|dangerous|deadly|kill|killed|killing|poison|poisoned|attack|attacks|invade|invasion|war|outbreak|pandemic|bioweapon|weapon|bomb|explode|explosion|contaminat(?:e|ed|ion)|toxic|fatal|lethal|they(?:'re| are) coming|coming for|wipe out|destroy|destroyed|collapse|collapsing|emergency|evacuate|unsafe|harm|harmful|die|dying|death|deaths)\b/i;

const FILLER_PATTERN =
  /^(hey|hi|hello|yo|okay|ok|um+|uh+|like|subscribe|follow|share this|link in bio|watch till the end|wait for it)\b/i;

export function isThreatClaim(text: string): boolean {
  return THREAT_PATTERN.test(text);
}

export function splitSentences(text: string): string[] {
  const normalized = text
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();
  if (!normalized) return [];

  const chunks: string[] = [];
  for (const line of normalized.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^\[[^\]]+\]$/.test(trimmed)) continue;
    const parts = trimmed
      .split(/(?<=[.!?])\s+(?=[A-Z0-9"'“‘(])/)
      .map((part) => part.trim())
      .filter(Boolean);
    chunks.push(...parts);
  }
  return chunks;
}

function isUsableClaim(text: string): boolean {
  const cleaned = text.replace(/^["'“‘]+|["'”’]+$/g, "").trim();
  if (cleaned.length < 12) return false;
  if (FILLER_PATTERN.test(cleaned)) return false;
  if (/^(#\w+\s*)+$/.test(cleaned)) return false;
  const words = cleaned.split(/\s+/).filter(Boolean);
  return words.length >= 4;
}

export function splitClaims(transcript: string): ClaimDraft[] {
  const seen = new Set<string>();
  const claims: ClaimDraft[] = [];

  for (const sentence of splitSentences(transcript)) {
    const text = sentence.replace(/\s+/g, " ").trim();
    if (!isUsableClaim(text)) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    claims.push({
      id: `claim-${claims.length + 1}`,
      text,
      isThreatClaim: isThreatClaim(text),
    });
  }

  return claims;
}

export function claimsFromModelJson(raw: unknown, fallbackText: string): ClaimDraft[] {
  if (!raw || typeof raw !== "object") return splitClaims(fallbackText);
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { claims?: unknown }).claims)
      ? (raw as { claims: unknown[] }).claims
      : null;
  if (!list) return splitClaims(fallbackText);

  const claims: ClaimDraft[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const text =
      typeof item === "string"
        ? item.trim()
        : item && typeof item === "object" && typeof (item as { text?: unknown }).text === "string"
          ? (item as { text: string }).text.trim()
          : "";
    if (!text || text.length < 8) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const flagged =
      item && typeof item === "object" && typeof (item as { isThreatClaim?: unknown }).isThreatClaim === "boolean"
        ? (item as { isThreatClaim: boolean }).isThreatClaim
        : isThreatClaim(text);
    claims.push({
      id: `claim-${claims.length + 1}`,
      text,
      isThreatClaim: flagged,
    });
  }

  return claims.length > 0 ? claims : splitClaims(fallbackText);
}

export function limitClaims(claims: ClaimDraft[], max = MAX_RESEARCH_CLAIMS): ClaimDraft[] {
  if (claims.length <= max) return claims;
  const selected = new Set<string>();
  for (const claim of claims) {
    if (claim.isThreatClaim) selected.add(claim.id);
    if (selected.size >= max) break;
  }
  for (const claim of claims) {
    if (selected.size >= max) break;
    selected.add(claim.id);
  }
  return claims.filter((claim) => selected.has(claim.id));
}
