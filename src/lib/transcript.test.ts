import { describe, expect, it } from "vitest";
import { combineTranscript } from "./transcript";

describe("combineTranscript", () => {
  it("keeps audio and on-screen text in one labeled transcript", () => {
    const combined = combineTranscript({
      audioText: "The city water supply was poisoned last night.",
      onScreenText: "CITY WATER IS POISONED\nCITY WATER IS POISONED\nBoil notice issued",
    });
    expect(combined.sections.map((section) => section.kind)).toEqual(["audio", "on_screen"]);
    expect(combined.text).toContain("[Audio]");
    expect(combined.text).toContain("[On-screen text]");
    expect(combined.text.match(/CITY WATER IS POISONED/g)?.length).toBe(1);
  });

  it("returns an empty transcript when every source is blank", () => {
    expect(combineTranscript({}).text).toBe("");
  });
});
