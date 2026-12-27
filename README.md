# Social Reality Checker

Local Phase 1 app for fact-checking one social media post on your own machine. Paste a public post URL, or upload a screen recording when the site will not allow a normal fetch. The app builds a transcript, splits it into claims, and writes a cited report.

This phase stays on your computer. There are no accounts, sharing links, or public hosting.

## What it does

1. Tries a normal HTTP fetch of the post URL. If the page advertises a public video in Open Graph tags, video elements, or JSON embedded in the page, the app downloads that file. For an Instagram reel or post URL, it uses only the video for that post, not another reel from a feed on the same page.
2. If the site blocks automated access, or the fetch fails with no usable text, asks you to upload a screen recording. It does not bypass CAPTCHAs, login walls, or bot protection.
3. If the video is missing, or a later fetch error happens, but some page text was acquired, the app shows that transcript and waits. You can confirm it is OK to use, or upload a screen recording instead.
4. Transcribes audio and reads on-screen text, then shows the combined transcript.
5. Splits the transcript into claims, merges thin or duplicate lines into fewer checkable claims, and researches each one from public web sources.
6. Reports what is supported, contradicted, mixed, or still unclear. Threat claims get a separate reading: real concern, exaggerated, safe to ignore, or unclear, with a confidence level.
7. Separately reviews what the post asks the reader to believe, even when the quoted facts are accurate or partly accurate. If the facts and the takeaway diverge, the report calls out that gap. It also notes, when the sources show it, how the subject addressed the issue, how common it is, whether it looks like an ordinary failure, and whether there is a history of hiding problems. If the sources do not answer one of those questions, the report says it is unclear.
8. When the post recommends an action or a belief, researches what that advice asks the reader to do, what the settings, products, or claims actually do, whether the stated reason and urgency are supported, and what changes if the reader follows or believes it. Extra searches are capped, and claim sources are reused when they already answer those questions. If sources are missing, the report says it is unclear.
9. When the post relies on a term, warning, product, or issue a reader may not know, explains what it is, why it matters, and whether it is still current. Time-sensitive claims use recent sources when they can be found. If the best source is old, the report gives the date and says whether newer evidence was found. If currency cannot be established, the report says it is unclear.
10. Shows a short report first: the overall reading, the fact-versus-intent gap, a short reading of any recommended action or belief, short explanations of unfamiliar terms and whether they are current, the broader context, and the main claims with short explanations. Expand the full report for claim detail, sources and their dates, and the longer intent writeup. Progress is a compact bar with the current step. The transcript stays available in a short scroll area, including audio and on-screen text, and can be expanded in full.

## Setup

Follow these steps in order. You need a terminal: Terminal on macOS or Linux, or PowerShell on Windows.

### 1. Install Node.js 20 or newer

This app needs Node.js 20 or newer. A current LTS release from the official download page is fine.

