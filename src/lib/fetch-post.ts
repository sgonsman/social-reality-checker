import { decideMissingVideo } from "./confirm";
import { assertPublicHttpUrl, looksBlocked } from "./fetch-guard";

const USER_AGENT = "SocialRealityChecker/0.1 (local fact-check; owner-run)";
const MAX_BYTES = 80 * 1024 * 1024;
const MAX_REDIRECTS = 5;

export class NeedsUploadError extends Error {
  reason: string;
  constructor(reason: string) {
    super(reason);
    this.name = "NeedsUploadError";
    this.reason = reason;
  }
}

export interface FetchedPost {
  kind: "video" | "page";
  sourceUrl: string;
  finalUrl: string;
  contentType: string;
  bytes?: Buffer;
  pageText?: string;
  pageTitle?: string;
  videoUnavailableReason?: string;
}

function header(headers: Headers, name: string): string {
  return headers.get(name) ?? "";
}

async function readLimited(response: Response): Promise<Buffer> {
  const length = Number(header(response.headers, "content-length") || "0");
  if (length > MAX_BYTES) {
    throw new Error("The remote file is larger than the 80 MB local limit.");
  }
  const reader = response.body?.getReader();
  if (!reader) return Buffer.from(await response.arrayBuffer());
  const chunks: Buffer[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      throw new Error("The remote file is larger than the 80 MB local limit.");
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

async function fetchOnce(url: URL): Promise<{ response: Response; finalUrl: URL }> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    await assertPublicHttpUrl(current.toString());
    const response = await fetch(current, {
      method: "GET",
      redirect: "manual",
      headers: {
        Accept: "text/html,application/xhtml+xml,video/*,application/json;q=0.8,*/*;q=0.5",
        "User-Agent": USER_AGENT,
      },
      signal: AbortSignal.timeout(20000),
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) throw new Error("The site redirected without a destination.");
      current = new URL(location, current);
      continue;
    }
    return { response, finalUrl: current };
  }
  throw new Error("The site redirected too many times.");
}

function decodeHtml(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function metaContent(html: string, key: string): string | null {
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]+content=["']([^"']+)["']`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${key}["']`, "i"),
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) return decodeHtml(match[1]);
  }
  return null;
}

