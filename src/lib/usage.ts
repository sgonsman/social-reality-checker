import { logJob } from "./log";
import type { ApiUsage, OpenAITokenTotals, OpenAITokenUsage } from "./types";

export type OpenAITokenStep =
  | "transcription"
  | "frame OCR"
  | "claim split"
  | "research"
  | "intent"
  | "advice"
  | "terms"
  | "report"
  | "other";

const STEP_ORDER: OpenAITokenStep[] = [
  "transcription",
  "frame OCR",
  "claim split",
  "research",
  "intent",
  "advice",
  "terms",
  "report",
  "other",
];

const PURPOSE_STEPS: Record<string, OpenAITokenStep> = {
  transcribe: "transcription",
  "read frame": "frame OCR",
  "split claims": "claim split",
  "research claim": "research",
  "review intent": "intent",
  "review advice": "advice",
  "review terms": "terms",
  "write report": "report",
};

interface StoredUsage {
  openai: number;
  tavily: number;
  tokens: OpenAITokenTotals;
}

const usage = new Map<string, StoredUsage>();

function emptyTokens(): OpenAITokenTotals {
  return {
    prompt: 0,
    completion: 0,
    total: 0,
    calls: 0,
    missingUsage: 0,
    steps: {},
  };
}

function emptyStep(): OpenAITokenUsage {
  return { prompt: 0, completion: 0, total: 0, calls: 0, missingUsage: 0 };
}

function current(jobId: string): StoredUsage {
  const existing = usage.get(jobId);
  if (existing) return existing;
  const created = { openai: 0, tavily: 0, tokens: emptyTokens() };
  usage.set(jobId, created);
  return created;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function stepForOpenAIPurpose(purpose: string): OpenAITokenStep {
  return PURPOSE_STEPS[purpose] ?? "other";
}

export function readOpenAIUsage(payload: unknown): OpenAITokenUsage | null {
  if (!payload || typeof payload !== "object") return null;
  const usageValue = (payload as { usage?: unknown }).usage;
  if (!usageValue || typeof usageValue !== "object") return null;
  const record = usageValue as Record<string, unknown>;
  if (record.type === "duration") return null;

  const prompt = finiteNumber(record.prompt_tokens) ?? finiteNumber(record.input_tokens);
  const completion = finiteNumber(record.completion_tokens) ?? finiteNumber(record.output_tokens);
  const reportedTotal = finiteNumber(record.total_tokens);
  if (prompt === null && completion === null && reportedTotal === null) return null;

  const promptTokens = prompt ?? 0;
  const completionTokens = completion ?? 0;
  return {
    prompt: promptTokens,
    completion: completionTokens,
    total: reportedTotal ?? promptTokens + completionTokens,
    calls: 1,
    missingUsage: 0,
  };
}

function copyTokens(tokens: OpenAITokenTotals): OpenAITokenTotals {
  return {
    prompt: tokens.prompt,
    completion: tokens.completion,
    total: tokens.total,
    calls: tokens.calls,
    missingUsage: tokens.missingUsage,
    steps: Object.fromEntries(
      Object.entries(tokens.steps).map(([step, totals]) => [step, { ...totals }]),
    ),
  };
}

function formatTokenCounts(totals: OpenAITokenUsage): string {
  const missing = totals.missingUsage > 0 ? ` missing_usage=${totals.missingUsage}` : "";
  return `prompt=${totals.prompt} completion=${totals.completion} total=${totals.total} calls=${totals.calls}${missing}`;
}

export function resetApiUsage(jobId: string): ApiUsage {
  const created = { openai: 0, tavily: 0, tokens: emptyTokens() };
  usage.set(jobId, created);
  return getApiUsage(jobId);
}

export function countOpenAI(jobId: string): void {
  current(jobId).openai += 1;
}

export function countTavily(jobId: string): void {
  current(jobId).tavily += 1;
}

export function recordOpenAITokens(jobId: string, purpose: string, payload: unknown): void {
  const parsed = readOpenAIUsage(payload);
  const step = stepForOpenAIPurpose(purpose);
  const stored = current(jobId);
  const stepTotals = stored.tokens.steps[step] ?? emptyStep();

  stored.tokens.calls += 1;
  stepTotals.calls += 1;

  if (!parsed) {
    stored.tokens.missingUsage += 1;
    stepTotals.missingUsage += 1;
    stored.tokens.steps[step] = stepTotals;
    logJob(jobId, `openai tokens purpose=${purpose} step=${step} usage=none`);
    return;
  }

  stored.tokens.prompt += parsed.prompt;
  stored.tokens.completion += parsed.completion;
  stored.tokens.total += parsed.total;
  stepTotals.prompt += parsed.prompt;
  stepTotals.completion += parsed.completion;
  stepTotals.total += parsed.total;
  stored.tokens.steps[step] = stepTotals;
  logJob(
    jobId,
    `openai tokens purpose=${purpose} step=${step} prompt=${parsed.prompt} completion=${parsed.completion} total=${parsed.total}`,
  );
}

export function getApiUsage(jobId: string): ApiUsage {
  const stored = current(jobId);
  return {
    openai: stored.openai,
    tavily: stored.tavily,
    tokens: copyTokens(stored.tokens),
  };
}

export function logApiUsage(jobId: string): ApiUsage {
  const totals = getApiUsage(jobId);
  const tokens = totals.tokens ?? emptyTokens();
  logJob(jobId, `api usage openai=${totals.openai} tavily=${totals.tavily}`);
  logJob(jobId, `openai tokens job ${formatTokenCounts(tokens)}`);
  for (const step of STEP_ORDER) {
    const stepTotals = tokens.steps[step];
    if (!stepTotals || stepTotals.calls === 0) continue;
    logJob(jobId, `openai tokens step=${step} ${formatTokenCounts(stepTotals)}`);
  }
  return totals;
}
