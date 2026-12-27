"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import type { RequiredKey } from "@/lib/env";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL, uploadTooLargeMessage } from "@/lib/limits";
import { shortReportView } from "@/lib/report";
import type {
  BroaderContext,
  ContextChange,
  FactCheckReport,
  FactIntentGap,
  ImpressionSupport,
  JobRecord,
  ReasonUrgencySupport,
  SourceCitation,
  TermCurrency,
  TranscriptSection,
  Verdict,
} from "@/lib/types";

const VERDICT_LABEL: Record<Verdict, string> = {
  supported: "Supported",
  contradicted: "Contradicted",
  mixed: "Mixed",
  unclear: "Unclear",
};

const THREAT_LABEL = {
  real_concern: "Real concern",
  exaggerated: "Exaggerated",
  safe_to_ignore: "Safe to ignore",
  unclear: "Unclear",
} as const;

const CONTEXT_CHANGE_LABEL: Record<ContextChange, string> = {
  yes: "Yes, fuller context changes the impression",
  no: "No, fuller context does not change the impression",
  unclear: "Unclear whether fuller context changes the impression",
};

const IMPRESSION_SUPPORT_LABEL: Record<ImpressionSupport, string> = {
  yes: "The evidence supports this impression",
  partly: "The evidence partly supports this impression",
  no: "The evidence does not support this impression",
  unclear: "It is unclear whether the evidence supports this impression",
};

const GAP_LABEL: Record<FactIntentGap, string> = {
  gap: "The facts and the takeaway do not match",
  aligned: "The facts and the takeaway line up",
  unclear: "Unclear whether the facts establish the takeaway",
};

const REASON_URGENCY_LABEL: Record<ReasonUrgencySupport, string> = {
  supported: "Supported",
  partly: "Partly supported",
  unsupported: "Unsupported",
  unclear: "Unclear",
};

const CURRENCY_LABEL: Record<TermCurrency, string> = {
  current: "Still current",
  dated: "Best source is dated",
  unclear: "Unclear whether this is still current",
};

function SourceList({ sources }: { sources: SourceCitation[] }) {
  if (sources.length === 0) return <p className="mt-1 text-stone-600">No public source was attached.</p>;
  return (
    <ul className="mt-2 space-y-2">
      {sources.map((source) => (
        <li key={source.url}>
          <a className="text-accent underline" href={source.url} target="_blank" rel="noreferrer">
            {source.title}
          </a>
          {source.publishedDate ? (
            <p className="text-sm text-stone-600">Dated {source.publishedDate}</p>
          ) : null}
          {source.snippet ? <p className="text-sm text-stone-600">{source.snippet}</p> : null}
        </li>
      ))}
    </ul>
  );
}

const CONTEXT_HEADINGS: Array<{ key: keyof BroaderContext; label: string }> = [
  { key: "subjectResponse", label: "How the subject addressed it" },
  { key: "howCommon", label: "How common this kind of issue is" },
  { key: "ordinaryFailure", label: "Whether this looks like an ordinary failure" },
  { key: "concealmentHistory", label: "Whether there is a history of hiding problems" },
];

function sectionHeading(kind: TranscriptSection["kind"]): string {
  if (kind === "audio") return "Audio";
  if (kind === "on_screen") return "On-screen text";
  return "Page text";
}

function recordingSizeError(file: File | null): string {
  if (!file) return "Choose a screen recording to upload.";
  if (file.size > MAX_UPLOAD_BYTES) return uploadTooLargeMessage();
  return "";
}

function compactProgress(steps: JobRecord["steps"]) {
  const total = Math.max(steps.length, 1);
  const finished = steps.filter(
    (step) => step.state === "done" || step.state === "skipped" || step.state === "failed",
  ).length;
  const current =
    steps.find((step) => step.state === "active") ??
    steps.find((step) => step.state === "failed") ??
    [...steps].reverse().find((step) => step.state === "done" || step.state === "skipped") ??
    steps[0];
  const currentIndex = current ? steps.findIndex((step) => step.id === current.id) + 1 : 0;
  return {
    total,
    finished,
    percent: Math.round((finished / total) * 100),
    current,
    currentIndex,
  };
}

