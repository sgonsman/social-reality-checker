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

export function instagramPostCode(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    const host = url.hostname.replace(/^www\./i, "").toLowerCase();
    if (host !== "instagram.com" && !host.endsWith(".instagram.com")) return null;
    const match = url.pathname.match(/^\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/i);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

export function pageHasInstagramPost(html: string, shortcode: string): boolean {
  // Route params can repeat the requested shortcode on a feed or error page.
  // Only a media object or the post's own Open Graph URL identifies the post.
  if (html.includes(`"code":"${shortcode}"`)) return true;
  const ogUrl = metaContent(html, "og:url") ?? "";
  return (
    ogUrl.includes(`/reel/${shortcode}`) ||
    ogUrl.includes(`/reels/${shortcode}`) ||
    ogUrl.includes(`/p/${shortcode}`) ||
    ogUrl.includes(`/tv/${shortcode}`)
  );
}

function recordPostCode(record: Record<string, unknown>): string | null {
  for (const key of ["code", "shortcode"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function recordMatchesShortcode(record: Record<string, unknown>, shortcode: string): boolean {
  const code = recordPostCode(record);
  if (code) return code === shortcode;
  for (const key of ["permalink", "permalink_url", "seo_canonical_url", "url"]) {
    const value = record[key];
    if (typeof value === "string" && value.includes(shortcode)) return true;
  }
  return false;
}

function collectFromJsonValue(
  found: string[],
  value: unknown,
  depth = 0,
  shortcode: string | null = null,
): void {
  if (depth > 40 || value == null) return;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (
      (trimmed.startsWith("{") || trimmed.startsWith("[")) &&
      trimmed.length <= 2_000_000 &&
      /video_versions|video_url|contentUrl|playAddr|downloadAddr/.test(trimmed)
    ) {
      try {
        collectFromJsonValue(found, JSON.parse(trimmed), depth + 1, shortcode);
      } catch {
        // Keep scanning the rest of the page if one embedded string is not JSON.
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectFromJsonValue(found, item, depth + 1, shortcode);
    return;
  }
  if (typeof value !== "object") return;

  const record = value as Record<string, unknown>;
  const matches = !shortcode || recordMatchesShortcode(record, shortcode);
  if ("video_versions" in record && matches) collectFromVideoVersions(found, record.video_versions);

  const typeName = record["@type"];
  const isVideoObject =
    typeName === "VideoObject" ||
    (Array.isArray(typeName) && typeName.includes("VideoObject"));

  for (const [key, child] of Object.entries(record)) {
    if (JSON_VIDEO_KEYS.has(key)) {
      if (typeof child === "string") {
        if (
          matches &&
          (key !== "contentUrl" || isVideoObject || looksLikeVideoFile(normalizeMediaCandidate(child)))
        ) {
          addCandidate(found, child);
        }
      } else {
        collectFromJsonValue(found, child, depth + 1, shortcode);
      }
      continue;
    }
    if (JSON_VIDEO_LIST_KEYS.has(key) && Array.isArray(child)) {
      if (matches) {
        for (const item of child) addCandidate(found, item);
      }
      continue;
    }
    collectFromJsonValue(found, child, depth + 1, shortcode);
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

function nearestPostCode(html: string, index: number): string | null {
  const before = html.slice(Math.max(0, index - 1200), index);
  const matches = [...before.matchAll(/"(?:code|shortcode)"\s*:\s*"([^"]+)"/g)];
  return matches.length ? matches[matches.length - 1][1] : null;
}

function nearbyPostCode(html: string, index: number, shortcode: string): boolean {
  return nearestPostCode(html, index) === shortcode;
}

function collectFromEmbeddedText(html: string, found: string[], shortcode: string | null): void {
  const versionBlocks = html.matchAll(/"video_versions"\s*:\s*\[([\s\S]*?)\]/g);
  for (const block of versionBlocks) {
    if (shortcode && !nearbyPostCode(html, block.index ?? 0, shortcode)) continue;
    const urls = block[1].matchAll(/"url"\s*:\s*"((?:\\.|[^"\\])*)"/g);
    for (const urlMatch of urls) addCandidate(found, urlMatch[1]);
  }
  const keyed = html.matchAll(
    /"(?:video_url|videoUrl|playback_url|playbackUrl|playAddr|downloadAddr|contentUrl)"\s*:\s*"((?:\\.|[^"\\])*)"/g,
  );
  for (const match of keyed) {
    if (shortcode && !nearbyPostCode(html, match.index ?? 0, shortcode)) continue;
    const candidate = normalizeMediaCandidate(match[1]);
    if (looksLikeVideoFile(candidate) || match[0].includes("video_url") || match[0].includes("videoUrl")) {
      addCandidate(found, match[1]);
    }
  }
}

export function extractMediaUrls(html: string, baseUrl: string, sourceUrl = baseUrl): string[] {
  const found: string[] = [];
  const shortcode = instagramPostCode(sourceUrl) || instagramPostCode(baseUrl);
  const identifiedPost = shortcode ? pageHasInstagramPost(html, shortcode) : false;
  const keys = [
    "og:video",
    "og:video:url",
    "og:video:secure_url",
    "twitter:player:stream",
  ];
  for (const key of keys) {
    const value = metaContent(html, key);
    if (!value) continue;
    if (shortcode && !identifiedPost) continue;
    found.push(value);
  }
  const tagPattern = /<(?:video|source)[^>]+src=["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = tagPattern.exec(html))) {
    if (shortcode && !identifiedPost) continue;
    found.push(decodeHtml(match[1]));
  }
  for (const data of parseJsonScripts(html)) {
    collectFromJsonValue(found, data, 0, shortcode);
  }
  collectFromEmbeddedText(html, found, shortcode);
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

const REQUESTED_VIDEO_MISSING =
  "The video for the requested post was not found. Upload a screen recording of the post instead.";

async function fetchHtmlPage(rawUrl: string): Promise<{
  html: string;
  finalUrl: URL;
  contentType: string;
}> {
  const url = await assertPublicHttpUrl(rawUrl);
  const { response, finalUrl } = await fetchOnce(url);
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
  if (!contentType.includes("text/html") && !contentType.includes("application/xhtml")) {
    throw new NeedsUploadError(
      "The URL did not return a page or a video. Upload a screen recording of the post instead.",
    );
  }
  return { html: bytes.toString("utf8"), finalUrl, contentType };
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

  let html = bytes.toString("utf8");
  let pageUrl = finalUrl;
  const shortcode = instagramPostCode(rawUrl) || instagramPostCode(finalUrl.toString());
  let mediaUrls = extractMediaUrls(html, pageUrl.toString(), rawUrl);

  if (shortcode && mediaUrls.length === 0) {
    for (const candidate of [
      `https://www.instagram.com/reel/${shortcode}/`,
      `https://www.instagram.com/p/${shortcode}/`,
    ]) {
      if (candidate === rawUrl || candidate === pageUrl.toString()) continue;
      try {
        const page = await fetchHtmlPage(candidate);
        const nextUrls = extractMediaUrls(page.html, page.finalUrl.toString(), candidate);
        if (nextUrls.length > 0 || pageHasInstagramPost(page.html, shortcode)) {
          html = page.html;
          pageUrl = page.finalUrl;
          mediaUrls = nextUrls;
          if (mediaUrls.length > 0) break;
        }
      } catch {
        // A canonical post URL can 404 or fail without making a feed video usable.
      }
    }
  }

  let videoFetchError = "";
  for (const mediaUrl of mediaUrls.slice(0, 3)) {
    try {
      const video = await fetchVideo(mediaUrl);
      if (video) {
        return {
          ...video,
          sourceUrl: rawUrl,
        };
      }
    } catch (error) {
      videoFetchError =
        error instanceof NeedsUploadError
          ? error.reason
          : error instanceof Error
            ? error.message
            : "The advertised video could not be fetched.";
    }
  }

  if (shortcode && mediaUrls.length === 0 && !pageHasInstagramPost(html, shortcode)) {
    throw new NeedsUploadError(REQUESTED_VIDEO_MISSING);
  }

  const page = extractPageText(html);
  const decision = decideMissingVideo({
    pageText: page.text,
    fetchFailed: Boolean(videoFetchError),
    fetchMessage: videoFetchError || (shortcode && mediaUrls.length === 0 ? REQUESTED_VIDEO_MISSING : undefined),
  });
  if (decision.action === "needs_upload") {
    throw new NeedsUploadError(decision.reason);
  }

  return {
    kind: "page",
    sourceUrl: rawUrl,
    finalUrl: pageUrl.toString(),
    contentType,
    pageText: page.text,
    pageTitle: page.title,
    videoUnavailableReason:
      shortcode && mediaUrls.length === 0
        ? REQUESTED_VIDEO_MISSING
        : decision.reason,
  };
}
