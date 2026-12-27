import { splitSentences } from "./claims";
import { MAX_ADVICE_SEARCHES } from "./limits";
import type { AdviceKind, ClaimDraft, ClaimFinding, SourceCitation } from "./types";

const SOCIAL_ONLY =
  /\b(subscribe|follow me|follow us|like and share|share this|link in bio|comment below|hit the bell)\b/i;

const ACTION_VERB =
  /\b(change|changing|turn(?:ing)? (?:off|on)|disable|disabling|enable|enabling|switch(?:ing)? (?:off|on)|toggle|update|install|uninstall|download|buy|delete|opt(?:ing)? out|stop using|don't use|do not use)\b/i;

const ACTION_OBJECT =
  /\b(settings?|privacy|location|tracking|permissions?|iphone|android|phone|app|account|password|features?)\b/i;

const INSTRUCTION =
  /\b(you (?:need|have|ought) to|you should|you must|need to|have to|should|must|immediately|right away|right now|as soon as)\b/i;

const BELIEF =
  /\b(believe|the truth is|they don'?t want you to know|wake up|fbi|warning|you are being|everyone needs to know)\b/i;

const GENERIC_ADVICE_TERMS = new Set([
  "change",
  "changing",
  "iphone",
  "android",
  "phone",
  "settings",
  "setting",
  "immediately",
  "people",
]);

const STOPWORDS = new Set([
  "about",
  "after",
  "again",
  "being",
  "could",
  "every",
  "from",
  "have",
  "immediately",
  "into",
  "just",
  "need",
  "people",
  "right",
  "should",
  "that",
  "their",
  "them",
  "these",
  "they",
  "this",
  "those",
  "what",
  "when",
  "with",
  "your",
]);

const FUNCTION_WORDS =
  /\b(stores?|collects?|used for|purpose|allows?|prevents?|disable[sd]?|documentation|turns off|limits?|records?|shares? with)\b/i;

const CONSEQUENCE_WORDS =
  /\b(tradeoff|trade-off|privacy|convenience|lose|lost|disable[sd]?|consequence|limits?|turns off|reduces?)\b/i;

export interface DetectedAdvice {
  recommendsActionOrBelief: boolean;
  kind: AdviceKind;
  requestedAction: string;
  statedReason: string;
  keyTerms: string[];
}

export interface AdviceQueryPlan {
  queries: Array<{ id: string; query: string; purpose: "function" | "consequences" }>;
  reusedFunction: boolean;
  reusedConsequences: boolean;
}

function uniqueSentences(transcript: string, claims: ClaimDraft[]): string[] {
  const seen = new Set<string>();
  const sentences: string[] = [];
  for (const text of [...splitSentences(transcript), ...claims.map((claim) => claim.text)]) {
    const cleaned = text.replace(/\s+/g, " ").trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    sentences.push(cleaned);
  }
  return sentences;
}

function isSocialOnly(text: string): boolean {
  return SOCIAL_ONLY.test(text) && !ACTION_OBJECT.test(text) && !ACTION_VERB.test(text);
}

export function isActionRecommendation(text: string): boolean {
  if (isSocialOnly(text)) return false;
  if (ACTION_VERB.test(text) && (ACTION_OBJECT.test(text) || INSTRUCTION.test(text))) return true;
  if (INSTRUCTION.test(text) && ACTION_OBJECT.test(text) && ACTION_VERB.test(text)) return true;
  return false;
}

export function isBeliefRecommendation(text: string): boolean {
  if (isSocialOnly(text)) return false;
  return BELIEF.test(text) || (INSTRUCTION.test(text) && /\b(believe|trust|warning)\b/i.test(text));
}

export function extractKeyTerms(text: string): string[] {
  const terms: string[] = [];
  for (const raw of text.toLowerCase().match(/[a-z0-9][a-z0-9'-]{2,}/g) ?? []) {
    const term = raw.replace(/^'+|'+$/g, "");
    if (term.length < 4 || STOPWORDS.has(term) || terms.includes(term)) continue;
    terms.push(term);
  }
  return terms.slice(0, 8);
}

export function detectRecommendedAdvice(
  transcript: string,
  claims: ClaimDraft[] = [],
): DetectedAdvice {
  const sentences = uniqueSentences(transcript, claims);
  const actionSentences = sentences.filter(isActionRecommendation).slice(0, 2);
  const beliefSentences = sentences.filter(isBeliefRecommendation).slice(0, 2);
  const reasonSentence =
    sentences.find((sentence) =>
      /\b(because|fbi|warning|so that|otherwise|hack|stolen|tracked|privacy)\b/i.test(sentence),
    ) ?? "";

  if (actionSentences.length > 0) {
    const requestedAction = actionSentences.join(" ");
    return {
      recommendsActionOrBelief: true,
      kind: "action",
      requestedAction,
      statedReason: reasonSentence,
      keyTerms: extractKeyTerms(`${requestedAction} ${reasonSentence}`),
    };
  }

  if (beliefSentences.length > 0) {
    const requestedAction = beliefSentences.join(" ");
    return {
      recommendsActionOrBelief: true,
      kind: "belief",
      requestedAction,
      statedReason: reasonSentence,
      keyTerms: extractKeyTerms(`${requestedAction} ${reasonSentence}`),
    };
  }

  return {
    recommendsActionOrBelief: false,
    kind: "none",
    requestedAction: "",
    statedReason: "",
    keyTerms: [],
  };
}

function researchText(findings: ClaimFinding[], extraSources: SourceCitation[] = []): string {
  return [
    ...findings.flatMap((finding) => [
      finding.explanation,
      ...finding.sources.flatMap((source) => [source.title, source.snippet]),
    ]),
    ...extraSources.flatMap((source) => [source.title, source.snippet]),
  ]
    .join(" ")
    .toLowerCase();
}

function mentionsAdvice(text: string, advice: DetectedAdvice): boolean {
  const distinctive = advice.keyTerms.filter((term) => !GENERIC_ADVICE_TERMS.has(term));
  const terms = distinctive.length > 0 ? distinctive : advice.keyTerms;
  if (terms.length === 0) return false;
  const hits = terms.filter((term) => text.includes(term));
  return hits.length >= Math.min(1, terms.length) && (distinctive.length === 0 || hits.length >= 1);
}

export function claimResearchAnswersFunction(
  findings: ClaimFinding[],
  advice: DetectedAdvice,
  extraSources: SourceCitation[] = [],
): boolean {
  if (!advice.recommendsActionOrBelief) return true;
  const text = researchText(findings, extraSources);
  return mentionsAdvice(text, advice) && FUNCTION_WORDS.test(text);
}

export function claimResearchAnswersConsequences(
  findings: ClaimFinding[],
  advice: DetectedAdvice,
  extraSources: SourceCitation[] = [],
): boolean {
  if (!advice.recommendsActionOrBelief) return true;
  const text = researchText(findings, extraSources);
  return mentionsAdvice(text, advice) && CONSEQUENCE_WORDS.test(text);
}

export function buildAdviceQueries(advice: DetectedAdvice): AdviceQueryPlan["queries"] {
  if (!advice.recommendsActionOrBelief || !advice.requestedAction) return [];
  const subject = advice.keyTerms.slice(0, 5).join(" ") || advice.requestedAction;
  const reason = advice.statedReason ? advice.keyTerms.slice(0, 3).join(" ") : "";
  return [
    {
      id: "advice-function",
      query: `${subject} what it does official documentation`.trim(),
      purpose: "function",
    },
    {
      id: "advice-consequences",
      query: `${subject} ${reason} consequences tradeoffs privacy convenience warning`.trim(),
      purpose: "consequences",
    },
  ];
}

export function planAdviceSearches(
  advice: DetectedAdvice,
  findings: ClaimFinding[],
  max = MAX_ADVICE_SEARCHES,
): AdviceQueryPlan {
  const queries = buildAdviceQueries(advice);
  const reusedFunction = claimResearchAnswersFunction(findings, advice);
  const reusedConsequences = claimResearchAnswersConsequences(findings, advice);
  const pending = queries.filter((item) => {
    if (item.purpose === "function") return !reusedFunction;
    return !reusedConsequences;
  });
  return {
    queries: pending.slice(0, Math.max(0, max)),
    reusedFunction,
    reusedConsequences,
  };
}
