import { CURRENT_SOURCE_MONTHS, MAX_TERM_SEARCHES } from "./limits";
import type { ClaimDraft, ClaimFinding, SourceCitation, TermCurrency } from "./types";

const SKIP_ACRONYMS = new Set([
  "THE",
  "AND",
  "FOR",
  "YOU",
  "ARE",
  "NOT",
  "BUT",
  "ALL",
  "ANY",
  "CAN",
  "HAS",
  "HAD",
  "WAS",
  "WERE",
  "THIS",
  "THAT",
  "WITH",
  "FROM",
  "YOUR",
  "THEY",
  "THEM",
  "THEN",
  "THAN",
  "JUST",
  "INTO",
  "OVER",
  "ALSO",
  "ONLY",
  "MORE",
  "MOST",
  "SOME",
  "SUCH",
  "WHEN",
  "WHAT",
  "WHO",
  "HOW",
  "WHY",
  "NOW",
  "NEW",
  "TOP",
  "APP",
  "APPS",
  "IOS",
  "USB",
  "PDF",
  "HTML",
  "HTTP",
  "JSON",
  "URL",
  "WWW",
  "USA",
  "OK",
  "CSS",
  "API",
]);

const TIME_SENSITIVE =
  /\b(warns?|warning|issue|still|current|today|immediately|right away|avoid|outbreak|recall|advisory)\b/i;

const DEFINITION_WORDS =
  /\b(stands for|is a|is an|refers to|means|protocol|standard|feature|setting|messaging|defined as)\b/i;

export interface DetectedTerm {
  term: string;
  timeSensitive: boolean;
}

export interface TermQueryPlan {
  queries: Array<{
    id: string;
    query: string;
    purpose: "definition" | "currency";
    timeRange?: "year";
  }>;
  reusedDefinition: boolean;
  reusedCurrency: boolean;
}

export function extractAcronyms(text: string): string[] {
  const found: string[] = [];
  for (const match of text.match(/\b[A-Z]{2,6}\b/g) ?? []) {
    if (SKIP_ACRONYMS.has(match) || found.includes(match)) continue;
    found.push(match);
  }
  return found;
}

export function detectUnfamiliarTerms(
  transcript: string,
  claims: ClaimDraft[] = [],
  max = 3,
): DetectedTerm[] {
  const claimText = claims.map((claim) => claim.text).join(" ");
  const combined = `${claimText}\n${transcript}`;
  const timeSensitive = TIME_SENSITIVE.test(combined);
  const ranked: string[] = [];
  for (const acronym of [...extractAcronyms(claimText), ...extractAcronyms(transcript)]) {
    if (!ranked.includes(acronym)) ranked.push(acronym);
  }
  return ranked.slice(0, max).map((term) => ({
    term,
    timeSensitive: timeSensitive || TIME_SENSITIVE.test(term),
  }));
}

