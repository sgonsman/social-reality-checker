import { tavilyConfig } from "./env";
import type { SourceCitation } from "./types";

export async function searchClaim(query: string): Promise<SourceCitation[]> {
  const config = tavilyConfig();
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: config.apiKey,
      query,
      search_depth: "basic",
      include_answer: false,
      max_results: 5,
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Search failed (${response.status}): ${body.slice(0, 300)}`);
  }
  const json = (await response.json()) as {
    results?: { title?: string; url?: string; content?: string }[];
  };
  return (json.results ?? [])
    .filter((item) => item.url)
    .map((item) => ({
      title: item.title?.trim() || item.url || "Untitled source",
      url: item.url as string,
      snippet: item.content?.trim() || "",
    }));
}