function CompactTranscript({
  transcript,
  emptyLabel,
}: {
  transcript?: JobRecord["transcript"];
  emptyLabel: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const text = transcript?.text?.trim() || "";
  const canExpand = text.length > 220;

  return (
    <div>
      <div
        className={`mt-3 rounded-xl border border-line bg-white p-3 ${
          expanded ? "" : "max-h-36 overflow-auto"
        }`}
      >
        {transcript?.sections?.length ? (
          <div className="space-y-3">
            {transcript.sections.map((section) => (
              <div key={section.kind}>
                <h3 className="text-sm font-semibold uppercase tracking-wide text-stone-500">
                  {sectionHeading(section.kind)}
                </h3>
                <pre className="mt-1 whitespace-pre-wrap font-sans text-base leading-7 text-stone-800">
                  {section.text}
                </pre>
              </div>
            ))}
          </div>
        ) : (
          <pre className="whitespace-pre-wrap font-sans text-base leading-7 text-stone-800">
            {text || emptyLabel}
          </pre>
        )}
      </div>
      {canExpand && (
        <button
          type="button"
          className="mt-2 text-sm font-medium text-accent underline"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "Show less transcript" : "Show full transcript"}
        </button>
      )}
    </div>
  );
}

function verdictClass(verdict: Verdict): string {
  if (verdict === "supported") return "bg-emerald-100 text-emerald-950";
  if (verdict === "contradicted") return "bg-rose-100 text-rose-950";
  if (verdict === "mixed") return "bg-amber-100 text-amber-950";
  return "bg-stone-200 text-stone-800";
}

