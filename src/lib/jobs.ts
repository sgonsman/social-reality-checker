import fs from "node:fs";
import path from "node:path";
import type { JobRecord } from "./types";
import { jobDir } from "./workdir";

const jobs = new Map<string, JobRecord>();

function jobFile(id: string): string {
  return path.join(jobDir(id), "job.json");
}

function persist(job: JobRecord) {
  const dir = jobDir(job.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(jobFile(job.id), JSON.stringify(job));
}

function load(id: string): JobRecord | undefined {
  try {
    const raw = fs.readFileSync(jobFile(id), "utf8");
    return JSON.parse(raw) as JobRecord;
  } catch {
    return undefined;
  }
}

export function createJob(job: JobRecord): JobRecord {
  jobs.set(job.id, job);
  persist(job);
  return job;
}

export function getJob(id: string): JobRecord | undefined {
  const cached = jobs.get(id);
  if (cached) return cached;
  const stored = load(id);
  if (stored) jobs.set(id, stored);
  return stored;
}

export function updateJob(id: string, patch: Partial<JobRecord>): JobRecord | undefined {
  const current = getJob(id);
  if (!current) return undefined;
  const next = { ...current, ...patch };
  jobs.set(id, next);
  persist(next);
  return next;
}
