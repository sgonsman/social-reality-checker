import fs from "node:fs/promises";
import path from "node:path";
import { detectRecommendedAdvice, planAdviceSearches } from "./advice";
import { claimsFromModelJson, limitClaims, mergeThinClaims, splitClaims } from "./claims";
import { detectUnfamiliarTerms, planTermSearches } from "./terms";
import { confirmationMessage, decideMissingVideo, hasUsableText } from "./confirm";
import { missingKeyNames } from "./env";
import { fetchPost, NeedsUploadError } from "./fetch-post";
import { getJob, updateJob } from "./jobs";
import { logJob, logJobError, logStep } from "./log";
import { assertFfmpeg, extractFrames, extensionFor, prepareAudioForTranscription } from "./media";
import { completeJson, readFramesText, transcribeAudioFiles } from "./openai";
import {
  compactClaimFindings,
  compactCombinedTranscript,
  compactSources,
  mergeAdviceSources,
  mergeClaimSources,
  normalizeAdviceReview,
  normalizeClaimFinding,
  normalizeIntentReview,
  normalizeReport,
  normalizeSources,
  normalizeTermReview,
  validateReport,
} from "./report";
import { searchClaim } from "./search";
import { setStep, STEP_LABELS } from "./steps";
import { collectOnScreenText, combineTranscript } from "./transcript";
import type {
  ClaimDraft,
  ClaimFinding,
  CombinedTranscript,
  JobRecord,
  JobStatus,
  PipelineStepId,
  SourceCitation,
} from "./types";
import { logApiUsage, resetApiUsage } from "./usage";
import { ensureJobDir } from "./workdir";

const CLAIM_SYSTEM = `You split a social-media transcript into distinct factual claims.
Return JSON: {"claims":[{"text":"...","isThreatClaim":false}]}
Rules:
- Keep each claim as one checkable statement with enough substance to research.
- Combine step-by-step navigation, such as "go to Apps" then "go to Safari", into the setting or action those steps support.
- Merge duplicate or near-duplicate lines from audio and on-screen text.
- Drop greetings, slogans, labels, calls to subscribe, thin fragments, and pure opinion with no factual content.
- Mark isThreatClaim true only when the claim asserts danger, harm, attack, contamination, or a similar threat.
- Do not invent claims that are not in the transcript.`;

const RESEARCH_SYSTEM = `You are a careful, unbiased fact-checker.
Use only the supplied sources. Do not invent URLs.
Return JSON with:
{"findings":[{"id":"claim-1","claim":"string","isThreatClaim":false,"verdict":"supported"|"contradicted"|"mixed"|"unclear","explanation":"plain language","sources":[{"title":"","url":"","snippet":""}],"sourceStance":"mainstream"|"fringe"|"mixed"|"unknown","contradictions":[],"persuasionTactics":[],"threat":{"assessment":"real_concern"|"exaggerated"|"safe_to_ignore"|"unclear","confidence":"low"|"medium"|"high","explanation":"..."}}]}
Rules:
- Return one finding for each supplied claim id.
- Cite only URLs from that claim's supplied sources.
- Name a persuasion tactic only when the transcript and sources show it. Allowed tactics: fear, outrage, missing context, fake authority, false urgency, cherry-picking, scapegoating, us versus them.
- If sources are thin or off-topic, verdict must be unclear.
- Include threat only when isThreatClaim is true. Threat assessment is separate from whether the wording is accurate.
- If a source is dated, mention the date. Do not treat an old warning or article as current without newer evidence.
- Stay neutral. Do not scold the viewer.`;

