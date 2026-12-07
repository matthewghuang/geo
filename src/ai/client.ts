import {
  AI_PROVIDERS,
  isOpenCodeProvider,
  normalizeBaseUrl,
  parseImageDataUrl,
  redactSecret,
  type AiProviderConfig,
  type AiProviderId,
} from "./providers";

export interface AiPromptRequest {
  prompt: string;
  systemPrompt?: string;
  imageDataUrl?: string;
  maxTokens?: number;
}

export interface AiCallOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface AiPromptResponse {
  text: string;
  provider: AiProviderId;
  model: string;
}

export interface AiConnectionResult {
  ok: true;
  provider: AiProviderId;
  model: string;
  message: string;
}

export interface AiModelOption {
  id: string;
  label: string;
}

export interface AiModelListResult {
  provider: AiProviderId;
  models: AiModelOption[];
  totalCount: number;
  filtered: boolean;
}

type WireFormat = "openai" | "openai-responses" | "claude" | "gemini";

interface WireRequest {
  wire: WireFormat;
  url: string;
  headers: Record<string, string>;
  body: string;
  model: string;
  apiKey: string;
  baseUrl: string;
}

function wireFormatFor(provider: AiProviderId, model: string): WireFormat {
  if (provider !== "opencode-zen" && provider !== "opencode-go") {
    return provider;
  }
  if (/^(claude-|qwen|minimax)/i.test(model)) return "claude";
  if (/^gemini-/i.test(model)) return "gemini";
  if (provider === "opencode-zen" && /^(gpt-5|o1|o3|o4)/i.test(model))
    return "openai-responses";
  return "openai";
}

function buildWireRequest(
  provider: AiProviderId,
  config: AiProviderConfig,
  req: AiPromptRequest,
): WireRequest {
  const spec = AI_PROVIDERS[provider];
  const apiKey = config.apiKey.trim();
  if (!apiKey) throw new Error(`Enter an API key for ${spec.label}.`);
  const model = config.model.trim();
  if (!model) throw new Error("Enter a model identifier.");
  const baseUrl = normalizeBaseUrl(config.baseUrl, spec.defaultBaseUrl);
  const maxTokens = req.maxTokens ?? 1024;
  const wire = wireFormatFor(provider, model);

  if (wire === "claude") {
    const content = req.imageDataUrl
      ? (() => {
          const img = parseImageDataUrl(req.imageDataUrl);
          return [
            {
              type: "image",
              source: {
                type: "base64",
                media_type: img.mimeType,
                data: img.data,
              },
            },
            { type: "text", text: req.prompt },
          ];
        })()
      : req.prompt;
    const headers: Record<string, string> = {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    };
    if (provider === "claude") {
      headers["anthropic-dangerous-direct-browser-access"] = "true";
    } else {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    const payload: Record<string, unknown> = {
      model,
      max_tokens: maxTokens,
      messages: [{ role: "user", content }],
    };
    if (req.systemPrompt) payload.system = req.systemPrompt;
    return {
      wire,
      url: `${baseUrl}/messages`,
      headers,
      body: JSON.stringify(payload),
      model,
      apiKey,
      baseUrl,
    };
  }

  if (wire === "gemini") {
    const parts: Record<string, unknown>[] = [{ text: req.prompt }];
    if (req.imageDataUrl) {
      const img = parseImageDataUrl(req.imageDataUrl);
      parts.push({
        inlineData: { mimeType: img.mimeType, data: img.data },
      });
    }
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    };
    if (isOpenCodeProvider(provider)) {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    const payload: Record<string, unknown> = {
      contents: [{ role: "user", parts }],
      generationConfig: { maxOutputTokens: maxTokens },
    };
    if (req.systemPrompt) {
      payload.systemInstruction = { parts: [{ text: req.systemPrompt }] };
    }
    return {
      wire,
      url: `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`,
      headers,
      body: JSON.stringify(payload),
      model,
      apiKey,
      baseUrl,
    };
  }

  if (wire === "openai-responses") {
    const content = req.imageDataUrl
      ? [
          { type: "input_text", text: req.prompt },
          { type: "input_image", image_url: req.imageDataUrl },
        ]
      : req.prompt;
    const input: Record<string, unknown>[] = [];
    if (req.systemPrompt) {
      input.push({ role: "system", content: req.systemPrompt });
    }
    input.push({ role: "user", content });
    return {
      wire,
      url: `${baseUrl}/responses`,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        max_output_tokens: maxTokens,
        input,
      }),
      model,
      apiKey,
      baseUrl,
    };
  }

  const messages: Record<string, unknown>[] = [];
  if (req.systemPrompt) {
    messages.push({ role: "system", content: req.systemPrompt });
  }
  const userContent = req.imageDataUrl
    ? [
        { type: "text", text: req.prompt },
        { type: "image_url", image_url: { url: req.imageDataUrl } },
      ]
    : req.prompt;
  messages.push({ role: "user", content: userContent });

  return {
    wire,
    url: `${baseUrl}/chat/completions`,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ model, max_tokens: maxTokens, messages }),
    model,
    apiKey,
    baseUrl,
  };
}

