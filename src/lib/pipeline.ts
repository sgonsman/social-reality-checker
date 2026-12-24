import fs from "node:fs/promises";
import path from "node:path";
import { claimsFromModelJson, splitClaims } from "./claims";
import { missingKeyNames } from "./env";
import { fetchPost, NeedsUploadError } from "./fetch-post";
import { getJob, updateJob } from "./jobs";
import { assertFfmpeg, extractAudio, extractFrames, extensionFor } from "./media";
import { completeJson, readFrameText, transcribeAudio } from "./openai";
import {
  normalizeClaimFinding,
  normalizeReport,
  normalizeSources,
  validateReport,
} from "./report";
import { searchClaim } from "./search";
import { setStep } from "./steps";
import { combineTranscript } from "./transcript";
import type { ClaimDraft, ClaimFinding, JobRecord, SourceCitation } from "./types";
import { ensureJobDir } from "./workdir";

const CLAIM_SYSTEM = `You split a social-media transcript into distinct factual claims.
Return JSON: {"claims":[{"text":"...","isThreatClaim":false}]}
Rules:
- Keep each claim as one checkable statement.
- Drop greetings, calls to subscribe, and pure opinion with no factual content.
- Mark isThreatClaim true only when the claim asserts danger, harm, attack, contamination, or a similar threat.
- Do not invent claims that are not in the transcript.`;

const RESEARCH_SYSTEM = `You are a careful, unbiased fact-checker.
Use only the supplied sources. Do not invent URLs.
Return JSON with:
{
  "claim": "string",
  "isThreatClaim": boolean,
  "verdict": "supported" | "contradicted" | "mixed" | "unclear",
  "explanation": "plain language, say when evidence is thin, give credit when a claim holds up",
  "sources": [{"title":"", "url":"", "snippet":""}],
  "sourceStance": "mainstream" | "fringe" | "mixed" | "unknown",
  "contradictions": ["..."],
  "persuasionTactics": [],
  "threat": {"assessment":"real_concern"|"exaggerated"|"safe_to_ignore"|"unclear","confidence":"low"|"medium"|"high","explanation":"..."}
}
Rules:
- Cite only URLs from the supplied sources.
- Name a persuasion tactic only when the transcript and sources show it. Allowed tactics: fear, outrage, missing context, fake authority, false urgency, cherry-picking, scapegoating, us versus them.
- If sources are thin or off-topic, verdict must be unclear.
- Include threat only when isThreatClaim is true. Threat assessment is separate from whether the wording is accurate.
- Stay neutral. Do not scold the viewer.`;

const REPORT_SYSTEM = `You write a short unbiased summary of a claim-by-claim fact check.
Return JSON: {"summary":"...","overall":"supported"|"contradicted"|"mixed"|"unclear","limitations":["..."]}
Do not add new claims. Mention uncertainty. Do not use sensational language.`;

function patchSteps(job: JobRecord, id: JobRecord["steps"][number]["id"], state: JobRecord["steps"][number]["state"], detail?: string) {
  const steps = setStep(job.steps, id, state, detail);
  return updateJob(job.id, { steps }) ?? { ...job, steps };
}

async function saveBytes(filePath: string, bytes: Buffer) {
  await fs.writeFile(filePath, bytes);
}

async function readScreenText(framePaths: string[]): Promise<string> {
  const chunks: string[] = [];
  for (const frame of framePaths) {
    const text = await readFrameText(frame);
    if (text) chunks.push(text);
  }
  return chunks.join("\n");
}

