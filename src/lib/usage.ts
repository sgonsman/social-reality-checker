import { logJob } from "./log";
import type { ApiUsage } from "./types";

const usage = new Map<string, ApiUsage>();

function current(jobId: string): ApiUsage {
  const existing = usage.get(jobId);
  if (existing) return existing;
  const created = { openai: 0, tavily: 0 };
  usage.set(jobId, created);
  return created;
}

export function resetApiUsage(jobId: string): ApiUsage {
  const created = { openai: 0, tavily: 0 };
  usage.set(jobId, created);
  return created;
}

export function countOpenAI(jobId: string): void {
  current(jobId).openai += 1;
}

export function countTavily(jobId: string): void {
  current(jobId).tavily += 1;
}

export function getApiUsage(jobId: string): ApiUsage {
  return { ...current(jobId) };
}

export function logApiUsage(jobId: string): ApiUsage {
  const totals = getApiUsage(jobId);
  logJob(jobId, `api usage openai=${totals.openai} tavily=${totals.tavily}`);
  return totals;
}
