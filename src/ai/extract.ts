import { runAiPrompt, type AiCallOptions } from "./client";
import { parseImageDataUrl, type AiProviderConfig, type AiProviderId } from "./providers";
import { fields } from "../domain/chart-geometry";
import type { GeometryField, GeometryInputs } from "../domain/types";
export interface ChartExtractionRequest { imageDataUrl: string; frameSize?: string }
export interface ParsedChartExtraction { geometry: GeometryInputs; frameSize: string | null; warnings: string[]; extractedCount: number }
export interface ChartExtractionResult extends ParsedChartExtraction { provider: AiProviderId; model: string; rawText: string }
const SYSTEM_PROMPT = [
  "You extract bicycle frame geometry chart measurements from images into strict JSON.",
  "Return only one JSON object with no markdown fences and no surrounding prose.",
  "Use millimetres (mm) for all lengths (convert cm by multiplying by 10, inches by 25.4).",
  "Use degrees for all angles.",
  "Use positive bbDropMm when the bottom bracket is below the axle line, and negative for BB rise.",
  "Set any measurement not shown in the image to null. Never guess or invent values.",
  "Do not infer saddle or handlebar fit positions from frame geometry unless explicitly shown in the chart.",
].join(" ");
export function buildChartExtractionPrompt(frameSize?: string): { systemPrompt: string; prompt: string } {
  const target = frameSize?.trim() ?? "";
  const sizeInstruction = target
    ? `Extract the geometry for frame size "${target}". If that exact size is absent, pick the closest matching column/row and add a note in "warnings".`
    : 'If the chart shows multiple frame sizes, extract one size clearly and record the chosen size in "frameSize" and mention it in "warnings".';
  const schema = {
    frameSize: "string or null",
    geometry: Object.fromEntries(fields.map((key) => [key, "number or null"])),
    warnings: ["string"],
  };
  return {
    systemPrompt: SYSTEM_PROMPT,
    prompt: [
      "Extract bicycle geometry measurements from this chart image.",
      sizeInstruction,
      "Return JSON matching this exact schema:",
      JSON.stringify(schema, null, 2),
    ].join("\n\n"),
  };
}
const validJson = (text: string): string | null => { try { JSON.parse(text); return text; } catch { return null; } };
function extractJsonObjectText(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed && validJson(trimmed)) return trimmed;
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const fenced = fence ? validJson(fence[1].trim()) : null;
  if (fenced) return fenced;
  let start = -1, depth = 0, inString = false, escaped = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === "}" && depth > 0) {
      depth--;
      if (depth === 0 && start !== -1) {
        const candidate = validJson(trimmed.slice(start, i + 1));
        if (candidate) return candidate;
        start = -1;
      }
    }
  }
  throw new Error("AI response did not contain valid JSON.");
}
function parseFieldValue(key: GeometryField, value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`Invalid numeric value for ${key}.`);
    return value;
  }
  if (typeof value !== "string") throw new Error(`Invalid value type for ${key}.`);
  const trimmed = value.trim();
  if (!trimmed) return null;
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric)) throw new Error(`Invalid numeric value for ${key}.`);
  return numeric;
}
const asObject = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
export function parseChartExtractionResponse(rawText: string): ParsedChartExtraction {
  const root = asObject(JSON.parse(extractJsonObjectText(rawText)));
  if (!root) throw new Error("AI response must be a JSON object.");
  const source = asObject("geometry" in root ? root.geometry : root);
  if (!source) throw new Error("AI response is missing a valid geometry object.");
  const geometry = {} as GeometryInputs;
  let extractedCount = 0;
  for (const key of fields) {
    const value = parseFieldValue(key, source[key]);
    geometry[key] = value;
    if (value !== null) extractedCount++;
  }
  if (extractedCount === 0) throw new Error("No geometry measurements were found in the image.");
  const rawSize = root.frameSize;
  const frameSize = typeof rawSize === "string" && rawSize.trim()
    ? rawSize.trim()
    : typeof rawSize === "number" && Number.isFinite(rawSize) ? String(rawSize) : null;
  const warnings = Array.isArray(root.warnings)
    ? root.warnings.flatMap((item) => typeof item === "string" && item.trim() ? [item.trim()] : [])
    : [];
  return { geometry, frameSize, warnings, extractedCount };
}
/** Extract bicycle chart geometry measurements from an image using the configured AI provider. */
export async function extractChartFromImage(
  provider: AiProviderId, config: AiProviderConfig, req: ChartExtractionRequest, options: AiCallOptions = {},
): Promise<ChartExtractionResult> {
  parseImageDataUrl(req.imageDataUrl);
  const { systemPrompt, prompt } = buildChartExtractionPrompt(req.frameSize);
  const res = await runAiPrompt(provider, config,
    { systemPrompt, prompt, imageDataUrl: req.imageDataUrl, maxTokens: 1024 },
    { timeoutMs: 60_000, ...options });
  return {
    ...parseChartExtractionResponse(res.text),
    provider: res.provider,
    model: res.model,
    rawText: res.text,
  };
}