1. Open [https://nodejs.org/en/download](https://nodejs.org/en/download).
2. Install Node.js for your system:
   - **macOS:** download the macOS installer (`.pkg`) and run it. If you already use [Homebrew](https://brew.sh), you can instead run `brew install node`.
   - **Windows:** download the Windows installer (`.msi`) and run it. Leave the option that adds Node.js to PATH enabled. If you prefer the command line, run `winget install OpenJS.NodeJS.LTS`.
   - **Linux:** download the Linux binary for your architecture from the same page, or install a current Node.js LTS package from your distribution if that package is version 20 or newer. On many Linux systems the default `nodejs` package is older than 20, so check the version after install.
3. Close the terminal and open a new one, so it picks up the new install.
4. Confirm Node.js is installed and is version 20 or newer:

```bash
node -v
```

You should see a version such as `v20.20.2` or `v22.24.0`. If the command is not found, or the version starts with a number below 20, reinstall from the official download page and open a new terminal.

`npm` is installed with Node.js. You can also run `npm -v` to confirm it is available.

### 2. Install ffmpeg and ffprobe

The app uses `ffmpeg` to pull audio and frames out of a video, and `ffprobe` to read the video length. Both commands must be on your `PATH`, which means the terminal can find them by name.

Official downloads and links to ready-made builds are listed at [https://ffmpeg.org/download.html](https://ffmpeg.org/download.html). The FFmpeg project publishes source code; that page points to the usual prebuilt packages.

**macOS**

If you use Homebrew:

```bash
brew install ffmpeg
```

That installs both `ffmpeg` and `ffprobe`.

**Windows**

In PowerShell:

```powershell
winget install --id Gyan.FFmpeg -e
```

Close PowerShell and open a new window afterward. If `winget` is not available, download a Windows build linked from [https://ffmpeg.org/download.html](https://ffmpeg.org/download.html), unzip it, and add the folder that contains `ffmpeg.exe` and `ffprobe.exe` to your PATH.

**Linux**

On Debian or Ubuntu:

```bash
sudo apt update
sudo apt install -y ffmpeg
```

That package includes both `ffmpeg` and `ffprobe`. On Fedora, install FFmpeg from the packages linked on the FFmpeg download page, because the default Fedora repositories often do not include it. Other distributions can use the Linux packages listed on that same page.

**Confirm both commands are on PATH**

On macOS or Linux:

```bash
which ffmpeg
which ffprobe
ffmpeg -version
ffprobe -version
```

On Windows PowerShell:

```powershell
Get-Command ffmpeg
Get-Command ffprobe
ffmpeg -version
ffprobe -version
```

`which` or `Get-Command` should print a file path. The `-version` commands should print version text. If a command is not found, the install did not finish or the terminal is still using the old PATH. Open a new terminal and try again.

### 3. Create an OpenAI API key and a Tavily API key

Keys come only from environment variables. Never commit them, paste them into chat, or put them in a file that git tracks. `.env.local` is ignored by git.

You need both keys before a fact-check can run. The app can still start without them, and it will tell you which keys are missing.

**OpenAI API key**

OpenAI is used for audio transcription, on-screen text, claim splitting, claim research, and the written report. API use is billed by OpenAI. A ChatGPT subscription is not the same as API access.

1. Sign up or log in at [https://platform.openai.com/signup](https://platform.openai.com/signup).
2. Open the API keys page: [https://platform.openai.com/api-keys](https://platform.openai.com/api-keys).
3. Create a new secret key. OpenAI shows the full key only once, so copy it before you close the dialog.
4. Keep that key somewhere private until you paste it into `.env.local` in the next section.

If you lose the key, create a new one. OpenAI will not show the old secret again. The help page for this is [https://help.openai.com/en/articles/4936850-where-do-i-find-my-openai-api-key](https://help.openai.com/en/articles/4936850-where-do-i-find-my-openai-api-key).

**Tavily API key**

Tavily is used for the public web search that finds sources for each claim. Tavily's docs say a free key includes monthly credits and does not require a credit card. Check the current terms on their site when you sign up.

1. Sign up or log in at [https://app.tavily.com](https://app.tavily.com).
2. Open the Tavily dashboard. The docs point to [https://app.tavily.com/home](https://app.tavily.com/home).
3. Select **Create API key**, give it a name, create it, and copy the key before closing the dialog. Tavily keys start with `tvly-`.
4. Keep that key somewhere private until you paste it into `.env.local`.

Tavily's getting-started docs are at [https://docs.tavily.com](https://docs.tavily.com).

### 4. Add the keys, install, and start the app

From the project folder:

**macOS or Linux**

```bash
cp .env.example .env.local
```

**Windows PowerShell**

```powershell
copy .env.example .env.local
```

Open `.env.local` in a text editor. Paste each key after the equals sign, with no quotes and no extra spaces:

```bash
OPENAI_API_KEY=paste-your-openai-key-here
TAVILY_API_KEY=paste-your-tavily-key-here
```

Save the file. Do not commit `.env.local`.

Then install dependencies and start the app:

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

If the page says keys are missing, check that both values are in `.env.local`, then stop the app and run `npm run dev` again.

## API keys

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

## Tests

```bash
npm test
```

The tests cover claim splitting and merging thin claims, transcript combining, fetch-block detection, reading public video URLs from page HTML and embedded JSON, transcript confirmation when a video is missing, report structure, the short report view, the fact-versus-intent gap, the separate intent review, recommended-action research with a capped search plan, term and currency explanations, upload size checks, caption-change frame sampling, batched on-screen text parsing, per-job API call counts, and audio compression for transcription. They do not call live APIs.

## Limits

- Jobs are kept in a temporary folder while the machine is running. They are not a shared archive.
- A normal fetch works only when the site returns the page or video to an ordinary request. Some public posts, including many Instagram reels, put the video URL in page JSON rather than Open Graph tags. If the requested post's video is not on that page, the app does not download a different reel. Upload a screen recording instead.
- Research quality depends on the search results and the model. Thin evidence is reported as unclear.
- When no video file is available, readable page text is shown first. The fact-check continues from that text only after you confirm it.
- A screen recording upload can be up to 1 GB. The app compresses the audio with ffmpeg and splits it if one file is still too large for the speech-to-text API.
