export const MIN_USABLE_TEXT_LENGTH = 40;

export function compactText(text: string | undefined | null): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

export function hasUsableText(text: string | undefined | null): boolean {
  return compactText(text).length >= MIN_USABLE_TEXT_LENGTH;
}

export type MissingVideoDecision =
  | { action: "confirm"; reason: string }
  | { action: "needs_upload"; reason: string };

export function decideMissingVideo(input: {
  pageText?: string;
  fetchFailed?: boolean;
  fetchMessage?: string;
}): MissingVideoDecision {
  if (hasUsableText(input.pageText)) {
    if (input.fetchFailed) {
      const detail = input.fetchMessage?.trim();
      return {
        action: "confirm",
        reason: detail
          ? `${detail} Some page text was still acquired.`
          : "A fetch error happened, but some page text was acquired.",
      };
    }
    return {
      action: "confirm",
      reason: "No video file was found on the public page.",
    };
  }

  if (input.fetchFailed) {
    const detail = input.fetchMessage?.trim() || "The fetch failed and no usable transcript was acquired.";
    return {
      action: "needs_upload",
      reason: /upload a screen recording/i.test(detail)
        ? detail
        : `${detail} Upload a screen recording of the post instead.`,
    };
  }

  return {
    action: "needs_upload",
    reason:
      "The page loaded, but no video or readable post text was available. Upload a screen recording instead.",
  };
}

export function confirmationMessage(reason: string): string {
  return `${reason} Review the transcript that was acquired. Confirm it is OK to use, or upload a screen recording instead.`;
}
