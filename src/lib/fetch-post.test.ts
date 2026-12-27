import { describe, expect, it } from "vitest";
import { extractMediaUrls, extractPageText, pageHasInstagramPost } from "./fetch-post";

describe("public media URL parser", () => {
  it("still reads Open Graph and video tags from ordinary HTML", () => {
    const html = `
      <html><head>
        <meta property="og:video" content="https://cdn.example/clip.mp4" />
      </head>
      <body>
        <video src="/local.webm"></video>
        <source src="https://cdn.example/alt.mp4" />
      </body></html>
    `;
    expect(extractMediaUrls(html, "https://news.example/post")).toEqual([
      "https://cdn.example/clip.mp4",
      "https://news.example/local.webm",
      "https://cdn.example/alt.mp4",
    ]);
  });

  it("reads Instagram-style video_versions from embedded JSON", () => {
    const html = `
      <html><head>
        <meta property="og:type" content="article" />
        <meta property="og:description" content="A public reel caption that is long enough." />
      </head>
      <body>
        <script type="application/json">
          {"require":[["payload",{"code":"ABC123","video_versions":[
            {"type":101,"url":"https:\\/\\/scontent.cdninstagram.com\\/o1\\/clip-101.mp4?sig=1"},
            {"type":102,"url":"https:\\/\\/scontent.cdninstagram.com\\/o1\\/clip-102.mp4?sig=2"}
          ]}]]}
        </script>
      </body></html>
    `;
    expect(extractMediaUrls(html, "https://www.instagram.com/reel/ABC123/")).toEqual([
      "https://scontent.cdninstagram.com/o1/clip-101.mp4?sig=1",
      "https://scontent.cdninstagram.com/o1/clip-102.mp4?sig=2",
    ]);
    expect(extractPageText(html).text).toMatch(/public reel caption/i);
  });

  it("reads JSON-LD VideoObject contentUrl values", () => {
    const html = `
      <html><head>
        <script type="application/ld+json">
          {"@type":"VideoObject","name":"Boil notice clip","contentUrl":"https://cdn.example/notice.mp4"}
        </script>
      </head></html>
    `;
    expect(extractMediaUrls(html, "https://news.example/watch")).toEqual([
      "https://cdn.example/notice.mp4",
    ]);
  });

  it("reads a video URL from JSON text when the script is not valid JSON", () => {
    const html = `
      <html><body>
        <script>
          window.__DATA__ = {"video_versions":[{"type":101,"url":"https:\\/\\/cdn.example\\/fallback.mp4"}]};
        </script>
      </body></html>
    `;
    expect(extractMediaUrls(html, "https://social.example/post")).toEqual([
      "https://cdn.example/fallback.mp4",
    ]);
  });

  it("selects only the requested Instagram shortcode when several videos are embedded", () => {
    const html = `
      <html><body>
        <script type="application/json">
          {"feed":[
            {"code":"OtherReel1","video_versions":[{"type":101,"url":"https://cdn.example/wrong-first.mp4"}]},
            {"code":"Df_MQyEuq8L","caption":{"text":"FBI WARNING for certain iPHONE settings"},"video_versions":[
              {"type":101,"url":"https://cdn.example/fbi-iphone.mp4"},
              {"type":102,"url":"https://cdn.example/fbi-iphone-low.mp4"}
            ]},
            {"code":"OtherReel2","video_versions":[{"type":101,"url":"https://cdn.example/wrong-later.mp4"}]}
          ]}
        </script>
      </body></html>
    `;
    expect(extractMediaUrls(html, "https://www.instagram.com/reels/Df_MQyEuq8L/")).toEqual([
      "https://cdn.example/fbi-iphone.mp4",
      "https://cdn.example/fbi-iphone-low.mp4",
    ]);
  });

  it("does not fall back to another reel when the requested shortcode is missing", () => {
    const html = `
      <html><body>
        <script type="application/json">
          {"feed":[
            {"code":"OtherReel1","video_versions":[{"type":101,"url":"https://cdn.example/wrong-first.mp4"}]},
            {"code":"OtherReel2","video_versions":[{"type":101,"url":"https://cdn.example/wrong-later.mp4"}]}
          ]}
        </script>
      </body></html>
    `;
    expect(extractMediaUrls(html, "https://www.instagram.com/reels/Df_MQyEuq8L/")).toEqual([]);
    expect(
      pageHasInstagramPost(
        '{"url":"/reels/Df_MQyEuq8L/","params":{"shortcode":"Df_MQyEuq8L"}}',
        "Df_MQyEuq8L",
      ),
    ).toBe(false);
  });

  it("ignores image URLs and unrelated page JSON", () => {
    const html = `
      <html><head>
        <meta property="og:image" content="https://cdn.example/poster.jpg" />
        <script type="application/json">
          {"image_url":"https://cdn.example/poster.jpg","contentUrl":"https://news.example/article"}
        </script>
      </head></html>
    `;
    expect(extractMediaUrls(html, "https://news.example/article")).toEqual([]);
  });
});
