import {
  AI_PROVIDERS,
  isOpenCodeProvider,
  normalizeBaseUrl,
  parseImageDataUrl,
  redactSecret,
  type AiProviderConfig,
  type AiProviderId,
} from "./providers";
export interface AiPromptRequest { prompt: string; systemPrompt?: string; imageDataUrl?: string; maxTokens?: number }
export interface AiCallOptions { fetchImpl?: typeof fetch; timeoutMs?: number; signal?: AbortSignal }
export interface AiPromptResponse { text: string; provider: AiProviderId; model: string }
export interface AiConnectionResult { ok: true; provider: AiProviderId; model: string; message: string }
export interface AiModelOption { id: string; label: string }
export interface AiModelListResult { provider: AiProviderId; models: AiModelOption[]; totalCount: number; filtered: boolean }
type WireFormat = "openai" | "openai-responses" | "claude" | "gemini";
interface WireRequest { wire: WireFormat; url: string; headers: Record<string, string>; body: string; model: string; apiKey: string; baseUrl: string }
function wireFormatFor(provider: AiProviderId, model: string): WireFormat {
  if (!isOpenCodeProvider(provider)) return provider;
  if (/^(claude-|qwen|minimax)/i.test(model)) return "claude";
  if (/^gemini-/i.test(model)) return "gemini";
  if (provider === "opencode-zen" && /^(gpt-5|o1|o3|o4)/i.test(model)) return "openai-responses";
  return "openai";
}
function buildWireRequest(provider: AiProviderId, config: AiProviderConfig, req: AiPromptRequest): WireRequest {
  const spec = AI_PROVIDERS[provider], apiKey = config.apiKey.trim();
  if (!apiKey) throw new Error(`Enter an API key for ${spec.label}.`);
  const model = config.model.trim();
  if (!model) throw new Error("Enter a model identifier.");
  const baseUrl = normalizeBaseUrl(config.baseUrl, spec.defaultBaseUrl);
  const maxTokens = req.maxTokens ?? 1024, wire = wireFormatFor(provider, model);
  const finish = (url: string, headers: Record<string, string>, body: unknown): WireRequest => ({
    wire, url, headers, body: JSON.stringify(body), model, apiKey, baseUrl,
  });
  if (wire === "claude") {
    const headers: Record<string, string> = { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" };
    if (provider === "claude") headers["anthropic-dangerous-direct-browser-access"] = "true";
    else headers.Authorization = `Bearer ${apiKey}`;
    const image = req.imageDataUrl ? parseImageDataUrl(req.imageDataUrl) : null;
    const content = image ? [
      { type: "image", source: { type: "base64", media_type: image.mimeType, data: image.data } },
      { type: "text", text: req.prompt },
    ] : req.prompt;
    const payload: Record<string, unknown> = { model, max_tokens: maxTokens, messages: [{ role: "user", content }] };
    if (req.systemPrompt) payload.system = req.systemPrompt;
    return finish(`${baseUrl}/messages`, headers, payload);
  }
  if (wire === "gemini") {
    const image = req.imageDataUrl ? parseImageDataUrl(req.imageDataUrl) : null;
    const parts: Record<string, unknown>[] = image
      ? [{ text: req.prompt }, { inlineData: { mimeType: image.mimeType, data: image.data } }]
      : [{ text: req.prompt }];
    const headers: Record<string, string> = { "Content-Type": "application/json", "x-goog-api-key": apiKey };
    if (isOpenCodeProvider(provider)) headers.Authorization = `Bearer ${apiKey}`;
    const payload: Record<string, unknown> = { contents: [{ role: "user", parts }], generationConfig: { maxOutputTokens: maxTokens } };
    if (req.systemPrompt) payload.systemInstruction = { parts: [{ text: req.systemPrompt }] };
    return finish(`${baseUrl}/models/${encodeURIComponent(model)}:generateContent`, headers, payload);
  }
  const userContent = req.imageDataUrl
    ? wire === "openai-responses"
      ? [{ type: "input_text", text: req.prompt }, { type: "input_image", image_url: req.imageDataUrl }]
      : [{ type: "text", text: req.prompt }, { type: "image_url", image_url: { url: req.imageDataUrl } }]
    : req.prompt;
  const messages = req.systemPrompt
    ? [{ role: "system", content: req.systemPrompt }, { role: "user", content: userContent }]
    : [{ role: "user", content: userContent }];
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` };
  return wire === "openai-responses"
    ? finish(`${baseUrl}/responses`, headers, { model, max_output_tokens: maxTokens, input: messages })
    : finish(`${baseUrl}/chat/completions`, headers, { model, max_tokens: maxTokens, messages });
}
const recordOf = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
function textBlocks(value: unknown): string[] {
  return Array.isArray(value) ? value.flatMap((item) => {
    const text = recordOf(item)?.text;
    return typeof text === "string" ? [text] : [];
  }) : [];
}
function extractText(wire: WireFormat, data: unknown): string {
  const root = recordOf(data);
  if (!root) return "";
  if (wire === "claude") {
    const blocks = Array.isArray(root.content) ? root.content.filter((b) => recordOf(b)?.type === "text") : [];
    return textBlocks(blocks).join("").trim();
  }
  if (wire === "gemini") {
    const first = Array.isArray(root.candidates) ? root.candidates[0] : null;
    return textBlocks(recordOf(recordOf(first)?.content)?.parts).join("").trim();
  }
  if (wire === "openai-responses") {
    if (typeof root.output_text === "string") return root.output_text.trim();
    const parts = Array.isArray(root.output) ? root.output.flatMap((item) => textBlocks(recordOf(item)?.content)) : [];
    return parts.join("").trim();
  }
  const choice = Array.isArray(root.choices) ? root.choices[0] : null;
  const message = recordOf(recordOf(choice)?.message);
  return typeof message?.content === "string" ? message.content.trim() : textBlocks(message?.content).join("").trim();
}
async function readErrorDetail(response: Response, secret: string): Promise<string> {
  try {
    const raw = await response.text();
    if (!raw) return "";
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const nested = parsed?.error as Record<string, unknown> | undefined;
      const message = (typeof nested?.message === "string" && nested.message) ||
        (typeof parsed?.message === "string" && parsed.message) || raw;
      return redactSecret(message, secret).slice(0, 200);
    } catch { return redactSecret(raw, secret).slice(0, 200); }
  } catch { return ""; }
}
function mapHttpError(provider: AiProviderId, status: number, detail: string): Error {
  const label = AI_PROVIDERS[provider].label, suffix = detail ? `: ${detail}` : "";
  if (status === 401 || status === 403)
    return new Error(`Authentication failed (HTTP ${status}). Check your ${label} API key.`);
  if (status === 404)
    return new Error(`Endpoint or model not found (HTTP 404). Check the model ID and endpoint URL.`);
  if (status === 400)
    return new Error(`Request rejected (HTTP 400)${suffix}. Check the model ID and request settings.`);
  if (status === 429)
    return new Error(`Rate limit or quota exceeded (HTTP 429)${suffix}. Wait and try again.`);
  if (status >= 500)
    return new Error(`${label} server error (HTTP ${status})${suffix}. Try again shortly.`);
  return new Error(`${label} request failed (HTTP ${status})${suffix}`);
}
async function fetchProviderJson(
  provider: AiProviderId, url: string, baseUrl: string, apiKey: string,
  init: RequestInit, options: AiCallOptions, defaultTimeoutMs: number,
): Promise<unknown> {
  const controller = new AbortController();
  let timedOut = false;
  const onCallerAbort = () => controller.abort();
  if (options.signal?.aborted) throw new Error("Request cancelled.");
  options.signal?.addEventListener("abort", onCallerAbort, { once: true });
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, options.timeoutMs ?? defaultTimeoutMs);
  let response: Response;
  try {
    response = await (options.fetchImpl ?? fetch)(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (timedOut) throw new Error("Request timed out.");
    if (options.signal?.aborted) throw new Error("Request cancelled.");
    if (error instanceof Error && error.name === "AbortError") throw new Error("Request cancelled.");
    const label = AI_PROVIDERS[provider].label, host = new URL(baseUrl).host;
    const proxyHint = isOpenCodeProvider(provider)
      ? " opencode.ai endpoints may require a CORS-enabled proxy from a browser." : "";
    throw new Error(`Could not reach ${label} (${host}). Check your network connection and browser CORS support.${proxyHint}`);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onCallerAbort);
  }
  if (!response.ok) throw mapHttpError(provider, response.status, await readErrorDetail(response, apiKey));
  try {
    return await response.json();
  } catch {
    throw new Error(`${AI_PROVIDERS[provider].label} returned an invalid or empty response.`);
  }
}
/** Send a prompt (optionally with an image) to the configured AI provider. */
export async function runAiPrompt(
  provider: AiProviderId, config: AiProviderConfig, req: AiPromptRequest, options: AiCallOptions = {},
): Promise<AiPromptResponse> {
  const wire = buildWireRequest(provider, config, req);
  const data = await fetchProviderJson(provider, wire.url, wire.baseUrl, wire.apiKey,
    { method: "POST", headers: wire.headers, body: wire.body }, options, 30_000);
  const text = extractText(wire.wire, data);
  if (!text) throw new Error(`${AI_PROVIDERS[provider].label} returned an invalid or empty response.`);
  return { text, provider, model: wire.model };
}
/** Verify API credentials, endpoint reachability, and model configuration. */
export async function testAiConnection(
  provider: AiProviderId, config: AiProviderConfig, options: AiCallOptions = {},
): Promise<AiConnectionResult> {
  const res = await runAiPrompt(provider, config, { prompt: "Reply with OK.", maxTokens: 16 },
    { timeoutMs: 15_000, ...options });
  return { ok: true, provider: res.provider, model: res.model,
    message: `Connected to ${AI_PROVIDERS[res.provider].label} (${res.model}).` };
}
const NON_VISION_PATTERN =
  /(?:embedding|whisper|tts|dall-e|moderation|audio|realtime|transcribe|imagen|veo|lyria|aqa|bison|gecko|sora|gpt-image|davinci|babbage)/i;
const OPENAI_VISION_PATTERN =
  /^(?:gpt-4o|gpt-4\.1|gpt-4-turbo|gpt-4-vision|gpt-5|chatgpt-4o|o1|o3|o4)/i;
const CLAUDE_VISION_PATTERN = /^claude-(?:3|4|sonnet|opus|haiku)/i;
const GEMINI_VISION_PATTERN = /^gemini-/i;
const GENERIC_VISION_PATTERN =
  /(?:qwen.*(?:-vl|vl-|omni)|^qvq|^kimi-k2\.5|^moonshot-v1-.*vision|^glm-\d+(?:\.\d+)?v|vision|pixtral|llava|internvl|minicpm-v)/i;
function readExplicitImageSupport(entry: Record<string, unknown>): boolean | null {
  if (typeof entry.vision === "boolean") return entry.vision;
  const caps = entry.capabilities;
  if (caps && typeof caps === "object" && !Array.isArray(caps)) {
    const cap = caps as Record<string, unknown>;
    if (typeof cap.vision === "boolean") return cap.vision;
    if (typeof cap.image === "boolean") return cap.image;
  }
  const arch = entry.architecture;
  const sources = [entry.input_modalities, entry.modalities,
    arch && typeof arch === "object" ? (arch as Record<string, unknown>).input_modalities : undefined];
  for (const list of sources) {
    if (Array.isArray(list) && list.every((m) => typeof m === "string")) return list.some((m) => /image|vision/i.test(m));
  }
  return null;
}
/** Determine whether a provider model entry likely supports image inputs. */
export function supportsImageInput(
  provider: AiProviderId, id: string, entry: Record<string, unknown> = {},
): boolean {
  const explicit = readExplicitImageSupport(entry);
  if (explicit !== null) return explicit;
  if (NON_VISION_PATTERN.test(id)) return false;
  if (provider === "gemini") {
    const methods = entry.supportedGenerationMethods;
    return (!Array.isArray(methods) || methods.includes("generateContent")) && GEMINI_VISION_PATTERN.test(id);
  }
  if (provider === "claude") return CLAUDE_VISION_PATTERN.test(id);
  if (provider === "openai") return OPENAI_VISION_PATTERN.test(id);
  return OPENAI_VISION_PATTERN.test(id) || CLAUDE_VISION_PATTERN.test(id) ||
    GEMINI_VISION_PATTERN.test(id) || GENERIC_VISION_PATTERN.test(id);
}
function parseModelEntries(
  provider: AiProviderId, data: unknown,
): Array<{ id: string; label: string; raw: Record<string, unknown> }> {
  const root = recordOf(data);
  const items: unknown[] = Array.isArray(data) ? data : ([root?.data, root?.models].find(Array.isArray) ?? []);
  const seen = new Set<string>();
  const out: Array<{ id: string; label: string; raw: Record<string, unknown> }> = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const rawId = typeof rec.id === "string" ? rec.id : typeof rec.name === "string" ? rec.name : "";
    const id = (provider === "gemini" ? rawId.replace(/^models\//, "") : rawId).trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const displaySource = [rec.display_name, rec.displayName].find((v) => typeof v === "string" && v.trim());
    const display = typeof displaySource === "string" ? displaySource.trim() : "";
    out.push({ id, label: display && display !== id ? `${id} (${display})` : id, raw: rec });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}
/** Fetch available models from the configured provider and filter to image-capable models. */
export async function listAiModels(
  provider: AiProviderId, config: AiProviderConfig, options: AiCallOptions = {},
): Promise<AiModelListResult> {
  const spec = AI_PROVIDERS[provider], apiKey = config.apiKey.trim();
  if (!apiKey) throw new Error(`Enter an API key for ${spec.label}.`);
  const baseUrl = normalizeBaseUrl(config.baseUrl, spec.defaultBaseUrl);
  const headers: Record<string, string> = provider === "claude"
    ? { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" }
    : provider === "gemini" ? { "x-goog-api-key": apiKey } : { Authorization: `Bearer ${apiKey}` };
  const data = await fetchProviderJson(provider, `${baseUrl}/models`, baseUrl, apiKey,
    { method: "GET", headers }, options, 15_000);
  const all = parseModelEntries(provider, data);
  if (all.length === 0) throw new Error(`${spec.label} returned no models.`);
  const vision = all.filter((entry) => supportsImageInput(provider, entry.id, entry.raw));
  return {
    provider,
    models: (vision.length ? vision : all).map(({ id, label }) => ({ id, label })),
    totalCount: all.length,
    filtered: vision.length > 0,
  };
}
