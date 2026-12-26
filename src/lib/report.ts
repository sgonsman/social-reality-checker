import {
  MAX_PROMPT_SOURCES,
  MAX_PROMPT_TRANSCRIPT_CHARS,
  MAX_SOURCE_SNIPPET_CHARS,
} from "./limits";
import type {
  ClaimDraft,
  ClaimFinding,
  Confidence,
  ContextChange,
  FactCheckReport,
  ImpressionSupport,
  IntentReview,
  SourceCitation,
  SourceStance,
  ThreatAssessment,
  ThreatFinding,
  Verdict,
} from "./types";
import { isThreatClaim } from "./claims";

const VERDICTS: Verdict[] = ["supported", "contradicted", "mixed", "unclear"];
const STANCES: SourceStance[] = ["mainstream", "fringe", "mixed", "unknown"];
const THREATS: ThreatAssessment[] = [
  "real_concern",
  "exaggerated",
  "safe_to_ignore",
  "unclear",
];
const CONFIDENCE: Confidence[] = ["low", "medium", "high"];
const CONTEXT_CHANGE: ContextChange[] = ["yes", "no", "unclear"];
const IMPRESSION_SUPPORT: ImpressionSupport[] = ["yes", "partly", "no", "unclear"];

export const ALLOWED_TACTICS = [
  "fear",
  "outrage",
  "missing context",
  "fake authority",
  "false urgency",
  "cherry-picking",
  "scapegoating",
  "us versus them",
] as const;

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => asString(item)).filter(Boolean);
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export function normalizeSources(value: unknown): SourceCitation[] {
  if (!Array.isArray(value)) return [];
  const sources: SourceCitation[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const url = asString(record.url);
    if (!isHttpUrl(url) || seen.has(url)) continue;
    seen.add(url);
    sources.push({
      title: asString(record.title) || url,
      url,
      snippet: asString(record.snippet) || asString(record.content),
      publisher: asString(record.publisher) || undefined,
    });
  }
  return sources;
}

export function normalizeTactics(value: unknown): string[] {
  const allowed = new Set(ALLOWED_TACTICS.map((item) => item.toLowerCase()));
  const tactics: string[] = [];
  for (const item of asStringArray(value)) {
    const normalized = item.toLowerCase();
    if (allowed.has(normalized) && !tactics.includes(normalized)) tactics.push(normalized);
  }
  return tactics;
}

function normalizeThreat(value: unknown, required: boolean): ThreatFinding | undefined {
  if (!required && (!value || typeof value !== "object")) return undefined;
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    assessment: oneOf(record.assessment, THREATS, "unclear"),
    confidence: oneOf(record.confidence, CONFIDENCE, "low"),
    explanation:
      asString(record.explanation) ||
      "The available sources do not clearly show whether this threat claim is a real concern.",
  };
}

export function normalizeClaimFinding(
  draft: ClaimDraft,
  raw: unknown,
  fallbackSources: SourceCitation[],
): ClaimFinding {
  const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const sources = normalizeSources(record.sources);
  const mergedSources = sources.length > 0 ? sources : fallbackSources;
  const threatClaim =
    typeof record.isThreatClaim === "boolean" ? record.isThreatClaim : draft.isThreatClaim || isThreatClaim(draft.text);

  const finding: ClaimFinding = {
    id: draft.id,
    claim: asString(record.claim) || draft.text,
    isThreatClaim: threatClaim,
    verdict: oneOf(record.verdict, VERDICTS, mergedSources.length ? "unclear" : "unclear"),
    explanation:
      asString(record.explanation) ||
      (mergedSources.length
        ? "The sources were not enough to settle this claim."
        : "No public sources were retrieved for this claim, so it remains unclear."),
    sources: mergedSources,
    sourceStance: oneOf(record.sourceStance, STANCES, "unknown"),
    contradictions: asStringArray(record.contradictions),
    persuasionTactics: normalizeTactics(record.persuasionTactics),
  };

  if (threatClaim) {
    finding.threat = normalizeThreat(record.threat, true);
  }

  if (finding.sources.length === 0 && finding.verdict !== "unclear") {
    finding.verdict = "unclear";
    finding.explanation = `${finding.explanation} No citable public source was attached, so the verdict stays unclear.`;
  }

  return finding;
}

export function fallbackIntentReview(claims: ClaimFinding[]): IntentReview {
  const sources = mergeClaimSources(claims);
  return {
    inferredImpression:
      "The post's intended takeaway was not reviewed separately from the claim-by-claim findings.",
    howClaimsCreateImpression:
      "The available transcript and claim findings were not enough to describe the impression the post is trying to create.",
    contextChangesImpression: "unclear",
    fullerContext:
      "Fuller remarks, surrounding statements, or the original setting were not reviewed in this run.",
    evidenceSupportsImpression: "unclear",
    carefulReaderChecks: [
      "Read the original post or the full remarks, not only a short clip or excerpt.",
      "Check whether surrounding statements change the meaning of an accurate quote.",
      "Compare the impression left by the post with the cited sources.",
    ],
    sources,
  };
}