function extractText(wire: WireFormat, data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const root = data as Record<string, unknown>;
  if (wire === "claude") {
    if (!Array.isArray(root.content)) return "";
    return root.content
      .filter(
        (block): block is { type: string; text: string } =>
          !!block &&
          typeof block === "object" &&
          (block as Record<string, unknown>).type === "text" &&
          typeof (block as Record<string, unknown>).text === "string",
      )
      .map((block) => block.text)
      .join("")
      .trim();
  }
  if (wire === "gemini") {
    const candidates = Array.isArray(root.candidates) ? root.candidates : [];
    const first = candidates[0] as Record<string, unknown> | undefined;
    const content = first?.content as Record<string, unknown> | undefined;
    const parts = Array.isArray(content?.parts) ? content.parts : [];
    return parts
      .filter(
        (part): part is { text: string } =>
          !!part &&
          typeof part === "object" &&
          typeof (part as Record<string, unknown>).text === "string",
      )
      .map((part) => part.text)
      .join("")
      .trim();
  }
  if (wire === "openai-responses") {
    if (typeof root.output_text === "string") return root.output_text.trim();
    const output = Array.isArray(root.output) ? root.output : [];
    const parts: string[] = [];
    for (const item of output) {
      if (!item || typeof item !== "object") continue;
      const content = (item as Record<string, unknown>).content;
      if (!Array.isArray(content)) continue;
      for (const block of content) {
        if (
          block &&
          typeof block === "object" &&
          typeof (block as Record<string, unknown>).text === "string"
        ) {
          parts.push((block as { text: string }).text);
        }
      }
    }
    return parts.join("").trim();
  }
  const choices = Array.isArray(root.choices) ? root.choices : [];
  const first = choices[0] as Record<string, unknown> | undefined;
  const message = first?.message as Record<string, unknown> | undefined;
  if (typeof message?.content === "string") return message.content.trim();
  if (Array.isArray(message?.content)) {
    return message.content
      .filter(
        (part): part is { type?: string; text: string } =>
          !!part &&
          typeof part === "object" &&
          typeof (part as Record<string, unknown>).text === "string",
      )
      .map((part) => part.text)
      .join("")
      .trim();
  }
  return "";
}

async function readErrorDetail(
  response: Response,
  secret: string,
): Promise<string> {
  try {
    const raw = await response.text();
    if (!raw) return "";
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const nested = parsed?.error as Record<string, unknown> | undefined;
      const msg =
        (typeof nested?.message === "string" && nested.message) ||
        (typeof parsed?.message === "string" && parsed.message) ||
        raw;
      return redactSecret(msg, secret).slice(0, 200);
    } catch {
      return redactSecret(raw, secret).slice(0, 200);
    }
  } catch {
    return "";
  }
}

