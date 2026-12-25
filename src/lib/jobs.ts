import fs from "node:fs";
import path from "node:path";
import type { JobRecord } from "./types";
import { jobDir } from "./workdir";

const jobs = new Map<string, JobRecord>();

function jobFile(id: string): string {
  return path.join(jobDir(id), "job.json");
}

function stamp(job: JobRecord): JobRecord {
  return { ...job, updatedAt: new Date().toISOString() };
}

function persist(job: JobRecord) {
  const dir = jobDir(job.id);
  fs.mkdirSync(dir, { recursive: true });
  const target = jobFile(job.id);
  const temp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(job));
  fs.renameSync(temp, target);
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
  const next = stamp(job);
  jobs.set(next.id, next);
  persist(next);
  return next;
}

export function getJob(id: string): JobRecord | undefined {
  // Next.js can keep a separate in-memory Map per route module. Always prefer
  // the persisted job.json so a status read sees pipeline writes.
  const stored = load(id);
  if (stored) {
    jobs.set(id, stored);
    return stored;
  }
  return jobs.get(id);
}

export function updateJob(id: string, patch: Partial<JobRecord>): JobRecord | undefined {
  const current = getJob(id);
  if (!current) return undefined;
  const next = stamp({ ...current, ...patch });
  jobs.set(id, next);
  persist(next);
  return next;
}