const INTENT_SYSTEM = `You review what a social-media post asks the reader to believe.
This reading is separate from whether each claim is true, false, mixed, or unclear.
Supported facts can still be used to imply a broader conclusion the facts do not establish.
Return JSON:
{
  "inferredImpression": "the belief or picture the post is trying to leave, inferred from wording, selection, and framing",
  "howClaimsCreateImpression": "how the claims, clip, captions, or wording create that impression, even when some facts are accurate or partly accurate",
  "contextChangesImpression": "yes" | "no" | "unclear",
  "fullerContext": "whether fuller remarks, the original setting, or omitted surrounding facts change that impression, and how",
  "evidenceSupportsImpression": "yes" | "partly" | "no" | "unclear",
  "factIntentGap": "gap" | "aligned" | "unclear",
  "factIntentGapExplanation": "plain language: whether the straight facts establish the takeaway, and if not, what the gap is",
  "broaderContext": {
    "subjectResponse": {"status":"found"|"unclear","reading":"how the company or subject addressed the issue"},
    "howCommon": {"status":"found"|"unclear","reading":"how common this kind of issue is"},
    "ordinaryFailure": {"status":"found"|"unclear","reading":"whether this looks like an ordinary software or operational failure"},
    "concealmentHistory": {"status":"found"|"unclear","reading":"whether the sources show a history of hiding problems"}
  },
  "carefulReaderChecks": ["what a careful reader should still check"],
  "sources": [{"title":"", "url":"", "snippet":""}]
}
Rules:
- Infer the impression from the way the post is made. Do not invent a hidden motive.
- An accurate quote or partly accurate claim can still create a different impression than the fuller remarks.
- If the claims can be supported while the post still asks the reader to believe something larger, set factIntentGap to gap and say what the facts do and do not establish.
- Set factIntentGap to aligned only when the supplied evidence supports both the claims and the takeaway.
- If the sources do not settle the gap, use unclear.
- For each broaderContext point, use only the supplied sources and claim findings. If those sources do not answer the question, set status to unclear and say it is unclear. Do not invent a company response, a prevalence figure, an ordinary-failure finding, or a history of concealment.
- Use the supplied sources and claim findings to say whether the evidence supports that impression.
- Cite only URLs from the supplied sources.
- Stay unbiased. Describe the inferred meaning. Do not scold the speaker or the viewer.
- Do not treat the claim-by-claim verdicts as a substitute for this review.`;

const ADVICE_SYSTEM = `You review a recommended action or belief from a social-media post.
This reading is separate from whether each quoted claim is true, and separate from the post's broader takeaway.
Return JSON:
{
  "recommendsActionOrBelief": true,
  "kind": "action" | "belief" | "none",
  "requestedAction": "what the post wants the reader to do or believe",
  "whatItDoes": "what the recommended settings, products, or claims actually do, from the supplied sources",
  "reasonAndUrgency": "supported" | "partly" | "unsupported" | "unclear",
  "reasonAndUrgencyExplanation": "whether the stated reason and urgency are supported, with the source basis",
  "consequences": "what changes for the reader if they follow the advice or believe it, including tradeoffs such as privacy, convenience, or lost features",
  "shortSummary": "four short sentences covering the request, what it does, the reason and urgency, and the consequences",
  "sources": [{"title":"", "url":"", "snippet":""}]
}
Rules:
- Use only the supplied transcript, claim findings, and sources. Do not invent URLs.
- Do not invent an official warning, a named agency's advice, or a setting's effect.
- If the sources do not show what a setting, product, or claim does, say it is unclear.
- If the sources do not support the stated reason or urgency, use unsupported or unclear. Do not fill gaps with a guessed warning.
- Stay unbiased. Describe effects and tradeoffs. Do not tell the reader to follow or reject the advice.
- If a cited warning or article is old, say the date and whether newer evidence was found.
- Cite only URLs from the supplied sources.`;

