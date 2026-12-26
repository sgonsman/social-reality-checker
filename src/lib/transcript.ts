import type { CombinedTranscript, TranscriptSection } from "./types";

function cleanBlock(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function uniqueLines(text: string): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const line of cleanBlock(text).split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (lines.length && lines[lines.length - 1] !== "") lines.push("");
      continue;
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(trimmed);
  }
  return lines.join("\n").trim();
}

/** Keep every distinct on-screen line that OCR actually returned. */
export function collectOnScreenText(chunks: string[]): string {
  return uniqueLines(
    chunks
      .map((chunk) => chunk.replace(/\r\n/g, "\n").trim())
      .filter(Boolean)
      .join("\n"),
  );
}

export function combineTranscript(input: {
  audioText?: string;
  onScreenText?: string;
  pageText?: string;
}): CombinedTranscript {
  const sections: TranscriptSection[] = [];
  const audio = cleanBlock(input.audioText ?? "");
  const onScreen = collectOnScreenText([input.onScreenText ?? ""]);
  const page = cleanBlock(input.pageText ?? "");

  if (audio) sections.push({ kind: "audio", text: audio });
  if (onScreen) sections.push({ kind: "on_screen", text: onScreen });
  if (page && page !== audio && page !== onScreen) sections.push({ kind: "page", text: page });

  const text = sections
    .map((section) => {
      const heading =
        section.kind === "audio"
          ? "[Audio]"
          : section.kind === "on_screen"
            ? "[On-screen text]"
            : "[Page text]";
      return `${heading}\n${section.text}`;
    })
    .join("\n\n");

  return { text, sections };
}