export function CheckerApp({
  requiredKeys,
  missingKeyNames,
}: {
  requiredKeys: RequiredKey[];
  missingKeyNames: string[];
}) {
  const [mode, setMode] = useState<"url" | "upload">("url");
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [job, setJob] = useState<JobRecord | null>(null);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [confirmFile, setConfirmFile] = useState<File | null>(null);

  const busy = submitting || job?.status === "queued" || job?.status === "running";

  useEffect(() => {
    if (!job || (job.status !== "queued" && job.status !== "running")) return;
    const jobId = job.id;
    const timer = window.setInterval(async () => {
      const response = await fetch(`/api/jobs/${jobId}`);
      if (!response.ok) return;
      const next = (await response.json()) as JobRecord;
      setJob(next);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [job]);

  async function confirmTranscript() {
    if (!job) return;
    setError("");
    setSubmitting(true);
    try {
      const response = await fetch(`/api/jobs/${job.id}/confirm`, { method: "POST" });
      const body = await response.json();
      if (!response.ok) {
        setError(body.error || "The transcript could not be confirmed.");
        return;
      }
      setJob(body as JobRecord);
    } catch {
      setError("The local app did not respond.");
    } finally {
      setSubmitting(false);
    }
  }

  async function uploadRecordingForJob() {
    if (!job) return;
    const sizeError = recordingSizeError(confirmFile);
    if (sizeError) {
      setError(sizeError);
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      const form = new FormData();
      form.set("video", confirmFile as File);
      const response = await fetch(`/api/jobs/${job.id}/recording`, { method: "POST", body: form });
      const body = await response.json();
      if (!response.ok) {
        setError(body.error || "The screen recording could not be started.");
        return;
      }
      setConfirmFile(null);
      setJob(body as JobRecord);
    } catch {
      setError("The local app did not respond.");
    } finally {
      setSubmitting(false);
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setJob(null);
    const form = new FormData();
    if (mode === "url") {
      if (!url.trim()) {
        setError("Paste a post URL, or switch to upload.");
        return;
      }
      form.set("url", url.trim());
    } else {
      const sizeError = recordingSizeError(file);
      if (sizeError) {
        setError(sizeError);
        return;
      }
      form.set("video", file as File);
    }
    setSubmitting(true);
    try {
      const response = await fetch("/api/jobs", { method: "POST", body: form });
      const body = await response.json();
      if (!response.ok) {
        setError(body.error || "The request could not be started.");
        return;
      }
      setJob(body as JobRecord);
      if ((body as JobRecord).status === "needs_upload") setMode("upload");
    } catch {
      setError("The local app did not respond.");
    } finally {
      setSubmitting(false);
    }
  }

  const report = job?.report;

  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col gap-8 px-5 py-10">
      <header className="space-y-3">
        <p className="text-sm uppercase tracking-[0.2em] text-accent">Local Phase 1</p>
        <h1 className="font-display text-4xl leading-tight md:text-5xl">Social Reality Checker</h1>
        <p className="max-w-2xl text-lg text-stone-700">
          Paste a public post URL, or upload a screen recording if the site will not allow a normal fetch.
          If the video is missing, the app shows the acquired transcript and waits for you to confirm it or upload a recording.
        </p>
      </header>

      {missingKeyNames.length > 0 && (
        <section className="rounded-2xl border border-amber-300 bg-amber-50 p-5">
          <h2 className="font-display text-xl">Missing API keys</h2>
          <p className="mt-2 text-stone-700">
            The app can start, but a fact-check needs every key below. Copy <code>.env.example</code> to{" "}
            <code>.env.local</code>, add the values, and restart.
          </p>
          <ul className="mt-3 list-disc space-y-1 pl-5">
            {requiredKeys.map((key) => (
              <li key={key.name}>
                <strong>{key.name}</strong>
                {missingKeyNames.includes(key.name) ? " — missing. " : " — present. "}
                {key.purpose}
              </li>
            ))}
          </ul>
        </section>
      )}

      <form onSubmit={onSubmit} className="rounded-2xl border border-line bg-card p-5 shadow-sm">
        <div className="mb-4 flex gap-2">
          <button
            type="button"
            className={`rounded-full px-4 py-2 text-sm ${mode === "url" ? "bg-ink text-paper" : "bg-stone-200"}`}
            onClick={() => {
              setMode("url");
              setError("");
            }}
          >
            Post URL
          </button>
          <button
            type="button"
            className={`rounded-full px-4 py-2 text-sm ${mode === "upload" ? "bg-ink text-paper" : "bg-stone-200"}`}
            onClick={() => {
              setMode("upload");
              setError("");
            }}
          >
            Screen recording
          </button>
        </div>

        {mode === "url" ? (
          <label className="block space-y-2">
            <span className="text-sm font-medium">Public post URL</span>
            <input
              value={url}
              onChange={(event) => {
                setUrl(event.target.value);
                setError("");
              }}
              placeholder="https://"
              className="w-full rounded-xl border border-line bg-white px-4 py-3 outline-none ring-accent focus:ring-2"
            />
          </label>
        ) : (
          <label className="block space-y-2">
            <span className="text-sm font-medium">Screen recording</span>
            <input
              type="file"
              accept="video/mp4,video/webm,video/quicktime,video/x-matroska,.mp4,.webm,.mov,.mkv"
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                setError("");
              }}
              className="block w-full text-sm"
            />
            <span className="block text-sm text-stone-600">
              mp4, webm, mov, or mkv. Up to {MAX_UPLOAD_LABEL}. Use this when a site blocks automated fetch.
            </span>
          </label>
        )}

        <button
          type="submit"
          disabled={busy}
          className="mt-5 rounded-full bg-accent px-5 py-3 text-white disabled:opacity-60"
        >
          {busy ? "Working…" : "Check this post"}
        </button>
        {error && <p className="mt-3 text-rose-800">{error}</p>}
      </form>

      {job?.status === "needs_confirmation" && (
        <section className="rounded-2xl border border-amber-300 bg-amber-50 p-5">
          <h2 className="font-display text-2xl">Confirm the acquired transcript</h2>
          <p className="mt-2 text-stone-700">
            {job.confirmReason || job.message}
          </p>
          <CompactTranscript
            transcript={job.transcript}
            emptyLabel="No transcript text was stored."
          />
          {error && <p className="mt-3 text-rose-800">{error}</p>}
          <div className="mt-5 flex flex-col gap-4">
            <button
              type="button"
              disabled={busy}
              className="w-fit rounded-full bg-accent px-5 py-3 text-white disabled:opacity-60"
              onClick={() => {
                void confirmTranscript();
              }}
            >
              This transcript is OK, continue
            </button>
            <div className="rounded-xl border border-line bg-white p-4">
              <p className="text-sm font-medium">Or upload a screen recording instead</p>
              <input
                type="file"
                accept="video/mp4,video/webm,video/quicktime,video/x-matroska,.mp4,.webm,.mov,.mkv"
                onChange={(event) => {
                  setConfirmFile(event.target.files?.[0] ?? null);
                  setError("");
                }}
                className="mt-3 block w-full text-sm"
              />
              <p className="mt-2 text-sm text-stone-600">mp4, webm, mov, or mkv. Up to {MAX_UPLOAD_LABEL}.</p>
              <button
                type="button"
                disabled={busy}
                className="mt-4 rounded-full bg-ink px-4 py-2 text-paper disabled:opacity-60"
                onClick={() => {
                  void uploadRecordingForJob();
                }}
              >
                Use this screen recording
              </button>
            </div>
          </div>
        </section>
      )}

      {job?.status === "needs_upload" && (
        <section className="rounded-2xl border border-line bg-card p-5">
          <h2 className="font-display text-2xl">Upload a screen recording</h2>
          <p className="mt-2 text-stone-700">
            {job.needsUploadReason} This app does not bypass login walls, CAPTCHAs, or bot protection.
            Record the post on your screen, then upload that file.
          </p>
          <button
            type="button"
            className="mt-4 rounded-full bg-ink px-4 py-2 text-paper"
            onClick={() => {
              setMode("upload");
              setError("");
            }}
          >
            Switch to upload
          </button>
        </section>
      )}

      {job && (
        <section className="rounded-2xl border border-line bg-card px-4 py-3">
          {(() => {
            const progress = compactProgress(job.steps);
            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-xl">Progress</h2>
                  <span className="truncate text-sm text-stone-600">{job.sourceLabel}</span>
                </div>
                <div
                  className="mt-2 h-2 overflow-hidden rounded-full bg-stone-200"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progress.percent}
                  aria-label="Fact-check progress"
                >
                  <div
                    className="h-full rounded-full bg-accent transition-[width]"
                    style={{ width: `${progress.percent}%` }}
                  />
                </div>
                <p className="mt-2 text-sm text-stone-800">
                  {progress.current
                    ? `Step ${progress.currentIndex} of ${progress.total}: ${progress.current.label}`
                    : "Waiting to start."}
                  {progress.current?.detail ? ` — ${progress.current.detail}` : ""}
                </p>
                {job.message && <p className="mt-1 text-sm text-stone-600">{job.message}</p>}
                {job.error && <p className="mt-1 text-sm text-rose-800">{job.error}</p>}
                {job.apiUsage && (
                  <p className="mt-1 text-sm text-stone-600">
                    API calls this job: OpenAI {job.apiUsage.openai}, Tavily {job.apiUsage.tavily}.
                    {job.apiUsage.tokens && job.apiUsage.tokens.calls > 0
                      ? ` OpenAI tokens: ${job.apiUsage.tokens.total}${
                          job.apiUsage.tokens.missingUsage > 0
                            ? ` (${job.apiUsage.tokens.missingUsage} call${
                                job.apiUsage.tokens.missingUsage === 1 ? "" : "s"
                              } had no usage)`
                            : ""
                        }.`
                      : ""}
                  </p>
                )}
              </>
            );
          })()}
        </section>
      )}

      {job?.transcript && job.status !== "needs_confirmation" && (
        <section className="rounded-2xl border border-line bg-card p-5">
          <h2 className="font-display text-2xl">Transcript</h2>
          <CompactTranscript transcript={job.transcript} emptyLabel="No transcript text was stored." />
        </section>
      )}

      {report && <ReportView report={report} />}
    </main>
  );
}

