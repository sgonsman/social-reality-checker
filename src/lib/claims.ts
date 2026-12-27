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

const NAVIGATION_FRAGMENT =
  /^(go to|now go to|then go to|go down to|open|tap|click|scroll to)\b/i;

const SLOGAN_PATTERN =
  /^(fbi warning|top |breaking|alert|watch this|still may be an issue)\b/i;

const GENERIC_OPENER =
  /^(change|check) (these|your|the) settings\b/i;

const ACTION_OR_ASSERTION =
  /\b(is|are|was|were|has|have|warns?|warned|shut|turn|disable|enable|avoid|off|on|poisoned|issued)\b/i;

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

function isUsableClaim(text: string): boolean {
  const cleaned = text.replace(/^["'“‘]+|["'”’]+$/g, "").trim();
  if (cleaned.length < 12) return false;
  if (FILLER_PATTERN.test(cleaned)) return false;
  if (/^(#\w+\s*)+$/.test(cleaned)) return false;
  const words = cleaned.split(/\s+/).filter(Boolean);
  return words.length >= 4;
}

export function isThinClaim(text: string): boolean {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return true;
  if (isThreatClaim(cleaned)) return false;
  if (SLOGAN_PATTERN.test(cleaned) && wordCount(cleaned) <= 8) return true;
  if (NAVIGATION_FRAGMENT.test(cleaned) && wordCount(cleaned) <= 6) return true;
  if (GENERIC_OPENER.test(cleaned) && wordCount(cleaned) <= 8) return true;
  if (wordCount(cleaned) <= 3 && !ACTION_OR_ASSERTION.test(cleaned)) return true;
  return false;
}

function normalizeClaimKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenSet(text: string): Set<string> {
  return new Set(
    normalizeClaimKey(text)
      .split(" ")
      .filter((token) => token.length > 2 || /^\d+$/.test(token)),
  );
}

function similarClaims(left: string, right: string): boolean {
  const a = tokenSet(left);
  const b = tokenSet(right);
  if (a.size === 0 || b.size === 0) return normalizeClaimKey(left) === normalizeClaimKey(right);
  let overlap = 0;
  for (const token of a) if (b.has(token)) overlap += 1;
  const union = new Set([...a, ...b]).size;
  return union > 0 && overlap / union >= 0.8;
}

function joinClaimText(parts: string[]): string {
  return parts
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export function mergeThinClaims(claims: ClaimDraft[]): ClaimDraft[] {
  const merged: Array<{ text: string; isThreatClaim: boolean }> = [];
  let pending: string[] = [];

  const flushPendingInto = (text: string, threat: boolean) => {
    const combined = joinClaimText([...pending, text]);
    pending = [];
    merged.push({ text: combined, isThreatClaim: threat || isThreatClaim(combined) });
  };

  for (const claim of claims) {
    const text = claim.text.replace(/\s+/g, " ").trim();
    if (!text) continue;
    if (isThinClaim(text)) {
      pending.push(text);
      continue;
    }
    flushPendingInto(text, claim.isThreatClaim);
  }

  if (pending.length > 0) {
    const leftover = joinClaimText(pending);
    if (merged.length > 0 && isThinClaim(leftover) === false) {
      merged[merged.length - 1] = {
        text: joinClaimText([merged[merged.length - 1].text, leftover]),
        isThreatClaim: merged[merged.length - 1].isThreatClaim || isThreatClaim(leftover),
      };
    } else if (!isThinClaim(leftover) || wordCount(leftover) >= 6) {
      merged.push({ text: leftover, isThreatClaim: isThreatClaim(leftover) });
    } else if (merged.length > 0) {
      merged[merged.length - 1] = {
        text: joinClaimText([merged[merged.length - 1].text, leftover]),
        isThreatClaim: merged[merged.length - 1].isThreatClaim,
      };
    }
  }

  const distinct: ClaimDraft[] = [];
  for (const item of merged) {
    if (isThinClaim(item.text) && !isThreatClaim(item.text) && distinct.length > 0) {
      const previous = distinct[distinct.length - 1];
      previous.text = joinClaimText([previous.text, item.text]);
      previous.isThreatClaim = previous.isThreatClaim || item.isThreatClaim;
      continue;
    }
    const duplicate = distinct.find((claim) => similarClaims(claim.text, item.text));
    if (duplicate) {
      if (item.text.length > duplicate.text.length) duplicate.text = item.text;
      duplicate.isThreatClaim = duplicate.isThreatClaim || item.isThreatClaim;
      continue;
    }
    distinct.push({
      id: `claim-${distinct.length + 1}`,
      text: item.text,
      isThreatClaim: item.isThreatClaim,
    });
  }

  return distinct.map((claim, index) => ({ ...claim, id: `claim-${index + 1}` }));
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

  return mergeThinClaims(claims);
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

  return claims.length > 0 ? mergeThinClaims(claims) : splitClaims(fallbackText);
}

export function limitClaims(claims: ClaimDraft[], max = MAX_RESEARCH_CLAIMS): ClaimDraft[] {
  const merged = mergeThinClaims(claims);
  if (merged.length <= max) return merged;
  const selected = new Set<string>();
  for (const claim of merged) {
    if (claim.isThreatClaim) selected.add(claim.id);
    if (selected.size >= max) break;
  }
  for (const claim of merged) {
    if (selected.size >= max) break;
    if (!isThinClaim(claim.text)) selected.add(claim.id);
  }
  for (const claim of merged) {
    if (selected.size >= max) break;
    selected.add(claim.id);
  }
  return merged
    .filter((claim) => selected.has(claim.id))
    .map((claim, index) => ({ ...claim, id: `claim-${index + 1}` }));
}
