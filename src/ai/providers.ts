export const AI_PROVIDER_IDS = [
  "opencode-zen",
  "opencode-go",
  "openai",
  "gemini",
  "claude",
] as const;

export type AiProviderId = (typeof AI_PROVIDER_IDS)[number];

export interface AiProviderConfig {
  apiKey: string;
  model: string;
  baseUrl: string;
}

export interface AiProviderSpec {
  id: AiProviderId;
  label: string;
  defaultBaseUrl: string;
  defaultModel: string;
  keyPlaceholder: string;
  helpNote: string;
}

export const AI_PROVIDERS: Record<AiProviderId, AiProviderSpec> = {
  "opencode-zen": {
    id: "opencode-zen",
    label: "OpenCode Zen",
    defaultBaseUrl: "https://opencode.ai/zen/v1",
    defaultModel: "gpt-4.1",
    keyPlaceholder: "oc_...",
    helpNote:
      "Pay-as-you-go OpenCode Zen gateway (GPT, Claude, Gemini, Qwen, GLM, Kimi). Direct browser requests to opencode.ai may require a CORS-enabled proxy.",
  },
  "opencode-go": {
    id: "opencode-go",
    label: "OpenCode Go",
    defaultBaseUrl: "https://opencode.ai/zen/go/v1",
    defaultModel: "kimi-k2.5",
    keyPlaceholder: "oc_...",
    helpNote:
      "Subscription OpenCode Go gateway (Kimi, GLM, Qwen, MiniMax). Direct browser requests to opencode.ai may require a CORS-enabled proxy.",
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4.1",
    keyPlaceholder: "sk-...",
    helpNote: "Calls OpenAI Chat Completions (/chat/completions).",
  },
  gemini: {
    id: "gemini",
    label: "Gemini",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    defaultModel: "gemini-2.5-flash",
    keyPlaceholder: "AIza...",
    helpNote: "Calls Gemini generateContent with the x-goog-api-key header.",
  },
  claude: {
    id: "claude",
    label: "Claude",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-sonnet-4-6",
    keyPlaceholder: "sk-ant-...",
    helpNote:
      "Calls Anthropic Messages (/messages) with direct browser access enabled.",
  },
};

export function isAiProviderId(value: unknown): value is AiProviderId {
  return (
    typeof value === "string" &&
    (AI_PROVIDER_IDS as readonly string[]).includes(value)
  );
}

export function isOpenCodeProvider(provider: AiProviderId): boolean {
  return provider === "opencode-zen" || provider === "opencode-go";
}

export function createDefaultProfiles(): Record<
  AiProviderId,
  AiProviderConfig
> {
  return {
    "opencode-zen": {
      apiKey: "",
      model: AI_PROVIDERS["opencode-zen"].defaultModel,
      baseUrl: AI_PROVIDERS["opencode-zen"].defaultBaseUrl,
    },
    "opencode-go": {
      apiKey: "",
      model: AI_PROVIDERS["opencode-go"].defaultModel,
      baseUrl: AI_PROVIDERS["opencode-go"].defaultBaseUrl,
    },
    openai: {
      apiKey: "",
      model: AI_PROVIDERS.openai.defaultModel,
      baseUrl: AI_PROVIDERS.openai.defaultBaseUrl,
    },
    gemini: {
      apiKey: "",
      model: AI_PROVIDERS.gemini.defaultModel,
      baseUrl: AI_PROVIDERS.gemini.defaultBaseUrl,
    },
    claude: {
      apiKey: "",
      model: AI_PROVIDERS.claude.defaultModel,
      baseUrl: AI_PROVIDERS.claude.defaultBaseUrl,
    },
  };
}

/** Validate and normalize an HTTP(S) base URL without trailing slashes. */
export function normalizeBaseUrl(raw: string, fallback: string): string {
  const value = raw.trim() || fallback;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("Enter a valid http:// or https:// endpoint URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
    throw new Error("Enter a valid http:// or https:// endpoint URL.");
  if (parsed.username || parsed.password)
    throw new Error("Endpoint URL must not embed credentials.");
  return parsed.href.replace(/\/+$/, "");
}

const TOKEN_PATTERN =
  /\b(?:sk-ant-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{16,}|oc_[A-Za-z0-9_-]{8,})\b/g;

/** Remove API keys and known provider token patterns from diagnostic text. */
export function redactSecret(text: string, secret: string): string {
  let out = text;
  const trimmed = secret.trim();
  if (trimmed.length >= 4) out = out.replaceAll(trimmed, "[REDACTED]");
  return out.replace(TOKEN_PATTERN, "[REDACTED]");
}

/** Parse an image data URL into its media type and base64 payload. */
export function parseImageDataUrl(dataUrl: string): {
  mimeType: string;
  data: string;
} {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(
    dataUrl.trim(),
  );
  if (!match) throw new Error("Unsupported image data URL.");
  return { mimeType: match[1], data: match[2] };
}
