import { runAiPrompt, type AiCallOptions } from "./client";
import {
  parseImageDataUrl,
  type AiProviderConfig,
  type AiProviderId,
} from "./providers";
import { fields } from "../domain/chart-geometry";
import type { GeometryField, GeometryInputs } from "../domain/types";

export interface ChartExtractionRequest {
  imageDataUrl: string;
  frameSize?: string;
}

export interface ParsedChartExtraction {
  geometry: GeometryInputs;
  frameSize: string | null;
  warnings: string[];
  extractedCount: number;
}

export interface ChartExtractionResult extends ParsedChartExtraction {
  provider: AiProviderId;
  model: string;
  rawText: string;
}

const SYSTEM_PROMPT = [
  "You extract bicycle frame geometry chart measurements from images into strict JSON.",
  "Return only one JSON object with no markdown fences and no surrounding prose.",
  "Use millimetres (mm) for all lengths (convert cm by multiplying by 10, inches by 25.4).",
  "Use degrees for all angles.",
  "Use positive bbDropMm when the bottom bracket is below the axle line, and negative for BB rise.",
  "Set any measurement not shown in the image to null. Never guess or invent values.",
  "Do not infer saddle or handlebar fit positions from frame geometry unless explicitly shown in the chart.",
].join(" ");

export function buildChartExtractionPrompt(frameSize?: string): {
  systemPrompt: string;
  prompt: string;
} {
  const target = frameSize?.trim() ?? "";
  const sizeInstruction = target
    ? `Extract the geometry for frame size "${target}". If that exact size is absent, pick the closest matching column/row and add a note in "warnings".`
    : 'If the chart shows multiple frame sizes, extract one size clearly and record the chosen size in "frameSize" and mention it in "warnings".';

  const schema = {
    frameSize: "string or null",
    geometry: Object.fromEntries(fields.map((key) => [key, "number or null"])),
    warnings: ["string"],
  };

  const prompt = [
    "Extract bicycle geometry measurements from this chart image.",
    sizeInstruction,
    "Return JSON matching this exact schema:",
    JSON.stringify(schema, null, 2),
  ].join("\n\n");

  return { systemPrompt: SYSTEM_PROMPT, prompt };
}

function extractJsonObjectText(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("AI response did not contain valid JSON.");
  }

  // Direct JSON
  try {
    JSON.parse(trimmed);
    return trimmed;
  } catch {
    // Fall through to fence / balanced-object extraction.
  }

  // Markdown code fence
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenceMatch) {
    const inside = fenceMatch[1].trim();
    try {
      JSON.parse(inside);
      return inside;
    } catch {
      // Fall through to balanced-object scan.
    }
  }

  // First balanced JSON object in surrounding prose
  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === "}") {
      if (depth > 0) {
        depth--;
        if (depth === 0 && start !== -1) {
          const candidate = trimmed.slice(start, i + 1);
          try {
            JSON.parse(candidate);
            return candidate;
          } catch {
            start = -1;
          }
        }
      }
    }
  }

  throw new Error("AI response did not contain valid JSON.");
}

function parseFieldValue(key: GeometryField, value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error(`Invalid numeric value for ${key}.`);
    }
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const numeric = Number(trimmed);
    if (!Number.isFinite(numeric)) {
      throw new Error(`Invalid numeric value for ${key}.`);
    }
    return numeric;
  }
  throw new Error(`Invalid value type for ${key}.`);
}

export function parseChartExtractionResponse(
  rawText: string,
): ParsedChartExtraction {
  const jsonText = extractJsonObjectText(rawText);
  const parsed: unknown = JSON.parse(jsonText);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("AI response must be a JSON object.");
  }

  const root = parsed as Record<string, unknown>;
  const hasGeometryEnvelope = "geometry" in root;
  const source = hasGeometryEnvelope ? root.geometry : root;
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    throw new Error("AI response is missing a valid geometry object.");
  }
  const sourceRecord = source as Record<string, unknown>;

  const geometry = {} as GeometryInputs;
  let extractedCount = 0;
  for (const key of fields) {
    const val = parseFieldValue(key, sourceRecord[key]);
    geometry[key] = val;
    if (val !== null) extractedCount++;
  }

  if (extractedCount === 0) {
    throw new Error("No geometry measurements were found in the image.");
  }

  let frameSize: string | null = null;
  if (typeof root.frameSize === "string" && root.frameSize.trim()) {
    frameSize = root.frameSize.trim();
  } else if (
    typeof root.frameSize === "number" &&
    Number.isFinite(root.frameSize)
  ) {
    frameSize = String(root.frameSize);
  }

  const warnings: string[] = [];
  if (Array.isArray(root.warnings)) {
    for (const item of root.warnings) {
      if (typeof item === "string" && item.trim()) {
        warnings.push(item.trim());
      }
    }
  }

  return { geometry, frameSize, warnings, extractedCount };
}

/** Extract bicycle chart geometry measurements from an image using the configured AI provider. */
export async function extractChartFromImage(
  provider: AiProviderId,
  config: AiProviderConfig,
  req: ChartExtractionRequest,
  options: AiCallOptions = {},
): Promise<ChartExtractionResult> {
  // Validate data URL before making a network call.
  parseImageDataUrl(req.imageDataUrl);
  const { systemPrompt, prompt } = buildChartExtractionPrompt(req.frameSize);
  const res = await runAiPrompt(
    provider,
    config,
    {
      systemPrompt,
      prompt,
      imageDataUrl: req.imageDataUrl,
      maxTokens: 1024,
    },
    { timeoutMs: 60_000, ...options },
  );
  const parsed = parseChartExtractionResponse(res.text);
  return {
    ...parsed,
    provider: res.provider,
    model: res.model,
    rawText: res.text,
  };
}