const VIDEO_FILE = /\.(mp4|webm|mov|mkv|m4v)(\?|#|$)/i;
const JSON_VIDEO_KEYS = new Set([
  "video_url",
  "videoUrl",
  "playback_url",
  "playbackUrl",
  "playAddr",
  "downloadAddr",
  "contentUrl",
]);
const JSON_VIDEO_LIST_KEYS = new Set(["UrlList", "url_list", "urlList"]);

function unescapeJsonString(value: string): string {
  try {
    return JSON.parse(`"${value}"`) as string;
  } catch {
    return value.replace(/\\\//g, "/").replace(/\\u0026/gi, "&");
  }
}

function normalizeMediaCandidate(value: string): string {
  return decodeHtml(unescapeJsonString(value.trim()));
}

function looksLikeVideoFile(urlString: string): boolean {
  try {
    const url = new URL(urlString);
    return VIDEO_FILE.test(url.pathname) || VIDEO_FILE.test(urlString);
  } catch {
    return VIDEO_FILE.test(urlString);
  }
}

function addCandidate(found: string[], value: unknown): void {
  if (typeof value !== "string") return;
  const normalized = normalizeMediaCandidate(value);
  if (normalized) found.push(normalized);
}

function collectFromVideoVersions(found: string[], versions: unknown): void {
  if (!Array.isArray(versions)) return;
  for (const version of versions) {
    if (typeof version === "string") addCandidate(found, version);
    else if (version && typeof version === "object" && "url" in version) {
      addCandidate(found, (version as { url?: unknown }).url);
    }
  }
}

function collectFromJsonValue(found: string[], value: unknown, depth = 0): void {
  if (depth > 40 || value == null) return;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (
      (trimmed.startsWith("{") || trimmed.startsWith("[")) &&
      trimmed.length <= 2_000_000 &&
      /video_versions|video_url|contentUrl|playAddr|downloadAddr/.test(trimmed)
    ) {
      try {
        collectFromJsonValue(found, JSON.parse(trimmed), depth + 1);
      } catch {
        // Keep scanning the rest of the page if one embedded string is not JSON.
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectFromJsonValue(found, item, depth + 1);
    return;
  }
  if (typeof value !== "object") return;

  const record = value as Record<string, unknown>;
  if ("video_versions" in record) collectFromVideoVersions(found, record.video_versions);

  const typeName = record["@type"];
  const isVideoObject =
    typeName === "VideoObject" ||
    (Array.isArray(typeName) && typeName.includes("VideoObject"));

  for (const [key, child] of Object.entries(record)) {
    if (JSON_VIDEO_KEYS.has(key)) {
      if (typeof child === "string") {
        if (key !== "contentUrl" || isVideoObject || looksLikeVideoFile(normalizeMediaCandidate(child))) {
          addCandidate(found, child);
        }
      } else {
        collectFromJsonValue(found, child, depth + 1);
      }
      continue;
    }
    if (JSON_VIDEO_LIST_KEYS.has(key) && Array.isArray(child)) {
      for (const item of child) addCandidate(found, item);
      continue;
    }
    collectFromJsonValue(found, child, depth + 1);
  }
}

function parseJsonScripts(html: string): unknown[] {
  const parsed: unknown[] = [];
  const scriptPattern = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptPattern.exec(html))) {
    const attrs = match[1] ?? "";
    const body = (match[2] ?? "").trim();
    if (!body) continue;
    const typeMatch = attrs.match(/\btype=["']([^"']+)["']/i);
    const type = (typeMatch?.[1] ?? "").toLowerCase();
    const jsonType = type.includes("json") || type.includes("ld+json");
    if (!jsonType && !/video_versions|video_url|contentUrl|playAddr|"@type"\s*:\s*"VideoObject"/.test(body)) {
      continue;
    }
    if (!body.startsWith("{") && !body.startsWith("[")) continue;
    try {
      parsed.push(JSON.parse(body));
    } catch {
      // Fall through to the regex reader for pages whose script JSON is not standalone.
    }
  }
  return parsed;
}

function collectFromEmbeddedText(html: string, found: string[]): void {
  const versionBlocks = html.matchAll(/"video_versions"\s*:\s*\[([\s\S]*?)\]/g);
  for (const block of versionBlocks) {
    const urls = block[1].matchAll(/"url"\s*:\s*"((?:\\.|[^"\\])*)"/g);
    for (const urlMatch of urls) addCandidate(found, urlMatch[1]);
  }
  const keyed = html.matchAll(
    /"(?:video_url|videoUrl|playback_url|playbackUrl|playAddr|downloadAddr|contentUrl)"\s*:\s*"((?:\\.|[^"\\])*)"/g,
  );
  for (const match of keyed) {
    const candidate = normalizeMediaCandidate(match[1]);
    if (looksLikeVideoFile(candidate) || match[0].includes("video_url") || match[0].includes("videoUrl")) {
      addCandidate(found, match[1]);
    }
  }
}

export function extractMediaUrls(html: string, baseUrl: string): string[] {
  const found: string[] = [];
  const keys = [
    "og:video",
    "og:video:url",
    "og:video:secure_url",
    "twitter:player:stream",
  ];
  for (const key of keys) {
    const value = metaContent(html, key);
    if (value) found.push(value);
  }
  const tagPattern = /<(?:video|source)[^>]+src=["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = tagPattern.exec(html))) {
    found.push(decodeHtml(match[1]));
  }
  for (const data of parseJsonScripts(html)) {
    collectFromJsonValue(found, data);
  }
  collectFromEmbeddedText(html, found);
  const resolved: string[] = [];
  for (const item of found) {
    try {
      const url = new URL(normalizeMediaCandidate(item), baseUrl).toString();
      if (!resolved.includes(url)) resolved.push(url);
    } catch {
      // Ignore malformed media URLs advertised by the page.
    }
  }
  return resolved;
}

