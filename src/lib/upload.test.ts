import { describe, expect, it } from "vitest";
import { MAX_UPLOAD_BYTES } from "./limits";
import { uploadError, uploadRequestTooLarge } from "./upload";

describe("upload checks", () => {
  it("accepts a 740 MB recording and rejects files over 1 GB", () => {
    const sevenForty = { size: 740 * 1024 * 1024, type: "video/mp4", name: "clip.mp4" } as File;
    const atLimit = { size: MAX_UPLOAD_BYTES, type: "video/mp4", name: "clip.mp4" } as File;
    const tooBig = { size: MAX_UPLOAD_BYTES + 1, type: "video/mp4", name: "clip.mp4" } as File;
    const badType = { size: 12, type: "text/plain", name: "notes.txt" } as File;
    const ok = { size: 12, type: "video/mp4", name: "clip.mp4" } as File;
    expect(uploadError(sevenForty)).toBeNull();
    expect(uploadError(atLimit)).toBeNull();
    expect(uploadError(tooBig)).toMatch(/1 GB/);
    expect(uploadError(badType)).toMatch(/mp4, webm, mov, or mkv/);
    expect(uploadError(ok)).toBeNull();
  });

  it("rejects a request whose Content-Length is over the upload cap", () => {
    const tooBig = new Request("http://localhost/api/jobs", {
      method: "POST",
      headers: { "content-length": String(MAX_UPLOAD_BYTES + 3 * 1024 * 1024) },
    });
    const allowed = new Request("http://localhost/api/jobs", {
      method: "POST",
      headers: { "content-length": String(740 * 1024 * 1024) },
    });
    expect(uploadRequestTooLarge(tooBig)).toBe(true);
    expect(uploadRequestTooLarge(allowed)).toBe(false);
  });
});
