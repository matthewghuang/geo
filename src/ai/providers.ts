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
  label: string;
  defaultBaseUrl: string;
  defaultModel: string;
  keyPlaceholder: string;
  helpNote: string;
}
type ProviderRow = [string, string, string, string, string];
const PROVIDER_ROWS: Record<AiProviderId, ProviderRow> = {
  "opencode-zen": ["OpenCode Zen", "https://opencode.ai/zen/v1", "gpt-4.1", "oc_...",
    "Pay-as-you-go OpenCode Zen gateway (GPT, Claude, Gemini, Qwen, GLM, Kimi). Direct browser requests to opencode.ai may require a CORS-enabled proxy."],
  "opencode-go": ["OpenCode Go", "https://opencode.ai/zen/go/v1", "kimi-k2.5", "oc_...",
    "Subscription OpenCode Go gateway (Kimi, GLM, Qwen, MiniMax). Direct browser requests to opencode.ai may require a CORS-enabled proxy."],
  openai: ["OpenAI", "https://api.openai.com/v1", "gpt-4.1", "sk-...",
    "Calls OpenAI Chat Completions (/chat/completions)."],
  gemini: ["Gemini", "https://generativelanguage.googleapis.com/v1beta", "gemini-2.5-flash", "AIza...",
    "Calls Gemini generateContent with the x-goog-api-key header."],
  claude: ["Claude", "https://api.anthropic.com/v1", "claude-sonnet-4-6", "sk-ant-...",
    "Calls Anthropic Messages (/messages) with direct browser access enabled."],
};
export const AI_PROVIDERS = Object.fromEntries(
  AI_PROVIDER_IDS.map((id) => {
    const [label, defaultBaseUrl, defaultModel, keyPlaceholder, helpNote] =
      PROVIDER_ROWS[id];
    return [id, { label, defaultBaseUrl, defaultModel, keyPlaceholder, helpNote }];
  }),
) as Record<AiProviderId, AiProviderSpec>;
export const isAiProviderId = (value: unknown): value is AiProviderId =>
  typeof value === "string" &&
  (AI_PROVIDER_IDS as readonly string[]).includes(value);
export const isOpenCodeProvider = (provider: AiProviderId): provider is "opencode-zen" | "opencode-go" => provider === "opencode-zen" || provider === "opencode-go";
export const createDefaultProfiles = (): Record<AiProviderId, AiProviderConfig> =>
  Object.fromEntries(
    AI_PROVIDER_IDS.map((id) => [
      id,
      {
        apiKey: "",
        model: AI_PROVIDERS[id].defaultModel,
        baseUrl: AI_PROVIDERS[id].defaultBaseUrl,
      },
    ]),
  ) as Record<AiProviderId, AiProviderConfig>;
/** Validate and normalize an HTTP(S) base URL without trailing slashes. */
export function normalizeBaseUrl(raw: string, fallback: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim() || fallback);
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
  const trimmed = secret.trim();
  return (trimmed.length >= 4 ? text.replaceAll(trimmed, "[REDACTED]") : text)
    .replace(TOKEN_PATTERN, "[REDACTED]");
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
