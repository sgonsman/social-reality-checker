import { describe, expect, it } from "vitest";
import { uploadError } from "./upload";

describe("upload checks", () => {
  it("rejects oversized or unsupported recordings", () => {
    const big = { size: 101 * 1024 * 1024, type: "video/mp4", name: "clip.mp4" } as File;
    const badType = { size: 12, type: "text/plain", name: "notes.txt" } as File;
    const ok = { size: 12, type: "video/mp4", name: "clip.mp4" } as File;
    expect(uploadError(big)).toMatch(/100 MB/);
    expect(uploadError(badType)).toMatch(/mp4, webm, mov, or mkv/);
    expect(uploadError(ok)).toBeNull();
  });
});