export function mergeClaimSources(claims: ClaimFinding[]): SourceCitation[] {
  return normalizeSources(claims.flatMap((claim) => claim.sources));
}

export function compactTranscript(text: string, max = MAX_PROMPT_TRANSCRIPT_CHARS): string {
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact.length <= max) return compact;
  return `${compact.slice(0, Math.max(0, max - 1))}…`;
}

export function compactSources(
  sources: SourceCitation[],
  max = MAX_PROMPT_SOURCES,
): Array<Pick<SourceCitation, "title" | "url" | "snippet">> {
  return sources.slice(0, max).map((source) => ({
    title: source.title,
    url: source.url,
    snippet:
      source.snippet.length <= MAX_SOURCE_SNIPPET_CHARS
        ? source.snippet
        : `${source.snippet.slice(0, MAX_SOURCE_SNIPPET_CHARS - 1)}…`,
  }));
}

export function compactClaimFindings(claims: ClaimFinding[]) {
  return claims.map((claim) => ({
    id: claim.id,
    claim: claim.claim,
    verdict: claim.verdict,
    explanation: claim.explanation,
    isThreatClaim: claim.isThreatClaim,
    persuasionTactics: claim.persuasionTactics,
    threat: claim.threat,
  }));
}

export function normalizeIntentReview(raw: unknown, claims: ClaimFinding[]): IntentReview {
  const fallback = fallbackIntentReview(claims);
  const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const sources = normalizeSources(record.sources);
  const checks = asStringArray(record.carefulReaderChecks);
  return {
    inferredImpression: asString(record.inferredImpression) || fallback.inferredImpression,
    howClaimsCreateImpression:
      asString(record.howClaimsCreateImpression) || fallback.howClaimsCreateImpression,
    contextChangesImpression: oneOf(
      record.contextChangesImpression,
      CONTEXT_CHANGE,
      fallback.contextChangesImpression,
    ),
    fullerContext: asString(record.fullerContext) || fallback.fullerContext,
    evidenceSupportsImpression: oneOf(
      record.evidenceSupportsImpression,
      IMPRESSION_SUPPORT,
      fallback.evidenceSupportsImpression,
    ),
    carefulReaderChecks: checks.length > 0 ? checks : fallback.carefulReaderChecks,
    sources: sources.length > 0 ? sources : fallback.sources,
  };
}

export interface ShortClaimResult {
  id: string;
  claim: string;
  verdict: Verdict;
}

export interface ShortReportView {
  overall: Verdict;
  summary: string;
  claims: ShortClaimResult[];
  asksReaderToBelieve: string;
}

export function shortReportView(report: FactCheckReport): ShortReportView {
  return {
    overall: report.overall,
    summary: report.summary,
    claims: report.claims.map((claim) => ({
      id: claim.id,
      claim: claim.claim,
      verdict: claim.verdict,
    })),
    asksReaderToBelieve: report.intentReview.inferredImpression,
  };
}

export function overallVerdict(claims: ClaimFinding[]): Verdict {
  if (claims.length === 0) return "unclear";
  const set = new Set(claims.map((claim) => claim.verdict));
  if (set.size === 1) return claims[0].verdict;
  if (set.has("supported") && set.has("contradicted")) return "mixed";
  if (set.has("mixed")) return "mixed";
  if (set.has("unclear") && (set.has("supported") || set.has("contradicted"))) return "mixed";
  return "unclear";
}

export function normalizeReport(
  raw: unknown,
  claims: ClaimFinding[],
  limitations: string[],
  intentRaw?: unknown,
): FactCheckReport {
  const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const summary =
    asString(record.summary) ||
    (claims.length
      ? "This report checks each claim against the public sources that were found."
      : "No distinct claims were found in the transcript.");
  return {
    summary,
    overall: oneOf(record.overall, VERDICTS, overallVerdict(claims)),
    claims,
    intentReview: normalizeIntentReview(intentRaw ?? record.intentReview, claims),
    limitations: [...new Set([...limitations, ...asStringArray(record.limitations)])],
  };
}

export interface ReportIssue {
  path: string;
  message: string;
}