function mapHttpError(
  provider: AiProviderId,
  status: number,
  detail: string,
): Error {
  const label = AI_PROVIDERS[provider].label;
  const suffix = detail ? `: ${detail}` : "";
  if (status === 401 || status === 403) {
    return new Error(
      `Authentication failed (HTTP ${status}). Check your ${label} API key.`,
    );
  }
  if (status === 404) {
    return new Error(
      `Endpoint or model not found (HTTP 404). Check the model ID and endpoint URL.`,
    );
  }
  if (status === 400) {
    return new Error(
      `Request rejected (HTTP 400)${suffix}. Check the model ID and request settings.`,
    );
  }
  if (status === 429) {
    return new Error(
      `Rate limit or quota exceeded (HTTP 429)${suffix}. Wait and try again.`,
    );
  }
  if (status >= 500) {
    return new Error(
      `${label} server error (HTTP ${status})${suffix}. Try again shortly.`,
    );
  }
  return new Error(`${label} request failed (HTTP ${status})${suffix}`);
}

async function fetchProviderJson(
  provider: AiProviderId,
  url: string,
  baseUrl: string,
  apiKey: string,
  init: RequestInit,
  options: AiCallOptions,
  defaultTimeoutMs: number,
): Promise<unknown> {
  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? defaultTimeoutMs;
  const controller = new AbortController();
  let timedOut = false;

  const onCallerAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) {
      throw new Error("Request cancelled.");
    }
    options.signal.addEventListener("abort", onCallerAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let response: Response;
  try {
    response = await fetchFn(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (timedOut) throw new Error("Request timed out.");
    if (options.signal?.aborted) throw new Error("Request cancelled.");
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("Request cancelled.");
    }
    const label = AI_PROVIDERS[provider].label;
    const host = new URL(baseUrl).host;
    const proxyHint = isOpenCodeProvider(provider)
      ? " opencode.ai endpoints may require a CORS-enabled proxy from a browser."
      : "";
    throw new Error(
      `Could not reach ${label} (${host}). Check your network connection and browser CORS support.${proxyHint}`,
    );
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onCallerAbort);
  }

  if (!response.ok) {
    const detail = await readErrorDetail(response, apiKey);
    throw mapHttpError(provider, response.status, detail);
  }

  try {
    return await response.json();
  } catch {
    throw new Error(
      `${AI_PROVIDERS[provider].label} returned an invalid or empty response.`,
    );
  }
}

/** Send a prompt (optionally with an image) to the configured AI provider. */
export async function runAiPrompt(
  provider: AiProviderId,
  config: AiProviderConfig,
  req: AiPromptRequest,
  options: AiCallOptions = {},
): Promise<AiPromptResponse> {
  const wireReq = buildWireRequest(provider, config, req);
  const data = await fetchProviderJson(
    provider,
    wireReq.url,
    wireReq.baseUrl,
    wireReq.apiKey,
    {
      method: "POST",
      headers: wireReq.headers,
      body: wireReq.body,
    },
    options,
    30_000,
  );
  const text = extractText(wireReq.wire, data);
  if (!text) {
    throw new Error(
      `${AI_PROVIDERS[provider].label} returned an invalid or empty response.`,
    );
  }
  return { text, provider, model: wireReq.model };
}

/** Verify API credentials, endpoint reachability, and model configuration. */
export async function testAiConnection(
  provider: AiProviderId,
  config: AiProviderConfig,
  options: AiCallOptions = {},
): Promise<AiConnectionResult> {
  const res = await runAiPrompt(
    provider,
    config,
    { prompt: "Reply with OK.", maxTokens: 16 },
    { timeoutMs: 15_000, ...options },
  );
  return {
    ok: true,
    provider: res.provider,
    model: res.model,
    message: `Connected to ${AI_PROVIDERS[res.provider].label} (${res.model}).`,
  };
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
    const capRec = caps as Record<string, unknown>;
    if (typeof capRec.vision === "boolean") return capRec.vision;
    if (typeof capRec.image === "boolean") return capRec.image;
  }
  const modalitySources: unknown[] = [
    entry.input_modalities,
    entry.modalities,
    entry.architecture && typeof entry.architecture === "object"
      ? (entry.architecture as Record<string, unknown>).input_modalities
      : undefined,
  ];
  for (const list of modalitySources) {
    if (Array.isArray(list) && list.every((item) => typeof item === "string")) {
      return list.some((m) => /image|vision/i.test(m));
    }
  }
  return null;
}

