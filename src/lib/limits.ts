/** Maximum screen-recording upload accepted by the app. */
export const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024;

export const MAX_UPLOAD_LABEL = "1 GB";

/** Leave room under the speech-to-text API's 25 MB file cap. */
export const TRANSCRIBE_MAX_BYTES = 24 * 1024 * 1024;

/** Keep each transcription request short enough for the API timeout. */
export const TRANSCRIBE_MAX_CHUNK_SECONDS = 10 * 60;

/** Keep on-screen frames when captions or title cards change, with a hard cap. */
export const MAX_OCR_FRAMES = 48;

/** Local 1 fps scan of a recording before caption-change selection. */
export const MAX_OCR_CANDIDATE_FRAMES = 600;

/** How many frames to send in one vision request. */
export const OCR_BATCH_SIZE = 4;

/**
 * Shrink frames before vision upload. 512px wide keeps phone captions readable
 * while matching the size low-detail vision already uses internally.
 */
export const OCR_FRAME_MAX_WIDTH = 512;

/** Fixed-cost vision detail. OpenAI accepts low, high, and auto for gpt-4o-mini. */
export const FRAME_VISION_DETAIL = "low" as const;

/** Mean pixel change in the caption strip that counts as a new on-screen line. */
export const CAPTION_BAND_CHANGE = 18;

/** Mean pixel change in the title-card band that counts as a new overlay. */
export const TITLE_BAND_CHANGE = 15;

/** Research the main claims so a long video does not explode search and model calls. */
export const MAX_RESEARCH_CLAIMS = 8;

/** Extra searches for a recommended action and its consequences. Never an open-ended pass. */
export const MAX_ADVICE_SEARCHES = 2;

/** Extra searches for unfamiliar terms, warnings, and whether an issue is still current. */
export const MAX_TERM_SEARCHES = 2;

/** A source older than this many months is treated as dated for a time-sensitive claim. */
export const CURRENT_SOURCE_MONTHS = 18;

/** Keep claim, intent, and report prompts from resending a full long transcript. */
export const MAX_PROMPT_TRANSCRIPT_CHARS = 3600;

/** Source snippets in model prompts only need enough text to judge the hit. */
export const MAX_SOURCE_SNIPPET_CHARS = 180;

/** Cap cited sources sent back into later model prompts. */
export const MAX_PROMPT_SOURCES = 10;

export function uploadTooLargeMessage(): string {
  return `The recording is larger than ${MAX_UPLOAD_LABEL}.`;
}
