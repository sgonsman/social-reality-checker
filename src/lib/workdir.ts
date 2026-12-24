import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export function jobDir(id: string): string {
  return path.join(os.tmpdir(), "social-reality-checker", id);
}

export async function ensureJobDir(id: string): Promise<string> {
  const dir = jobDir(id);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}
