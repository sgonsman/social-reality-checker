const SECRET_PATTERNS = [
  /Bearer\s+\S+/gi,
  /\bsk-[A-Za-z0-9_-]+/g,
  /\btvly-[A-Za-z0-9_-]+/g,
  /api[_-]?key["']?\s*[:=]\s*["']?[^"',\s]+/gi,
];

export function redactSecrets(text: string): string {
  return SECRET_PATTERNS.reduce((value, pattern) => value.replace(pattern, "[redacted]"), text);
}

export function shortText(text: string, max = 80): string {
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact.length <= max) return compact;
  return `${compact.slice(0, Math.max(0, max - 1))}…`;
}

export function shortErrorBody(text: string, max = 200): string {
  return shortText(redactSecrets(text), max);
}

function line(jobId: string, message: string): string {
  return `[job ${jobId}] ${message}`;
}

export function logJob(jobId: string, message: string): void {
  console.info(line(jobId, message));
}

export function logJobError(jobId: string, message: string): void {
  console.error(line(jobId, redactSecrets(message)));
}

export function logStep(
  jobId: string,
  step: string,
  event: "start" | "finish" | "skipped" | "failed",
  detail?: string,
): void {
  const suffix = detail ? ` ${shortText(detail, 160)}` : "";
  const message = `step ${event} ${step}${suffix}`;
  if (event === "failed") logJobError(jobId, message);
  else logJob(jobId, message);
}
