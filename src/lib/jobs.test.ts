import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createJob, getJob } from "./jobs";
import { initialSteps } from "./steps";
import { jobDir } from "./workdir";
import type { JobRecord } from "./types";

function makeJob(id: string): JobRecord {
  return createJob({
    id,
    createdAt: new Date().toISOString(),
    status: "running",
    inputKind: "url",
    sourceLabel: "https://social.example/post/1",
    steps: initialSteps("url"),
    message: "Fetching the public page or video.",
  });
}

describe("job status reads", () => {
  it("returns a pipeline update written after the job was first cached", () => {
    const id = `cache-refresh-${Date.now()}`;
    makeJob(id);

    const cached = getJob(id);
    expect(cached?.status).toBe("running");
    expect(cached?.transcript).toBeUndefined();

    const persistedPath = path.join(jobDir(id), "job.json");
    const persisted = JSON.parse(fs.readFileSync(persistedPath, "utf8")) as JobRecord;
    const pipelineUpdate: JobRecord = {
      ...persisted,
      status: "needs_confirmation",
      updatedAt: new Date(Date.now() + 1000).toISOString(),
      message: "Review the transcript that was acquired.",
      confirmReason: "No video file was found on the public page.",
      transcript: {
        text: "[Page text]\nOfficials issued a boil notice after a pipe failure at the city reservoir.",
        sections: [
          {
            kind: "page",
            text: "Officials issued a boil notice after a pipe failure at the city reservoir.",
          },
        ],
      },
    };
    fs.writeFileSync(persistedPath, JSON.stringify(pipelineUpdate));

    const latest = getJob(id);
    expect(latest?.status).toBe("needs_confirmation");
    expect(latest?.transcript?.text).toContain("boil notice");
    expect(latest?.confirmReason).toMatch(/no video file was found/i);
  });
});