export function validateReport(report: unknown): ReportIssue[] {
  const issues: ReportIssue[] = [];
  if (!report || typeof report !== "object") {
    return [{ path: "", message: "Report must be an object." }];
  }
  const record = report as Record<string, unknown>;
  if (!asString(record.summary)) issues.push({ path: "summary", message: "Summary is required." });
  if (!VERDICTS.includes(record.overall as Verdict)) {
    issues.push({ path: "overall", message: "Overall verdict is invalid." });
  }
  if (!Array.isArray(record.claims)) {
    issues.push({ path: "claims", message: "Claims must be an array." });
    return issues;
  }
  if (!Array.isArray(record.limitations)) {
    issues.push({ path: "limitations", message: "Limitations must be an array." });
  }
  issues.push(...validateIntentReview(record.intentReview));

  record.claims.forEach((claim, index) => {
    const path = `claims[${index}]`;
    if (!claim || typeof claim !== "object") {
      issues.push({ path, message: "Claim must be an object." });
      return;
    }
    const item = claim as Record<string, unknown>;
    if (!asString(item.id)) issues.push({ path: `${path}.id`, message: "Claim id is required." });
    if (!asString(item.claim)) issues.push({ path: `${path}.claim`, message: "Claim text is required." });
    if (!VERDICTS.includes(item.verdict as Verdict)) {
      issues.push({ path: `${path}.verdict`, message: "Claim verdict is invalid." });
    }
    if (!asString(item.explanation)) {
      issues.push({ path: `${path}.explanation`, message: "Explanation is required." });
    }
    if (!Array.isArray(item.sources)) {
      issues.push({ path: `${path}.sources`, message: "Sources must be an array." });
    } else {
      item.sources.forEach((source, sourceIndex) => {
        const sourcePath = `${path}.sources[${sourceIndex}]`;
        if (!source || typeof source !== "object") {
          issues.push({ path: sourcePath, message: "Source must be an object." });
          return;
        }
        const citation = source as Record<string, unknown>;
        if (!asString(citation.title)) {
          issues.push({ path: `${sourcePath}.title`, message: "Source title is required." });
        }
        if (!isHttpUrl(asString(citation.url))) {
          issues.push({ path: `${sourcePath}.url`, message: "Source URL must be http or https." });
        }
      });
      if (item.sources.length === 0 && item.verdict !== "unclear") {
        issues.push({
          path: `${path}.sources`,
          message: "A settled verdict needs at least one cited source.",
        });
      }
    }
    if (!STANCES.includes(item.sourceStance as SourceStance)) {
      issues.push({ path: `${path}.sourceStance`, message: "Source stance is invalid." });
    }
    if (!Array.isArray(item.contradictions)) {
      issues.push({ path: `${path}.contradictions`, message: "Contradictions must be an array." });
    }
    if (!Array.isArray(item.persuasionTactics)) {
      issues.push({ path: `${path}.persuasionTactics`, message: "Persuasion tactics must be an array." });
    }
    if (item.isThreatClaim) {
      if (!item.threat || typeof item.threat !== "object") {
        issues.push({ path: `${path}.threat`, message: "Threat claims need a separate threat finding." });
      } else {
        const threat = item.threat as Record<string, unknown>;
        if (!THREATS.includes(threat.assessment as ThreatAssessment)) {
          issues.push({ path: `${path}.threat.assessment`, message: "Threat assessment is invalid." });
        }
        if (!CONFIDENCE.includes(threat.confidence as Confidence)) {
          issues.push({ path: `${path}.threat.confidence`, message: "Threat confidence is invalid." });
        }
        if (!asString(threat.explanation)) {
          issues.push({ path: `${path}.threat.explanation`, message: "Threat explanation is required." });
        }
      }
    }
  });

  return issues;
}

function validateIntentReview(value: unknown): ReportIssue[] {
  const issues: ReportIssue[] = [];
  if (!value || typeof value !== "object") {
    return [{ path: "intentReview", message: "Intent review is required." }];
  }
  const review = value as Record<string, unknown>;
  if (!asString(review.inferredImpression)) {
    issues.push({ path: "intentReview.inferredImpression", message: "Inferred impression is required." });
  }
  if (!asString(review.howClaimsCreateImpression)) {
    issues.push({
      path: "intentReview.howClaimsCreateImpression",
      message: "How the claims create the impression is required.",
    });
  }
  if (!CONTEXT_CHANGE.includes(review.contextChangesImpression as ContextChange)) {
    issues.push({
      path: "intentReview.contextChangesImpression",
      message: "Context-change reading is invalid.",
    });
  }
  if (!asString(review.fullerContext)) {
    issues.push({ path: "intentReview.fullerContext", message: "Fuller context is required." });
  }
  if (!IMPRESSION_SUPPORT.includes(review.evidenceSupportsImpression as ImpressionSupport)) {
    issues.push({
      path: "intentReview.evidenceSupportsImpression",
      message: "Impression-support reading is invalid.",
    });
  }
  if (!Array.isArray(review.carefulReaderChecks) || asStringArray(review.carefulReaderChecks).length === 0) {
    issues.push({
      path: "intentReview.carefulReaderChecks",
      message: "At least one careful-reader check is required.",
    });
  }
  if (!Array.isArray(review.sources)) {
    issues.push({ path: "intentReview.sources", message: "Intent-review sources must be an array." });
  } else {
    review.sources.forEach((source, sourceIndex) => {
      const sourcePath = `intentReview.sources[${sourceIndex}]`;
      if (!source || typeof source !== "object") {
        issues.push({ path: sourcePath, message: "Source must be an object." });
        return;
      }
      const citation = source as Record<string, unknown>;
      if (!asString(citation.title)) {
        issues.push({ path: `${sourcePath}.title`, message: "Source title is required." });
      }
      if (!isHttpUrl(asString(citation.url))) {
        issues.push({ path: `${sourcePath}.url`, message: "Source URL must be http or https." });
      }
    });
  }
  return issues;
}