const TERM_SYSTEM = `You explain terms, warnings, products, or issues that a social-media post relies on and a reader may not know.
Return JSON:
{
  "terms": [{
    "term": "the term or issue",
    "whatItIs": "plain language: what it is, from the supplied sources",
    "whyItMatters": "why it matters in this post, from the supplied sources",
    "currency": "current" | "dated" | "unclear",
    "currencyExplanation": "whether it is still current, with the source date when the claim is time-sensitive",
    "sources": [{"title":"", "url":"", "snippet":"", "publishedDate":""}]
  }],
  "shortSummary": "short first-screen explanation of each term",
  "sources": [{"title":"", "url":"", "snippet":"", "publishedDate":""}]
}
Rules:
- Use only the supplied sources. Do not invent URLs, definitions, warnings, or dates.
- If the sources do not say what a term is or why it matters, say it is unclear.
- When a warning or issue is time-sensitive, use recent sources if they were supplied.
- If the best source is old, give the date and say whether newer evidence was found.
- If currency cannot be established, set currency to unclear.
- Stay unbiased. Do not tell the reader what to do.
- Cite only URLs from the supplied sources.`;

const REPORT_SYSTEM = `You write a short unbiased summary of a claim-by-claim fact check.
Return JSON: {"summary":"...","overall":"supported"|"contradicted"|"mixed"|"unclear","limitations":["..."]}
Do not add new claims. Mention uncertainty. Do not use sensational language.
The overall verdict is about the claims, not about the separate review of what the post asks the reader to believe.
If the claims are supported, the summary can say that without treating the post's broader takeaway as proven.`;

const STEP_MESSAGES: Record<PipelineStepId, string> = {
  receive: "Receiving the post or recording.",
  fetch: "Fetching the public page or video.",
  extract: "Extracting audio and frames.",
  transcribe: "Transcribing the audio.",
  read_screen: "Reading on-screen text.",
  combine: "Combining the transcript.",
  split_claims: "Splitting the transcript into claims.",
  research: "Researching each claim.",
  review_intent: "Reviewing what the post asks the reader to believe, and any recommended action.",
  report: "Writing the report.",
};

function patchSteps(
  job: JobRecord,
  id: PipelineStepId,
  state: JobRecord["steps"][number]["state"],
  detail?: string,
  message?: string,
) {
  const steps = setStep(job.steps, id, state, detail);
  return updateJob(job.id, { steps, ...(message ? { message } : {}) }) ?? { ...job, steps, message: message ?? job.message };
}

function beginStep(job: JobRecord, id: PipelineStepId): JobRecord {
  logStep(job.id, id, "start", STEP_LABELS[id]);
  return patchSteps(job, id, "active", undefined, STEP_MESSAGES[id]);
}

function finishStep(job: JobRecord, id: PipelineStepId, detail?: string): JobRecord {
  logStep(job.id, id, "finish", detail);
  return patchSteps(job, id, "done", detail);
}

function skipStep(job: JobRecord, id: PipelineStepId, detail: string): JobRecord {
  logStep(job.id, id, "skipped", detail);
  return patchSteps(job, id, "skipped", detail);
}

function failStep(job: JobRecord, id: PipelineStepId, detail: string): JobRecord {
  logStep(job.id, id, "failed", detail);
  return patchSteps(job, id, "failed", detail);
}

function endJob(
  jobId: string,
  status: Extract<JobStatus, "done" | "error" | "missing_keys" | "needs_upload" | "needs_confirmation">,
) {
  const apiUsage = logApiUsage(jobId);
  updateJob(jobId, { apiUsage });
  logJob(jobId, `job ended status=${status}`);
}

function markMissingKeys(jobId: string, job: JobRecord) {
  const missing = missingKeyNames();
  updateJob(jobId, {
    status: "missing_keys",
    missingKeys: missing,
    message: `Local steps finished where they could. Add these environment variables, then restart the app: ${missing.join(", ")}.`,
    steps: getJob(jobId)?.steps ?? job.steps,
  });
  endJob(jobId, "missing_keys");
}

function resetStepsAfterFetch(job: JobRecord): JobRecord["steps"] {
  return job.steps.map((step) => {
    if (step.id === "receive") return step;
    if (step.id === "fetch") {
      return { ...step, state: "done" as const, detail: "Using the uploaded screen recording." };
    }
    return { ...step, state: "pending" as const, detail: undefined };
  });
}

