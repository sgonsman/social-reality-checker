import { describe, expect, it } from "vitest";
import { redactSecrets, shortErrorBody, shortText } from "./log";

describe("log helpers", () => {
  it("redacts keys and bearer tokens from log text", () => {
    const redacted = redactSecrets(
      'Authorization Bearer sk-abc123XYZ failed tvly-secret-key api_key=tvly-secret-key',
    );
    expect(redacted).not.toMatch(/sk-abc123XYZ/);
    expect(redacted).not.toMatch(/tvly-secret-key/);
    expect(redacted).toContain("[redacted]");
  });

  it("keeps claim text short and collapses whitespace", () => {
    expect(shortText("  The city   water was poisoned.  ")).toBe("The city water was poisoned.");
    expect(shortText("a".repeat(100)).endsWith("…")).toBe(true);
    expect(shortText("a".repeat(100)).length).toBe(80);
  });

  it("shortens and redacts error bodies", () => {
    const body = shortErrorBody(`{"error":"bad key sk-live-secret ${"x".repeat(300)}"}`);
    expect(body).not.toContain("sk-live-secret");
    expect(body.length).toBeLessThanOrEqual(200);
  });
});
