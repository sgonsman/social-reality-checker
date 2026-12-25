export type JobStatus =
  | "queued"
  | "running"
  | "needs_upload"
  | "needs_confirmation"
  | "missing_keys"
  | "done"
  | "error";

export type PipelineStepId =
  | "receive"
  | "fetch"
  | "extract"
  | "transcribe"
  | "read_screen"
  | "combine"
  | "split_claims"
  | "research"
  | "review_intent"
  | "report";

export type StepState = "pending" | "active" | "done" | "skipped" | "failed";

export interface PipelineStep {
  id: PipelineStepId;
  label: string;
  state: StepState;
  detail?: string;
}

export type Verdict = "supported" | "contradicted" | "mixed" | "unclear";
export type SourceStance = "mainstream" | "fringe" | "mixed" | "unknown";
export type ThreatAssessment =
  | "real_concern"
  | "exaggerated"
  | "safe_to_ignore"
  | "unclear";
export type Confidence = "low" | "medium" | "high";
export type ContextChange = "yes" | "no" | "unclear";
export type ImpressionSupport = "yes" | "partly" | "no" | "unclear";

export interface SourceCitation {
  title: string;
  url: string;
  snippet: string;
  publisher?: string;
}

export interface ThreatFinding {
  assessment: ThreatAssessment;
  confidence: Confidence;
  explanation: string;
}

export interface IntentReview {
  inferredImpression: string;
  howClaimsCreateImpression: string;
  contextChangesImpression: ContextChange;
  fullerContext: string;
  evidenceSupportsImpression: ImpressionSupport;
  carefulReaderChecks: string[];
  sources: SourceCitation[];
}

export interface ClaimFinding {
  id: string;
  claim: string;
  isThreatClaim: boolean;
  verdict: Verdict;
  explanation: string;
  sources: SourceCitation[];
  sourceStance: SourceStance;
  contradictions: string[];
  persuasionTactics: string[];
  threat?: ThreatFinding;
}

export interface FactCheckReport {
  summary: string;
  overall: Verdict;
  claims: ClaimFinding[];
  intentReview: IntentReview;
  limitations: string[];
}

export interface TranscriptSection {
  kind: "audio" | "on_screen" | "page";
  text: string;
}

export interface CombinedTranscript {
  text: string;
  sections: TranscriptSection[];
}

export interface ApiUsage {
  openai: number;
  tavily: number;
}

export interface ClaimDraft {
  id: string;
  text: string;
  isThreatClaim: boolean;
}

export interface JobRecord {
  id: string;
  createdAt: string;
  updatedAt?: string;
  status: JobStatus;
  inputKind: "url" | "upload";
  sourceLabel: string;
  steps: PipelineStep[];
  message?: string;
  missingKeys?: string[];
  needsUploadReason?: string;
  confirmReason?: string;
  transcript?: CombinedTranscript;
  claims?: ClaimDraft[];
  report?: FactCheckReport;
  error?: string;
  apiUsage?: ApiUsage;
}
