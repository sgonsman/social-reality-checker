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
});