async function saveBytes(filePath: string, bytes: Buffer) {
  await fs.writeFile(filePath, bytes);
}

async function readScreenText(framePaths: string[], jobId: string): Promise<string> {
  const chunks = await readFramesText(framePaths, jobId);
  return collectOnScreenText(chunks);
}

function findingFromBatch(raw: unknown, claimId: string): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const record = raw as Record<string, unknown>;
  if (Array.isArray(record.findings)) {
    const match = record.findings.find(
      (item) => item && typeof item === "object" && (item as { id?: unknown }).id === claimId,
    );
    if (match) return match;
  }
  return raw;
}

async function researchClaims(claims: ClaimDraft[], jobId: string): Promise<ClaimFinding[]> {
  const prepared: Array<{
    claim: ClaimDraft;
    sources: SourceCitation[];
    searchError: string;
  }> = [];

  for (const claim of claims) {
    let sources: SourceCitation[] = [];
    let searchError = "";
    try {
      sources = normalizeSources(await searchClaim(claim.text, { jobId, claimId: claim.id }));
    } catch (error) {
      searchError = error instanceof Error ? error.message : "Search failed.";
    }
    prepared.push({ claim, sources, searchError });
  }

  const findings: ClaimFinding[] = [];
  const needsModel = prepared.filter((item) => item.sources.length > 0);
  let batchRaw: unknown = {};
  if (needsModel.length > 0) {
    try {
      batchRaw = await completeJson(
        RESEARCH_SYSTEM,
        JSON.stringify({
          claims: needsModel.map((item) => ({
            id: item.claim.id,
            claim: item.claim.text,
            isThreatClaim: item.claim.isThreatClaim,
            sources: compactSources(item.sources),
          })),
        }),
        { jobId, purpose: "research claim", detail: `claims=${needsModel.length}` },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Claim research model call failed.";
      logJobError(jobId, `batched claim research failed: ${message}`);
      batchRaw = {};
    }
  }

  for (const item of prepared) {
    if (item.sources.length === 0) {
      findings.push(
        normalizeClaimFinding(
          item.claim,
          {
            verdict: "unclear",
            explanation: item.searchError
              ? `Public search did not return usable sources (${item.searchError}).`
              : "Public search did not return sources for this claim.",
            sources: [],
            sourceStance: "unknown",
            isThreatClaim: item.claim.isThreatClaim,
          },
          [],
        ),
      );
      continue;
    }
    findings.push(
      normalizeClaimFinding(item.claim, findingFromBatch(batchRaw, item.claim.id), item.sources),
    );
  }
  return findings;
}

function failPipeline(jobId: string, error: unknown) {
  const message = error instanceof Error ? error.message : "The fact-check failed.";
  logJobError(jobId, `pipeline failure: ${message}`);
  const current = getJob(jobId);
  const active = current?.steps.find((step) => step.state === "active");
  if (active) logStep(jobId, active.id, "failed", message);
  updateJob(jobId, {
    status: "error",
    error: message,
    message,
    steps: active && current ? setStep(current.steps, active.id, "failed", message) : current?.steps,
  });
  endJob(jobId, "error");
}

async function finishFromTranscript(job: JobRecord, transcript: CombinedTranscript): Promise<void> {
  const jobId = job.id;
  job = beginStep(job, "split_claims");
  let claims = splitClaims(transcript.text);
  const promptTranscript = compactCombinedTranscript(transcript);
  try {
    const modelClaims = await completeJson(CLAIM_SYSTEM, promptTranscript, {
      jobId,
      purpose: "split claims",
    });
    claims = claimsFromModelJson(modelClaims, transcript.text);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Claim split model call failed.";
    logJobError(jobId, `split claims fell back to the local splitter: ${message}`);
    claims = splitClaims(transcript.text);
  }
  if (claims.length === 0) {
    claims = splitClaims(transcript.text);
  }
  claims = mergeThinClaims(claims);
  const foundCount = claims.length;
  claims = limitClaims(claims);
  job = updateJob(jobId, { claims }) ?? job;
  job = finishStep(
    job,
    "split_claims",
    foundCount === claims.length
      ? `${claims.length} claim${claims.length === 1 ? "" : "s"} found.`
      : `${foundCount} claims found. Checking the main ${claims.length}.`,
  );

  job = beginStep(job, "research");
  const findings = await researchClaims(claims, jobId);
  const detectedAdvice = detectRecommendedAdvice(transcript.text, claims);
  const advicePlan = planAdviceSearches(detectedAdvice, findings);
  const adviceSources: SourceCitation[] = [];
  for (const item of advicePlan.queries) {
    try {
      adviceSources.push(
        ...normalizeSources(
          await searchClaim(item.query, { jobId, claimId: item.id }, { timeRange: "year" }),
        ),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Advice search failed.";
      logJobError(jobId, `advice search ${item.id} failed: ${message}`);
    }
  }
  const detectedTerms = detectUnfamiliarTerms(transcript.text, claims);
  const termPlan = planTermSearches(detectedTerms, findings, adviceSources);
  const termSources: SourceCitation[] = [];
  for (const item of termPlan.queries) {
    try {
      termSources.push(
        ...normalizeSources(
          await searchClaim(
            item.query,
            { jobId, claimId: item.id },
            item.timeRange ? { timeRange: item.timeRange } : {},
          ),
        ),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Term search failed.";
      logJobError(jobId, `term search ${item.id} failed: ${message}`);
    }
  }
  const reused = [
    detectedAdvice.recommendsActionOrBelief && advicePlan.reusedFunction ? "what the advice does" : "",
    detectedAdvice.recommendsActionOrBelief && advicePlan.reusedConsequences ? "consequences" : "",
    detectedTerms.length > 0 && termPlan.reusedDefinition ? "what a term is" : "",
    detectedTerms.length > 0 && termPlan.reusedCurrency ? "whether an issue is current" : "",
  ].filter(Boolean);
  job = finishStep(
    job,
    "research",
    `Checked ${findings.length} of ${claims.length}.${
      detectedAdvice.recommendsActionOrBelief ? ` Advice searches: ${advicePlan.queries.length}.` : ""
    }${detectedTerms.length > 0 ? ` Term searches: ${termPlan.queries.length}.` : ""}${
      reused.length ? ` Reused earlier research for ${reused.join(" and ")}.` : ""
    }`,
  );

  job = beginStep(job, "review_intent");
  const uniqueIntentSources = compactSources(mergeClaimSources(findings));
  let intentRaw: unknown = {};
  try {
    intentRaw = await completeJson(
      INTENT_SYSTEM,
      JSON.stringify({
        task: "intent-review",
        transcript: promptTranscript,
        claims: compactClaimFindings(findings),
        sources: uniqueIntentSources,
      }),
      { jobId, purpose: "review intent" },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Intent review model call failed.";
    logJobError(jobId, `intent review fell back to a local reading: ${message}`);
    intentRaw = {};
  }
  const intentReview = normalizeIntentReview(
    intentRaw && typeof intentRaw === "object"
      ? { ...(intentRaw as Record<string, unknown>), sources: mergeClaimSources(findings) }
      : { sources: mergeClaimSources(findings) },
    findings,
  );
  const mergedAdviceSources = mergeAdviceSources(findings, adviceSources);
  let adviceRaw: unknown = {};
  if (detectedAdvice.recommendsActionOrBelief) {
    try {
      adviceRaw = await completeJson(
        ADVICE_SYSTEM,
        JSON.stringify({
          task: "advice-review",
          transcript: promptTranscript,
          recommended: {
            kind: detectedAdvice.kind,
            requestedAction: detectedAdvice.requestedAction,
            statedReason: detectedAdvice.statedReason,
          },
          claims: compactClaimFindings(findings),
          sources: compactSources(mergedAdviceSources),
        }),
        { jobId, purpose: "review advice" },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Advice review model call failed.";
      logJobError(jobId, `advice review fell back to a local reading: ${message}`);
      adviceRaw = {};
    }
  }
  const adviceReview = normalizeAdviceReview(
    adviceRaw && typeof adviceRaw === "object"
      ? { ...(adviceRaw as Record<string, unknown>), sources: mergedAdviceSources }
      : { sources: mergedAdviceSources },
    findings,
    mergedAdviceSources,
    detectedAdvice,
  );
  const mergedTermSources = mergeAdviceSources(findings, [...adviceSources, ...termSources]);
  let termRaw: unknown = {};
  if (detectedTerms.length > 0) {
    try {
      termRaw = await completeJson(
        TERM_SYSTEM,
        JSON.stringify({
          task: "term-review",
          transcript: promptTranscript,
          terms: detectedTerms,
          claims: compactClaimFindings(findings),
          sources: compactSources(mergedTermSources),
        }),
        { jobId, purpose: "review terms" },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Term review model call failed.";
      logJobError(jobId, `term review fell back to a local reading: ${message}`);
      termRaw = {};
    }
  }
  const termReview = normalizeTermReview(
    termRaw && typeof termRaw === "object"
      ? { ...(termRaw as Record<string, unknown>), sources: mergedTermSources }
      : { sources: mergedTermSources },
    findings,
    mergedTermSources,
    detectedTerms,
  );
  job = finishStep(job, "review_intent");

  job = beginStep(job, "report");
  const limitations = [
    "This is a local check of public sources found at run time. It is not a complete archive search.",
    "A screen recording can miss comments, later edits, or context outside the frame.",
    "The claim verdicts and the review of what the post asks the reader to believe are separate readings.",
    "The review of a recommended action or belief uses public sources found at run time. Missing sources are reported as unclear.",
    "Term and currency readings use public sources found at run time. If a source is old or undated, the report says so or marks currency unclear.",
  ];
  if (foundCount > claims.length) {
    limitations.push(
      `The transcript had ${foundCount} claims. This report checks the main ${claims.length}, keeping threat claims first.`,
    );
  }
  let reportRaw: unknown = {};
  try {
    reportRaw = await completeJson(
      REPORT_SYSTEM,
      JSON.stringify({
        claims: compactClaimFindings(findings),
        intent: {
          inferredImpression: intentReview.inferredImpression,
          evidenceSupportsImpression: intentReview.evidenceSupportsImpression,
          factIntentGap: intentReview.factIntentGap,
          factIntentGapExplanation: intentReview.factIntentGapExplanation,
        },
        advice: {
          recommendsActionOrBelief: adviceReview.recommendsActionOrBelief,
          requestedAction: adviceReview.requestedAction,
          reasonAndUrgency: adviceReview.reasonAndUrgency,
          shortSummary: adviceReview.shortSummary,
        },
        terms: termReview.terms.map((item) => ({
          term: item.term,
          whatItIs: item.whatItIs,
          whyItMatters: item.whyItMatters,
          currency: item.currency,
          currencyExplanation: item.currencyExplanation,
        })),
      }),
      { jobId, purpose: "write report" },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Report model call failed.";
    logJobError(jobId, `write report fell back to a local summary: ${message}`);
    reportRaw = {};
  }
  const report = normalizeReport(
    reportRaw,
    findings,
    limitations,
    intentReview,
    adviceReview,
    mergedAdviceSources,
    detectedAdvice,
    termReview,
    mergedTermSources,
    detectedTerms,
  );
  const issues = validateReport(report);
  if (issues.length > 0) {
    throw new Error(`The report did not match the required structure: ${issues[0].message}`);
  }
  finishStep(job, "report");
  updateJob(jobId, {
    status: "done",
    report,
    steps: setStep(getJob(jobId)?.steps ?? job.steps, "report", "done"),
    message: "Fact-check complete.",
  });
  endJob(jobId, "done");
}

async function processVideo(
  job: JobRecord,
  dir: string,
  videoPath: string,
  pageText: string,
): Promise<void> {
  const jobId = job.id;
  await assertFfmpeg();
  job = beginStep(job, "extract");
  const preparedAudio = await prepareAudioForTranscription(videoPath, dir);
  const frames = await extractFrames(videoPath, path.join(dir, "frames"));
  job = finishStep(
    job,
    "extract",
    `${preparedAudio.hasAudio ? "Audio extracted and compressed" : "No audio track found"}${
      preparedAudio.split ? ` and split into ${preparedAudio.chunks.length} pieces` : ""
    }. ${frames.length} frame${frames.length === 1 ? "" : "s"} captured.`,
  );

  if (missingKeyNames().length > 0) {
    markMissingKeys(jobId, job);
    return;
  }

  job = beginStep(job, "transcribe");
  let audioText = "";
  if (preparedAudio.hasAudio) {
    audioText = await transcribeAudioFiles(preparedAudio.chunks, jobId);
    job = finishStep(
      job,
      "transcribe",
      audioText
        ? preparedAudio.split
          ? `Audio transcribed in ${preparedAudio.chunks.length} pieces.`
          : "Audio transcribed."
        : "The audio track had no speech.",
    );
  } else {
    job = skipStep(job, "transcribe", "No audio track to transcribe.");
  }

  job = beginStep(job, "read_screen");
  let onScreenText = "";
  if (frames.length > 0) {
    onScreenText = await readScreenText(frames, jobId);
    const onScreenLines = onScreenText ? onScreenText.split("\n").filter((line) => line.trim()).length : 0;
    job = finishStep(
      job,
      "read_screen",
      onScreenText
        ? `On-screen text captured from ${frames.length} frame${frames.length === 1 ? "" : "s"} (${onScreenLines} line${onScreenLines === 1 ? "" : "s"}).`
        : "No readable on-screen text found.",
    );
  } else {
    job = skipStep(job, "read_screen", "No frames could be captured.");
  }

  job = beginStep(job, "combine");
  const transcript = combineTranscript({ audioText, onScreenText, pageText });
  if (!transcript.text.trim()) {
    throw new Error("No transcript could be built from the audio, on-screen text, or page.");
  }
  job = updateJob(jobId, { transcript }) ?? job;
  job = finishStep(job, "combine");
  await finishFromTranscript(job, transcript);
}

function pauseForTranscriptConfirm(job: JobRecord, pageText: string, reason: string): void {
  const jobId = job.id;
  job = skipStep(job, "extract", "No video file. Waiting to confirm page text.");
  job = skipStep(job, "transcribe", "No video audio.");
  job = skipStep(job, "read_screen", "No video frames.");

  job = beginStep(job, "combine");
  const transcript = combineTranscript({ pageText });
  if (!hasUsableText(transcript.text) && !hasUsableText(pageText)) {
    throw new Error("No transcript could be built from the audio, on-screen text, or page.");
  }
  job = updateJob(jobId, { transcript }) ?? job;
  job = finishStep(job, "combine", `Transcript ready (${transcript.text.length} characters).`);
  logJob(jobId, `transcript paused for confirmation chars=${transcript.text.length}`);

  updateJob(jobId, {
    status: "needs_confirmation",
    confirmReason: reason,
    needsUploadReason: undefined,
    message: confirmationMessage(reason),
    steps: getJob(jobId)?.steps ?? job.steps,
  });
  endJob(jobId, "needs_confirmation");
}

export async function continueConfirmedTranscript(jobId: string): Promise<void> {
  let job = getJob(jobId);
  if (!job) return;

  try {
    const transcript = job.transcript;
    if (!transcript?.text.trim()) {
      throw new Error("No confirmed transcript is available for this job.");
    }
    job = updateJob(jobId, {
      status: "running",
      confirmReason: undefined,
      message: "Continuing the fact-check from the confirmed transcript.",
    }) ?? job;
    resetApiUsage(jobId);
    logJob(jobId, "transcript confirmed");

    if (missingKeyNames().length > 0) {
      markMissingKeys(jobId, job);
      return;
    }

    await finishFromTranscript(job, transcript);
  } catch (error) {
    failPipeline(jobId, error);
  }
}

export async function continueWithRecording(
  jobId: string,
  input: { uploadPath: string; uploadName?: string; uploadType?: string },
): Promise<void> {
  let job = getJob(jobId);
  if (!job) return;

  try {
    job = updateJob(jobId, {
      status: "running",
      confirmReason: undefined,
      needsUploadReason: undefined,
      transcript: undefined,
      claims: undefined,
      report: undefined,
      error: undefined,
      steps: resetStepsAfterFetch(job),
      message: "Starting the fact-check from the screen recording.",
    }) ?? job;
    resetApiUsage(jobId);
    logJob(jobId, "job started");
    logJob(jobId, "input video");
    const dir = await ensureJobDir(jobId);
    await processVideo(job, dir, input.uploadPath, "");
  } catch (error) {
    failPipeline(jobId, error);
  }
}

export async function runPipeline(jobId: string, input: {
  url?: string;
  uploadPath?: string;
  uploadName?: string;
  uploadType?: string;
}): Promise<void> {
  let job = getJob(jobId);
  if (!job) return;

  try {
    job = updateJob(jobId, { status: "running", message: "Starting the fact-check." }) ?? job;
    resetApiUsage(jobId);
    logJob(jobId, "job started");
    job = beginStep(job, "receive");
    job = finishStep(job, "receive");

    const dir = await ensureJobDir(jobId);
    let videoPath: string | undefined;
    let pageText = "";
    let videoUnavailableReason = "";

    if (input.url) {
      job = beginStep(job, "fetch");
      try {
        const fetched = await fetchPost(input.url);
        if (fetched.kind === "video" && fetched.bytes) {
          videoPath = path.join(dir, `fetched${extensionFor(fetched.finalUrl, fetched.contentType)}`);
          await saveBytes(videoPath, fetched.bytes);
          job = finishStep(job, "fetch", "Fetched a public video.");
        } else {
          pageText = fetched.pageText ?? "";
          videoUnavailableReason = fetched.videoUnavailableReason ?? "";
          job = finishStep(job, "fetch", "Fetched the public page. No video file was available.");
        }
      } catch (error) {
        if (error instanceof NeedsUploadError) {
          job = failStep(job, "fetch", error.reason);
          updateJob(jobId, {
            status: "needs_upload",
            needsUploadReason: error.reason,
            message: "This site blocked or did not allow a normal fetch. Upload a screen recording of the post.",
          });
          endJob(jobId, "needs_upload");
          return;
        }
        throw error;
      }
    }

    if (input.uploadPath) {
      videoPath = input.uploadPath;
    }

    logJob(jobId, videoPath ? "input video" : "input page_text_only");

    if (videoPath) {
      await processVideo(job, dir, videoPath, pageText);
      return;
    }

    if (!hasUsableText(pageText)) {
      const decision = decideMissingVideo({ pageText });
      const reason =
        decision.action === "needs_upload"
          ? decision.reason
          : "The page loaded, but no video or readable post text was available. Upload a screen recording instead.";
      job = failStep(job, "fetch", reason);
      updateJob(jobId, {
        status: "needs_upload",
        needsUploadReason: reason,
        message: "No video or usable transcript was available. Upload a screen recording of the post.",
      });
      endJob(jobId, "needs_upload");
      return;
    }

    pauseForTranscriptConfirm(
      job,
      pageText,
      videoUnavailableReason || "No video file was found on the public page.",
    );
  } catch (error) {
    failPipeline(jobId, error);
  }
}
