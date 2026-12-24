export interface RequiredKey {
  name: "OPENAI_API_KEY" | "TAVILY_API_KEY";
  purpose: string;
}

export const REQUIRED_KEYS: RequiredKey[] = [
  {
    name: "OPENAI_API_KEY",
    purpose: "Audio transcription, on-screen text, claim analysis, and the written report",
  },
  {
    name: "TAVILY_API_KEY",
    purpose: "Public web search used to find sources for each claim",
  },
];

export function missingKeys(
  env: Record<string, string | undefined> = process.env,
): RequiredKey[] {
  return REQUIRED_KEYS.filter((key) => !env[key.name]?.trim());
}

export function missingKeyNames(
  env: Record<string, string | undefined> = process.env,
): string[] {
  return missingKeys(env).map((key) => key.name);
}

export function openaiConfig(env: Record<string, string | undefined> = process.env) {
  return {
    apiKey: env.OPENAI_API_KEY?.trim() ?? "",
    baseUrl: (env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/$/, ""),
    model: env.OPENAI_MODEL?.trim() || "gpt-4o-mini",
    visionModel: env.OPENAI_VISION_MODEL?.trim() || env.OPENAI_MODEL?.trim() || "gpt-4o-mini",
    transcribeModel: env.OPENAI_TRANSCRIBE_MODEL?.trim() || "whisper-1",
  };
}

export function tavilyConfig(env: Record<string, string | undefined> = process.env) {
  return {
    apiKey: env.TAVILY_API_KEY?.trim() ?? "",
  };
}
