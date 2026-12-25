/** Maximum screen-recording upload accepted by the app. */
export const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024;

export const MAX_UPLOAD_LABEL = "1 GB";

/** Leave room under the speech-to-text API's 25 MB file cap. */
export const TRANSCRIBE_MAX_BYTES = 24 * 1024 * 1024;

/** Keep each transcription request short enough for the API timeout. */
export const TRANSCRIBE_MAX_CHUNK_SECONDS = 10 * 60;

/** Sample on-screen text across the whole recording, with a hard cap. */
export const MAX_OCR_FRAMES = 16;

/** How many frames to send in one vision request. */
export const OCR_BATCH_SIZE = 4;

/** Research the main claims so a long video does not explode search and model calls. */
export const MAX_RESEARCH_CLAIMS = 8;

/** Keep claim, intent, and report prompts from resending a full long transcript. */
export const MAX_PROMPT_TRANSCRIPT_CHARS = 2800;

/** Source snippets in model prompts only need enough text to judge the hit. */
export const MAX_SOURCE_SNIPPET_CHARS = 180;

/** Cap cited sources sent back into later model prompts. */
export const MAX_PROMPT_SOURCES = 10;

export function uploadTooLargeMessage(): string {
  return `The recording is larger than ${MAX_UPLOAD_LABEL}.`;
}
