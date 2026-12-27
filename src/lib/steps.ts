import type { PipelineStep, PipelineStepId, StepState } from "./types";

export const STEP_LABELS: Record<PipelineStepId, string> = {
  receive: "Receive the post or recording",
  fetch: "Fetch the public page or video",
  extract: "Extract audio and frames",
  transcribe: "Transcribe the audio",
  read_screen: "Read on-screen text",
  combine: "Combine the transcript",
  split_claims: "Split the transcript into claims",
  research: "Research each claim, recommended action, and unfamiliar term",
  review_intent: "Review what the post asks the reader to believe",
  report: "Write the report",
};

export function initialSteps(inputKind: "url" | "upload"): PipelineStep[] {
  const ids: PipelineStepId[] = [
    "receive",
    ...(inputKind === "url" ? (["fetch"] as PipelineStepId[]) : []),
    "extract",
    "transcribe",
    "read_screen",
    "combine",
    "split_claims",
    "research",
    "review_intent",
    "report",
  ];
  return ids.map((id) => ({
    id,
    label: STEP_LABELS[id],
    state: "pending" as StepState,
  }));
}

export function setStep(
  steps: PipelineStep[],
  id: PipelineStepId,
  state: StepState,
  detail?: string,
): PipelineStep[] {
  return steps.map((step) =>
    step.id === id ? { ...step, state, detail: detail ?? step.detail } : step,
  );
}
