import { describe, expect, it } from "vitest";
import { chunkFrames, textFromOcrJson } from "./openai";

describe("batched on-screen text reading", () => {
  it("groups frames so one vision request can read several images", () => {
    expect(chunkFrames(["a", "b", "c", "d", "e"], 4)).toEqual([["a", "b", "c", "d"], ["e"]]);
  });

  it("keeps the OCR text returned for each frame and does not invent missing lines", () => {
    expect(
      textFromOcrJson(
        JSON.stringify({
          frames: [
            { index: 1, text: "SENT TO A THIRD PARTY." },
            { index: 2, text: "" },
            { index: 3, text: "YOUR ENEMY THE DEVIL" },
          ],
        }),
        3,
      ),
    ).toEqual(["SENT TO A THIRD PARTY.", "", "YOUR ENEMY THE DEVIL"]);
  });

  it("keeps later-batch OCR when the model uses filename numbers or zero-based indexes", () => {
    expect(
      textFromOcrJson(
        JSON.stringify({
          frames: [
            { index: 5, text: "NUMBER 4" },
            { index: 6, text: "VIZIO" },
            { index: 7, text: "11 MILLION TVS TRACKED." },
            { index: 8, text: "HE SWITCHED IT OFF." },
          ],
        }),
        4,
      ),
    ).toEqual(["NUMBER 4", "VIZIO", "11 MILLION TVS TRACKED.", "HE SWITCHED IT OFF."]);
    expect(
      textFromOcrJson(
        "```json\n" +
          JSON.stringify({
            frames: [
              { index: 0, text: "5 SATANIC TECH BRANDS" },
              { index: 1, text: "IN YOUR HOME" },
            ],
          }) +
          "\n```",
        2,
      ),
    ).toEqual(["5 SATANIC TECH BRANDS", "IN YOUR HOME"]);
  });
});