export function extractPageText(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = decodeHtml(titleMatch?.[1]?.replace(/\s+/g, " ").trim() ?? "");
  const description =
    metaContent(html, "og:description") || metaContent(html, "description") || "";
  const withoutScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ");
  const text = decodeHtml(
    withoutScripts
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  ).slice(0, 8000);
  const combined = [title, description, text].filter(Boolean).join("\n\n");
  return { title, text: combined };
}

function isVideoType(contentType: string, url: string): boolean {
  if (contentType.startsWith("video/")) return true;
  if (contentType.includes("application/octet-stream") && /\.(mp4|webm|mov|mkv)(\?|$)/i.test(url)) {
    return true;
  }
  return /\.(mp4|webm|mov|mkv)(\?|$)/i.test(url) && !contentType.includes("text/html");
}

async function fetchVideo(urlString: string): Promise<FetchedPost | null> {
  const url = await assertPublicHttpUrl(urlString);
  const { response, finalUrl } = await fetchOnce(url);
  const contentType = header(response.headers, "content-type").toLowerCase();
  const bytes = response.ok ? await readLimited(response) : Buffer.alloc(0);
  const snippet = bytes.subarray(0, 4000).toString("utf8");
  const blocked = looksBlocked({
    status: response.status,
    contentType,
    bodySnippet: snippet,
    finalUrl: finalUrl.toString(),
  });
  if (blocked) throw new NeedsUploadError(blocked);
  if (!response.ok) return null;
  if (isVideoType(contentType, finalUrl.toString())) {
    return {
      kind: "video",
      sourceUrl: urlString,
      finalUrl: finalUrl.toString(),
      contentType,
      bytes,
    };
  }
  return null;
}

export async function fetchPost(rawUrl: string): Promise<FetchedPost> {
  let url: URL;
  try {
    url = await assertPublicHttpUrl(rawUrl);
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : "That URL cannot be fetched.");
  }

  let response: Response;
  let finalUrl: URL;
  try {
    ({ response, finalUrl } = await fetchOnce(url));
  } catch (error) {
    const message = error instanceof Error ? error.message : "The page could not be fetched.";
    throw new NeedsUploadError(
      `${message} Upload a screen recording of the post instead.`,
    );
  }

  const contentType = header(response.headers, "content-type").toLowerCase();
  const bytes = await readLimited(response);
  const snippet = bytes.subarray(0, 6000).toString("utf8");
  const blocked = looksBlocked({
    status: response.status,
    contentType,
    bodySnippet: snippet,
    finalUrl: finalUrl.toString(),
  });
  if (blocked || !response.ok) {
    throw new NeedsUploadError(
      blocked ||
        `The site returned HTTP ${response.status}. Upload a screen recording of the post instead.`,
    );
  }

  if (isVideoType(contentType, finalUrl.toString())) {
    return {
      kind: "video",
      sourceUrl: rawUrl,
      finalUrl: finalUrl.toString(),
      contentType,
      bytes,
    };
  }

  if (!contentType.includes("text/html") && !contentType.includes("application/xhtml")) {
    throw new NeedsUploadError(
      "The URL did not return a page or a video. Upload a screen recording of the post instead.",
    );
  }

  const html = bytes.toString("utf8");
  const mediaUrls = extractMediaUrls(html, finalUrl.toString());
  let videoFetchError = "";
  for (const mediaUrl of mediaUrls.slice(0, 3)) {
    try {
      const video = await fetchVideo(mediaUrl);
      if (video) return video;
    } catch (error) {
      videoFetchError =
        error instanceof NeedsUploadError
          ? error.reason
          : error instanceof Error
            ? error.message
            : "The advertised video could not be fetched.";
    }
  }

  const page = extractPageText(html);
  const decision = decideMissingVideo({
    pageText: page.text,
    fetchFailed: Boolean(videoFetchError),
    fetchMessage: videoFetchError || undefined,
  });
  if (decision.action === "needs_upload") {
    throw new NeedsUploadError(decision.reason);
  }

  return {
    kind: "page",
    sourceUrl: rawUrl,
    finalUrl: finalUrl.toString(),
    contentType,
    pageText: page.text,
    pageTitle: page.title,
    videoUnavailableReason: decision.reason,
  };
}