async function researchOne(claim: ClaimDraft): Promise<ClaimFinding> {
  let sources: SourceCitation[] = [];
  let searchError = "";
  try {
    sources = normalizeSources(await searchClaim(claim.text));
  } catch (error) {
    searchError = error instanceof Error ? error.message : "Search failed.";
  }

  if (sources.length === 0) {
    return normalizeClaimFinding(
      claim,
      {
        verdict: "unclear",
        explanation: searchError
          ? `Public search did not return usable sources (${searchError}).`
          : "Public search did not return sources for this claim.",
        sources: [],
        sourceStance: "unknown",
        isThreatClaim: claim.isThreatClaim,
      },
      [],
    );
  }

  const raw = await completeJson(
    RESEARCH_SYSTEM,
    JSON.stringify({
      claim: claim.text,
      isThreatClaim: claim.isThreatClaim,
      sources,
    }),
  );
  return normalizeClaimFinding(claim, raw, sources);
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
    job = updateJob(jobId, { status: "running" }) ?? job;
    job = patchSteps(job, "receive", "done");

    const dir = await ensureJobDir(jobId);
    let videoPath: string | undefined;
    let pageText = "";

    if (input.url) {
      job = patchSteps(job, "fetch", "active");
      try {
        const fetched = await fetchPost(input.url);
        if (fetched.kind === "video" && fetched.bytes) {
          videoPath = path.join(dir, `fetched${extensionFor(fetched.finalUrl, fetched.contentType)}`);
          await saveBytes(videoPath, fetched.bytes);
          job = patchSteps(job, "fetch", "done", "Fetched a public video.");
        } else {
          pageText = fetched.pageText ?? "";
          job = patchSteps(job, "fetch", "done", "Fetched the public page. No video file was available.");
        }
      } catch (error) {
        if (error instanceof NeedsUploadError) {
          job = patchSteps(job, "fetch", "failed", error.reason);
          updateJob(jobId, {
            status: "needs_upload",
            needsUploadReason: error.reason,
            message: "This site blocked or did not allow a normal fetch. Upload a screen recording of the post.",
          });
          return;
        }
        throw error;
      }
    }

    if (input.uploadPath) {
      videoPath = input.uploadPath;
    }

    let audioText = "";
    let onScreenText = "";
    let audioPath = "";
    let hasAudio = false;
    let frames: string[] = [];

    if (videoPath) {
      await assertFfmpeg();
      job = patchSteps(job, "extract", "active");
      audioPath = path.join(dir, "audio.wav");
      hasAudio = await extractAudio(videoPath, audioPath);
      frames = await extractFrames(videoPath, path.join(dir, "frames"));
      job = patchSteps(
        job,
        "extract",
        "done",
        `${hasAudio ? "Audio extracted" : "No audio track found"}. ${frames.length} frame${frames.length === 1 ? "" : "s"} captured.`,
      );
    } else {
      job = patchSteps(job, "extract", "skipped", "No video file. Using page text.");
      job = patchSteps(job, "transcribe", "skipped", "No video audio.");
      job = patchSteps(job, "read_screen", "skipped", "No video frames.");
    }

    const missing = missingKeyNames();
    if (missing.length > 0) {
      updateJob(jobId, {
        status: "missing_keys",
        missingKeys: missing,
        message: `Local steps finished where they could. Add these environment variables, then restart the app: ${missing.join(", ")}.`,
        steps: getJob(jobId)?.steps ?? job.steps,
      });
      return;
    }

    if (videoPath) {
      job = patchSteps(job, "transcribe", "active");
      if (hasAudio) {
        audioText = await transcribeAudio(audioPath);
        job = patchSteps(job, "transcribe", "done", audioText ? "Audio transcribed." : "The audio track had no speech.");
      } else {
        job = patchSteps(job, "transcribe", "skipped", "No audio track to transcribe.");
      }

      job = patchSteps(job, "read_screen", "active");
      if (frames.length > 0) {
        onScreenText = await readScreenText(frames);
        job = patchSteps(job, "read_screen", "done", onScreenText ? "On-screen text captured." : "No readable on-screen text found.");
      } else {
        job = patchSteps(job, "read_screen", "skipped", "No frames could be captured.");
      }
    }

    job = patchSteps(job, "combine", "active");
    const transcript = combineTranscript({ audioText, onScreenText, pageText });
    if (!transcript.text.trim()) {
      throw new Error("No transcript could be built from the audio, on-screen text, or page.");
    }
    job = updateJob(jobId, { transcript }) ?? job;
    job = patchSteps(job, "combine", "done");

    job = patchSteps(job, "split_claims", "active");
    let claims = splitClaims(transcript.text);
    try {
      const modelClaims = await completeJson(CLAIM_SYSTEM, transcript.text);
      claims = claimsFromModelJson(modelClaims, transcript.text);
    } catch {
      claims = splitClaims(transcript.text);
    }
    if (claims.length === 0) {
      claims = splitClaims(transcript.text);
    }
    job = updateJob(jobId, { claims }) ?? job;
    job = patchSteps(job, "split_claims", "done", `${claims.length} claim${claims.length === 1 ? "" : "s"} found.`);

    job = patchSteps(job, "research", "active");
    const findings: ClaimFinding[] = [];
    for (const claim of claims) {
      findings.push(await researchOne(claim));
      job = patchSteps(job, "research", "active", `Checked ${findings.length} of ${claims.length}.`);
    }
    job = patchSteps(job, "research", "done");

    job = patchSteps(job, "report", "active");
    const limitations = [
      "This is a local check of public sources found at run time. It is not a complete archive search.",
      "A screen recording can miss comments, later edits, or context outside the frame.",
    ];
    let reportRaw: unknown = {};
    try {
      reportRaw = await completeJson(
        REPORT_SYSTEM,
        JSON.stringify({ transcript: transcript.text, claims: findings }),
      );
    } catch {
      reportRaw = {};
    }
    const report = normalizeReport(reportRaw, findings, limitations);
    const issues = validateReport(report);
    if (issues.length > 0) {
      throw new Error(`The report did not match the required structure: ${issues[0].message}`);
    }
    updateJob(jobId, {
      status: "done",
      report,
      steps: setStep(getJob(jobId)?.steps ?? job.steps, "report", "done"),
      message: "Fact-check complete.",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The fact-check failed.";
    const current = getJob(jobId);
    const active = current?.steps.find((step) => step.state === "active");
    updateJob(jobId, {
      status: "error",
      error: message,
      message,
      steps: active && current ? setStep(current.steps, active.id, "failed", message) : current?.steps,
    });
  }
}
