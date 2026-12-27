import { describe, expect, it } from "vitest";
import { collectOnScreenText, combineTranscript } from "./transcript";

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

  it("keeps later on-screen lines that OCR actually returned", () => {
    const onScreen = collectOnScreenText([
      "5 SATANIC TECH BRANDS\nIN YOUR HOME",
      "HERE IS WHAT IT ACTUALLY SAID,",
      "SENT TO A THIRD PARTY.",
      "YOUR ENEMY THE DEVIL\nPROWLS AROUND LIKE",
    ]);
    const combined = combineTranscript({
      audioText: "Tonight we are counting down five tech brands.",
      onScreenText: onScreen,
    });
    expect(combined.text).toContain("[On-screen text]");
    expect(combined.text).toContain("5 SATANIC TECH BRANDS");
    expect(combined.text).toContain("SENT TO A THIRD PARTY.");
    expect(combined.text).toContain("YOUR ENEMY THE DEVIL");
    expect(combined.text).toContain("PROWLS AROUND LIKE");
  });

  it("keeps later caption lines that OCR returned and does not invent missing words", () => {
    const onScreen = collectOnScreenText([
      "TONIGHT WE ARE COUNTING DOWN FIVE TECH",
      "NUMBER 4\nVIZIO\n11 MILLION TVS TRACKED.",
      "YOUR ENEMY THE DEVIL\nPROWLS AROUND LIKE",
    ]);
    expect(onScreen).toContain("TONIGHT WE ARE COUNTING DOWN FIVE TECH");
    expect(onScreen).toContain("VIZIO");
    expect(onScreen).toContain("YOUR ENEMY THE DEVIL");
    expect(onScreen).not.toContain("BRANDS IN YOUR HOME");
  });
});
