/** Maximum screen-recording upload accepted by the app. */
export const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024;

export const MAX_UPLOAD_LABEL = "1 GB";

/** Leave room under the speech-to-text API's 25 MB file cap. */
export const TRANSCRIBE_MAX_BYTES = 24 * 1024 * 1024;

/** Keep each transcription request short enough for the API timeout. */
export const TRANSCRIBE_MAX_CHUNK_SECONDS = 10 * 60;

export function uploadTooLargeMessage(): string {
  return `The recording is larger than ${MAX_UPLOAD_LABEL}.`;
}
