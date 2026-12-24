import dns from "node:dns/promises";
import net from "node:net";

const BLOCKED_HOSTS = new Set(["localhost", "metadata.google.internal"]);

export function isPrivateIp(ip: string): boolean {
  if (net.isIP(ip) === 4) {
    const parts = ip.split(".").map(Number);
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIP(ip) === 6) {
    const normalized = ip.toLowerCase();
    return (
      normalized === "::1" ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("fe80") ||
      normalized === "::"
    );
  }
  return true;
}

export async function assertPublicHttpUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Enter a valid http or https URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Only http and https URLs can be fetched.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (BLOCKED_HOSTS.has(host) || host.endsWith(".localhost") || host.endsWith(".local")) {
    throw new Error("That address is not a public web page.");
  }
  if (net.isIP(host) && isPrivateIp(host)) {
    throw new Error("That address is not a public web page.");
  }
  const resolved = await dns.lookup(host, { all: true });
  if (resolved.length === 0 || resolved.some((entry) => isPrivateIp(entry.address))) {
    throw new Error("That address is not a public web page.");
  }
  return url;
}

const BLOCK_PATTERNS = [
  /captcha/i,
  /cf-browser-verification/i,
  /challenge-platform/i,
  /attention required/i,
  /access denied/i,
  /verify you are (a )?human/i,
  /unusual traffic/i,
  /enable javascript and cookies/i,
  /please log in/i,
  /sign in to continue/i,
  /login required/i,
  /bot detection/i,
  /automated queries/i,
];

export interface FetchObservation {
  status: number;
  contentType: string;
  bodySnippet: string;
  finalUrl: string;
}

export function looksBlocked(observation: FetchObservation): string | null {
  const { status, contentType, bodySnippet, finalUrl } = observation;
  if ([401, 403, 429].includes(status)) {
    return `The site returned HTTP ${status}, which usually means automated access is blocked.`;
  }
  if (status === 503 && BLOCK_PATTERNS.some((pattern) => pattern.test(bodySnippet))) {
    return "The site returned a challenge page instead of the post.";
  }
  if (/\/login|\/signin|\/checkpoint|\/challenge/i.test(finalUrl)) {
    return "The site redirected to a login or challenge page.";
  }
  if (contentType.includes("text/html") && BLOCK_PATTERNS.some((pattern) => pattern.test(bodySnippet))) {
    return "The page looks like a login wall, CAPTCHA, or bot check.";
  }
  return null;
}
