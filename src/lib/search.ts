import { tavilyConfig } from "./env";
import { logJob, logJobError, shortErrorBody, shortText } from "./log";
import type { SourceCitation } from "./types";
import { countTavily } from "./usage";

export async function searchClaim(
  query: string,
  meta: { jobId: string; claimId: string },
  options: { timeRange?: "year" } = {},
): Promise<SourceCitation[]> {
  const config = tavilyConfig();
  const started = Date.now();
  const claim = `${meta.claimId} text="${shortText(query)}"`;
  countTavily(meta.jobId);
  logJob(meta.jobId, `tavily start claim=${claim}`);

  try {
    const response = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: config.apiKey,
        query,
        search_depth: "basic",
        include_answer: false,
        include_published_date: true,
        max_results: 4,
        ...(options.timeRange ? { time_range: options.timeRange } : {}),
      }),
      signal: AbortSignal.timeout(30000),
    });
    const duration = Date.now() - started;
    if (!response.ok) {
      const body = shortErrorBody(await response.text());
      logJobError(
        meta.jobId,
        `tavily finish claim=${meta.claimId} status=${response.status} duration_ms=${duration} results=0 error=${body || "search failed"}`,
      );
      throw new Error(`Search failed (${response.status}).`);
    }
    const json = (await response.json()) as {
      results?: { title?: string; url?: string; content?: string; published_date?: string | null }[];
    };
    const results = (json.results ?? [])
      .filter((item) => item.url)
      .map((item) => ({
        title: item.title?.trim() || item.url || "Untitled source",
        url: item.url as string,
        snippet: item.content?.trim() || "",
        publishedDate: item.published_date?.trim() || undefined,
      }));
    logJob(
      meta.jobId,
      `tavily finish claim=${meta.claimId} status=${response.status} duration_ms=${duration} results=${results.length}`,
    );
    return results;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Search failed (")) throw error;
    const duration = Date.now() - started;
    const message = error instanceof Error ? error.message : "network error";
    logJobError(
      meta.jobId,
      `tavily finish claim=${meta.claimId} status=none duration_ms=${duration} results=0 error=${shortErrorBody(message)}`,
    );
    throw error;
  }
}