export function parseSourceDate(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const iso = trimmed.match(/\b(20\d{2}|19\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const year = trimmed.match(/\b(20\d{2}|19\d{2})\b/);
  if (year) return year[1];
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return undefined;
  return new Date(parsed).toISOString().slice(0, 10);
}

export function sourceDate(source: SourceCitation): string | undefined {
  return (
    parseSourceDate(source.publishedDate) ||
    parseSourceDate(source.title) ||
    parseSourceDate(source.snippet) ||
    parseSourceDate(source.url)
  );
}

function dateValue(value: string): number | undefined {
  if (/^\d{4}$/.test(value)) return Date.parse(`${value}-07-01`);
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : parsed;
}

export function newestSourceDate(sources: SourceCitation[]): string | undefined {
  let newest: { label: string; value: number } | undefined;
  for (const source of sources) {
    const label = sourceDate(source);
    if (!label) continue;
    const value = dateValue(label);
    if (value === undefined) continue;
    if (!newest || value > newest.value) newest = { label, value };
  }
  return newest?.label;
}

export function monthsSince(dateLabel: string, now = new Date()): number | undefined {
  const value = dateValue(dateLabel);
  if (value === undefined) return undefined;
  return (now.getTime() - value) / (1000 * 60 * 60 * 24 * 30.4375);
}

export function assessTermCurrency(
  sources: SourceCitation[],
  timeSensitive: boolean,
  now = new Date(),
): { currency: TermCurrency; explanation: string; newestDate?: string } {
  const newest = newestSourceDate(sources);
  if (!newest) {
    return {
      currency: "unclear",
      explanation: timeSensitive
        ? "It is unclear whether this is still current. The sources found in this check have no usable date."
        : "It is unclear from the sources found in this check whether this is still current.",
    };
  }
  const age = monthsSince(newest, now);
  if (age === undefined) {
    return {
      currency: "unclear",
      explanation: `A source date of ${newest} could not be compared with today, so currency is unclear.`,
      newestDate: newest,
    };
  }
  if (age <= CURRENT_SOURCE_MONTHS) {
    return {
      currency: "current",
      explanation: `The newest dated source found in this check is from ${newest}.`,
      newestDate: newest,
    };
  }
  return {
    currency: "dated",
    explanation: `The best dated source found in this check is from ${newest}. No newer evidence was found, so it is unclear whether this is still current.`,
    newestDate: newest,
  };
}

function researchBlob(findings: ClaimFinding[], extraSources: SourceCitation[] = []): string {
  return [
    ...findings.flatMap((finding) => [
      finding.explanation,
      ...finding.sources.flatMap((source) => [source.title, source.snippet, source.publishedDate ?? ""]),
    ]),
    ...extraSources.flatMap((source) => [source.title, source.snippet, source.publishedDate ?? ""]),
  ]
    .join(" ")
    .toLowerCase();
}

export function sourcesExplainTerm(
  term: string,
  findings: ClaimFinding[],
  extraSources: SourceCitation[] = [],
): boolean {
  const blob = researchBlob(findings, extraSources);
  return blob.includes(term.toLowerCase()) && DEFINITION_WORDS.test(blob);
}

export function sourcesEstablishCurrency(
  term: string,
  findings: ClaimFinding[],
  extraSources: SourceCitation[] = [],
  now = new Date(),
): boolean {
  const sources = [...findings.flatMap((finding) => finding.sources), ...extraSources];
  const relevant = sources.filter((source) =>
    `${source.title} ${source.snippet}`.toLowerCase().includes(term.toLowerCase()),
  );
  const assessed = assessTermCurrency(relevant.length > 0 ? relevant : sources, true, now);
  return assessed.currency === "current";
}

export function planTermSearches(
  terms: DetectedTerm[],
  findings: ClaimFinding[],
  extraSources: SourceCitation[] = [],
  max = MAX_TERM_SEARCHES,
  now = new Date(),
): TermQueryPlan {
  if (terms.length === 0) {
    return { queries: [], reusedDefinition: true, reusedCurrency: true };
  }
  const names = terms.map((item) => item.term).join(" ");
  const timeSensitive = terms.some((item) => item.timeSensitive);
  const reusedDefinition = terms.every((item) => sourcesExplainTerm(item.term, findings, extraSources));
  const reusedCurrency =
    !timeSensitive || terms.every((item) => sourcesEstablishCurrency(item.term, findings, extraSources, now));
  const year = String(now.getFullYear());
  const pending: TermQueryPlan["queries"] = [];
  if (!reusedDefinition) {
    pending.push({
      id: "term-definition",
      query: `${names} what it is why it matters`,
      purpose: "definition",
    });
  }
  if (!reusedCurrency) {
    pending.push({
      id: "term-currency",
      query: `${names} current status ${year} still an issue`,
      purpose: "currency",
      timeRange: "year",
    });
  }
  return {
    queries: pending.slice(0, Math.max(0, max)),
    reusedDefinition,
    reusedCurrency,
  };
}