function ReportView({ report }: { report: FactCheckReport }) {
  const [expanded, setExpanded] = useState(false);
  const short = useMemo(() => shortReportView(report), [report]);
  const threatClaims = useMemo(
    () => report.claims.filter((claim) => claim.threat),
    [report.claims],
  );

  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-line bg-card p-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-display text-2xl">Report</h2>
          <span className={`rounded-full px-3 py-1 text-sm ${verdictClass(short.overall)}`}>
            {VERDICT_LABEL[short.overall]}
          </span>
        </div>
        <h3 className="mt-5 text-sm font-semibold uppercase tracking-wide text-stone-500">Overall reading</h3>
        <p className="mt-1 text-lg leading-8">{short.summary}</p>
        <h3 className="mt-5 text-sm font-semibold uppercase tracking-wide text-stone-500">
          Fact versus intent
        </h3>
        <p className="mt-1 font-medium text-stone-800">{GAP_LABEL[short.factIntentGap]}</p>
        <p className="mt-1 leading-7 text-stone-800">{short.factIntentGapExplanation}</p>
        <p className="mt-2 leading-7 text-stone-700">
          The post asks the reader to believe: {short.asksReaderToBelieve}
        </p>
        <h3 className="mt-5 text-sm font-semibold uppercase tracking-wide text-stone-500">
          Recommended action or belief
        </h3>
        {short.adviceReview.recommendsActionOrBelief ? (
          <>
            <p className="mt-1 leading-7 text-stone-800">
              The post asks the reader to: {short.adviceReview.requestedAction}
            </p>
            <p className="mt-1 leading-7 text-stone-800">
              What that does: {short.adviceReview.whatItDoes}
            </p>
            <p className="mt-1 leading-7 text-stone-800">
              Stated reason and urgency: {REASON_URGENCY_LABEL[short.adviceReview.reasonAndUrgency]}.{" "}
              {short.adviceReview.reasonAndUrgencyExplanation}
            </p>
            <p className="mt-1 leading-7 text-stone-800">
              If you follow or believe it: {short.adviceReview.consequences}
            </p>
          </>
        ) : (
          <p className="mt-1 leading-7 text-stone-800">{short.adviceReview.shortSummary}</p>
        )}
        <h3 className="mt-5 text-sm font-semibold uppercase tracking-wide text-stone-500">
          Terms, warnings, and whether they are current
        </h3>
        {short.termReview.terms.length === 0 ? (
          <p className="mt-1 leading-7 text-stone-800">{short.termReview.shortSummary}</p>
        ) : (
          <dl className="mt-2 space-y-3">
            {short.termReview.terms.map((item) => (
              <div key={item.term}>
                <dt className="font-medium text-stone-800">{item.term}</dt>
                <dd className="mt-1 leading-7 text-stone-800">What it is: {item.whatItIs}</dd>
                <dd className="leading-7 text-stone-800">Why it matters: {item.whyItMatters}</dd>
                <dd className="leading-7 text-stone-800">
                  {CURRENCY_LABEL[item.currency]}. {item.currencyExplanation}
                </dd>
              </div>
            ))}
          </dl>
        )}
        <h3 className="mt-5 text-sm font-semibold uppercase tracking-wide text-stone-500">Broader context</h3>
        <dl className="mt-2 space-y-3">
          {CONTEXT_HEADINGS.map((item) => (
            <div key={item.key}>
              <dt className="text-sm font-medium text-stone-700">{item.label}</dt>
              <dd className="mt-1 leading-7 text-stone-800">{short.broaderContext[item.key].reading}</dd>
            </div>
          ))}
        </dl>
        <h3 className="mt-5 text-sm font-semibold uppercase tracking-wide text-stone-500">Main claims</h3>
        {short.claims.length === 0 ? (
          <p className="mt-1 text-stone-600">No distinct claims were found in the transcript.</p>
        ) : (
          <ul className="mt-2 space-y-3">
            {short.claims.map((claim) => (
              <li
                key={claim.id}
                className="grid grid-cols-[8.5rem_minmax(0,1fr)] items-start gap-x-3"
              >
                <span
                  className={`justify-self-start whitespace-nowrap rounded-full px-3 py-1 text-sm ${verdictClass(claim.verdict)}`}
                >
                  {VERDICT_LABEL[claim.verdict]}
                </span>
                <span className="min-w-0 leading-7 text-stone-800">
                  {claim.claim}
                  <span className="mt-1 block text-sm leading-6 text-stone-600">{claim.explanation}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        <button
          type="button"
          className="mt-5 rounded-full bg-ink px-4 py-2 text-paper"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "Hide full report" : "Show full report"}
        </button>
      </div>

      {expanded && (
        <>
          <div className="rounded-2xl border border-line bg-card p-5">
            <h2 className="font-display text-2xl">What this post asks the reader to believe</h2>
            <p className="mt-2 text-sm text-stone-600">
              This reading is separate from whether each claim is supported, contradicted, mixed, or unclear.
            </p>
            <h3 className="mt-4 text-sm font-semibold uppercase tracking-wide text-stone-500">Inferred impression</h3>
            <p className="mt-1 leading-7 text-stone-800">{report.intentReview.inferredImpression}</p>
            <h3 className="mt-4 text-sm font-semibold uppercase tracking-wide text-stone-500">
              How the claims create that impression
            </h3>
            <p className="mt-1 leading-7 text-stone-800">{report.intentReview.howClaimsCreateImpression}</p>
            <h3 className="mt-4 text-sm font-semibold uppercase tracking-wide text-stone-500">Fuller context</h3>
            <p className="mt-1 font-medium text-stone-800">
              {CONTEXT_CHANGE_LABEL[report.intentReview.contextChangesImpression]}
            </p>
            <p className="mt-1 leading-7 text-stone-800">{report.intentReview.fullerContext}</p>
            <p className="mt-3 leading-7 text-stone-800">
              {IMPRESSION_SUPPORT_LABEL[report.intentReview.evidenceSupportsImpression]}
            </p>
            <h3 className="mt-4 text-sm font-semibold uppercase tracking-wide text-stone-500">
              What a careful reader should still check
            </h3>
            <ul className="mt-1 list-disc pl-5">
              {report.intentReview.carefulReaderChecks.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            {report.intentReview.sources.length > 0 && (
              <div className="mt-4">
                <h3 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Context sources</h3>
                <SourceList sources={report.intentReview.sources} />
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-line bg-card p-5">
            <h2 className="font-display text-2xl">Terms, warnings, and whether they are current</h2>
            <p className="mt-2 text-sm text-stone-600">
              This reading explains terms, warnings, products, or issues the post relies on, and whether the
              cited sources are recent enough to treat the issue as current.
            </p>
            {report.termReview.terms.length === 0 ? (
              <p className="mt-3 leading-7 text-stone-800">{report.termReview.shortSummary}</p>
            ) : (
              report.termReview.terms.map((item) => (
                <div key={item.term} className="mt-4">
                  <h3 className="font-display text-xl">{item.term}</h3>
                  <p className="mt-1 leading-7 text-stone-800">What it is: {item.whatItIs}</p>
                  <p className="mt-1 leading-7 text-stone-800">Why it matters: {item.whyItMatters}</p>
                  <p className="mt-1 leading-7 text-stone-800">
                    {CURRENCY_LABEL[item.currency]}. {item.currencyExplanation}
                  </p>
                  {item.sources.length > 0 && (
                    <div className="mt-3">
                      <h4 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Sources</h4>
                      <SourceList sources={item.sources} />
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          <div className="rounded-2xl border border-line bg-card p-5">
            <h2 className="font-display text-2xl">Recommended action or belief</h2>
            <p className="mt-2 text-sm text-stone-600">
              This reading covers what the post asks the reader to do or believe, what that actually does,
              whether the stated reason and urgency hold, and what changes if the reader follows it.
            </p>
            <h3 className="mt-4 text-sm font-semibold uppercase tracking-wide text-stone-500">
              What the post asks
            </h3>
            <p className="mt-1 leading-7 text-stone-800">{report.adviceReview.requestedAction}</p>
            <h3 className="mt-4 text-sm font-semibold uppercase tracking-wide text-stone-500">
              What the recommended settings, products, or claims do
            </h3>
            <p className="mt-1 leading-7 text-stone-800">{report.adviceReview.whatItDoes}</p>
            <h3 className="mt-4 text-sm font-semibold uppercase tracking-wide text-stone-500">
              Stated reason and urgency
            </h3>
            <p className="mt-1 font-medium text-stone-800">
              {REASON_URGENCY_LABEL[report.adviceReview.reasonAndUrgency]}
            </p>
            <p className="mt-1 leading-7 text-stone-800">{report.adviceReview.reasonAndUrgencyExplanation}</p>
            <h3 className="mt-4 text-sm font-semibold uppercase tracking-wide text-stone-500">
              What changes if the reader follows or believes it
            </h3>
            <p className="mt-1 leading-7 text-stone-800">{report.adviceReview.consequences}</p>
            {report.adviceReview.sources.length > 0 && (
              <div className="mt-4">
                <h3 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Advice sources</h3>
                <SourceList sources={report.adviceReview.sources} />
              </div>
            )}
          </div>

          {report.claims.map((claim) => (
            <article key={claim.id} className="rounded-2xl border border-line bg-card p-5">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full px-3 py-1 text-sm ${verdictClass(claim.verdict)}`}>
                  {VERDICT_LABEL[claim.verdict]}
                </span>
                <span className="text-sm text-stone-600">Sources look {claim.sourceStance}</span>
              </div>
              <h3 className="mt-3 font-display text-xl">{claim.claim}</h3>
              <p className="mt-2 leading-7 text-stone-800">{claim.explanation}</p>

              {claim.contradictions.length > 0 && (
                <div className="mt-3">
                  <h4 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Contradictions</h4>
                  <ul className="mt-1 list-disc pl-5">
                    {claim.contradictions.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              {claim.persuasionTactics.length > 0 && (
                <p className="mt-3 text-sm text-stone-700">
                  Persuasion tactics shown by the evidence: {claim.persuasionTactics.join(", ")}.
                </p>
              )}

              {claim.threat && (
                <div className="mt-4 rounded-xl bg-stone-100 p-4">
                  <h4 className="font-semibold">
                    Threat reading: {THREAT_LABEL[claim.threat.assessment]} ({claim.threat.confidence} confidence)
                  </h4>
                  <p className="mt-1 text-stone-800">{claim.threat.explanation}</p>
                </div>
              )}

              <div className="mt-4">
                <h4 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Sources</h4>
                <SourceList sources={claim.sources} />
              </div>
            </article>
          ))}

          {threatClaims.length === 0 && (
            <p className="text-sm text-stone-600">No claim in this post was treated as a threat claim.</p>
          )}

          {report.limitations.length > 0 && (
            <div className="rounded-2xl border border-line bg-card p-5">
              <h3 className="font-display text-xl">Limits of this check</h3>
              <ul className="mt-2 list-disc pl-5">
                {report.limitations.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
