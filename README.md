# Social Reality Checker

Local Phase 1 app for fact-checking one social media post on your own machine. Paste a public post URL, or upload a screen recording when the site will not allow a normal fetch. The app builds a transcript, splits it into claims, and writes a cited report.

This phase stays on your computer. There are no accounts, sharing links, or public hosting.

## What it does

1. Tries a normal HTTP fetch of the post URL.
2. If the site blocks automated access, asks you to upload a screen recording. It does not bypass CAPTCHAs, login walls, or bot protection.
3. Transcribes audio and reads on-screen text, then shows the combined transcript.
4. Splits the transcript into claims and researches each one from public web sources.
5. Reports what is supported, contradicted, mixed, or still unclear. Threat claims get a separate reading: real concern, exaggerated, safe to ignore, or unclear, with a confidence level.

## Requirements

- Node.js 20 or newer
- ffmpeg and ffprobe on your `PATH`
- API keys listed below

## API keys

Keys come only from environment variables. Never commit them.

| Variable | Used for |
| --- | --- |
| `OPENAI_API_KEY` | Audio transcription, on-screen text, claim splitting, claim research, and the written report |
| `TAVILY_API_KEY` | Public web search for sources |

Optional overrides:

| Variable | Default |
| --- | --- |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` |
| `OPENAI_MODEL` | `gpt-4o-mini` |
| `OPENAI_VISION_MODEL` | same as `OPENAI_MODEL` |
| `OPENAI_TRANSCRIBE_MODEL` | `whisper-1` |

The app starts without keys and shows which ones are missing. A fact-check will not run until both required keys are set.

## Run locally

```bash
cp .env.example .env.local
# edit .env.local and add OPENAI_API_KEY and TAVILY_API_KEY

npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Tests

```bash
npm test
```

The tests cover claim splitting, transcript combining, fetch-block detection, and report structure. They do not call live APIs.

## Limits

- Jobs are kept in a temporary folder while the machine is running. They are not a shared archive.
- A normal fetch works only when the site returns the page or video to an ordinary request.
- Research quality depends on the search results and the model. Thin evidence is reported as unclear.
- Page-only URLs can be checked from readable page text when no video file is available.
