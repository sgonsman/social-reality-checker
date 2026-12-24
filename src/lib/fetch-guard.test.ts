import { describe, expect, it } from "vitest";
import { isPrivateIp, looksBlocked } from "./fetch-guard";
import { extractMediaUrls, extractPageText } from "./fetch-post";
import { missingKeyNames } from "./env";

describe("fetch guards", () => {
  it("treats private addresses as non-public", () => {
    expect(isPrivateIp("127.0.0.1")).toBe(true);
    expect(isPrivateIp("10.0.0.4")).toBe(true);
    expect(isPrivateIp("192.168.1.9")).toBe(true);
    expect(isPrivateIp("8.8.8.8")).toBe(false);
  });

  it("detects login walls, captchas, and forbidden responses", () => {
    expect(
      looksBlocked({
        status: 403,
        contentType: "text/html",
        bodySnippet: "nope",
        finalUrl: "https://social.example/post/1",
      }),
    ).toMatch(/403/);
    expect(
      looksBlocked({
        status: 200,
        contentType: "text/html",
        bodySnippet: "Please complete the captcha to continue",
        finalUrl: "https://social.example/post/1",
      }),
    ).toMatch(/CAPTCHA|bot check|login/i);
    expect(
      looksBlocked({
        status: 200,
        contentType: "text/html",
        bodySnippet: "<html><body>A public article about a boil notice.</body></html>",
        finalUrl: "https://news.example/boil",
      }),
    ).toBeNull();
  });

  it("reads advertised video URLs and page text from ordinary HTML", () => {
    const html = `
      <html><head>
        <title>Boil notice</title>
        <meta property="og:video" content="https://cdn.example/clip.mp4" />
        <meta property="og:description" content="Officials issued a boil notice." />
      </head>
      <body><p>The reservoir is being tested.</p></body></html>
    `;
    expect(extractMediaUrls(html, "https://news.example/post")).toEqual([
      "https://cdn.example/clip.mp4",
    ]);
    expect(extractPageText(html).text).toMatch(/boil notice/i);
  });

  it("reports missing keys without reading their values", () => {
    expect(missingKeyNames({})).toEqual(["OPENAI_API_KEY", "TAVILY_API_KEY"]);
    expect(missingKeyNames({ OPENAI_API_KEY: "x", TAVILY_API_KEY: "y" })).toEqual([]);
  });
});