/** Determine whether a provider model entry likely supports image inputs. */
export function supportsImageInput(
  provider: AiProviderId,
  id: string,
  entry: Record<string, unknown> = {},
): boolean {
  const explicit = readExplicitImageSupport(entry);
  if (explicit !== null) return explicit;

  if (NON_VISION_PATTERN.test(id)) return false;

  if (provider === "gemini") {
    const methods = entry.supportedGenerationMethods;
    if (Array.isArray(methods) && !methods.includes("generateContent")) {
      return false;
    }
    return GEMINI_VISION_PATTERN.test(id);
  }
  if (provider === "claude") {
    return CLAUDE_VISION_PATTERN.test(id);
  }
  if (provider === "openai") {
    return OPENAI_VISION_PATTERN.test(id);
  }
  // OpenCode Zen / Go aggregate multiple model families.
  return (
    OPENAI_VISION_PATTERN.test(id) ||
    CLAUDE_VISION_PATTERN.test(id) ||
    GEMINI_VISION_PATTERN.test(id) ||
    GENERIC_VISION_PATTERN.test(id)
  );
}

function parseModelEntries(
  provider: AiProviderId,
  data: unknown,
): Array<{ id: string; label: string; raw: Record<string, unknown> }> {
  const items: unknown[] = Array.isArray(data)
    ? data
    : data && typeof data === "object"
      ? Array.isArray((data as Record<string, unknown>).data)
        ? ((data as Record<string, unknown>).data as unknown[])
        : Array.isArray((data as Record<string, unknown>).models)
          ? ((data as Record<string, unknown>).models as unknown[])
          : []
      : [];

  const seen = new Set<string>();
  const out: Array<{ id: string; label: string; raw: Record<string, unknown> }> = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const rawId =
      typeof rec.id === "string"
        ? rec.id
        : typeof rec.name === "string"
          ? rec.name
          : "";
    const id = (provider === "gemini" ? rawId.replace(/^models\//, "") : rawId).trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const display =
      typeof rec.display_name === "string" && rec.display_name.trim()
        ? rec.display_name.trim()
        : typeof rec.displayName === "string" && rec.displayName.trim()
          ? rec.displayName.trim()
          : "";
    const label = display && display !== id ? `${id} (${display})` : id;
    out.push({ id, label, raw: rec });
  }
  out.sort((a, b) => a.id.localeCompare(b.id));
  return out;
}

/** Fetch available models from the configured provider and filter to image-capable models. */
export async function listAiModels(
  provider: AiProviderId,
  config: AiProviderConfig,
  options: AiCallOptions = {},
): Promise<AiModelListResult> {
  const spec = AI_PROVIDERS[provider];
  const apiKey = config.apiKey.trim();
  if (!apiKey) throw new Error(`Enter an API key for ${spec.label}.`);
  const baseUrl = normalizeBaseUrl(config.baseUrl, spec.defaultBaseUrl);

  const headers: Record<string, string> = {};
  if (provider === "claude") {
    headers["x-api-key"] = apiKey;
    headers["anthropic-version"] = "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
  } else if (provider === "gemini") {
    headers["x-goog-api-key"] = apiKey;
  } else {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const data = await fetchProviderJson(
    provider,
    `${baseUrl}/models`,
    baseUrl,
    apiKey,
    { method: "GET", headers },
    options,
    15_000,
  );

  const all = parseModelEntries(provider, data);
  if (all.length === 0) {
    throw new Error(`${spec.label} returned no models.`);
  }
  const vision = all.filter((entry) =>
    supportsImageInput(provider, entry.id, entry.raw),
  );
  if (vision.length > 0) {
    return {
      provider,
      models: vision.map(({ id, label }) => ({ id, label })),
      totalCount: all.length,
      filtered: true,
    };
  }
  return {
    provider,
    models: all.map(({ id, label }) => ({ id, label })),
    totalCount: all.length,
    filtered: false,
  };
}
