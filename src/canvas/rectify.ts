import type { AppSnapshot } from "../app/store";
import { bitmapSize, type AppRuntime, type SceneBitmap } from "../app/runtime";
import { buildRectifyTransform, warpRGBA, type RectifyTransform } from "../domain/rectify";

const DEFAULT_MAX_PIXELS = 4_000_000;
const EXPORT_MAX_PIXELS = 12_000_000;

interface SourcePixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  srcWidth: number;
  srcHeight: number;
  maxPixels: number;
}

const sourceCache = new WeakMap<SceneBitmap, SourcePixels>();

function readSourcePixels(img: SceneBitmap, maxPixels: number): SourcePixels | null {
  const { width: srcWidth, height: srcHeight } = bitmapSize(img);
  if (!(srcWidth > 0 && srcHeight > 0)) return null;
  const cached = sourceCache.get(img);
  if (cached && cached.srcWidth === srcWidth && cached.srcHeight === srcHeight && cached.maxPixels >= maxPixels) {
    return cached;
  }
  const scale = Math.min(1, Math.sqrt(maxPixels / (srcWidth * srcHeight)));
  const width = Math.max(1, Math.round(srcWidth * scale));
  const height = Math.max(1, Math.round(srcHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, width, height);
  const data = ctx.getImageData(0, 0, width, height).data;
  const entry: SourcePixels = { data, width, height, srcWidth, srcHeight, maxPixels };
  sourceCache.set(img, entry);
  return entry;
}

export function activeRectify(s: AppSnapshot, img: SceneBitmap | null): RectifyTransform | null {
  if (!img || !s.editor.flattenImage || s.editor.chartScene || !s.measurements.cal?.homography) return null;
  return buildRectifyTransform(s.measurements.cal, bitmapSize(img));
}

export function warpBitmap(
  img: SceneBitmap,
  rect: RectifyTransform,
  maxPixels = DEFAULT_MAX_PIXELS,
  srcLogicalSize?: { width: number; height: number },
): HTMLCanvasElement | null {
  const src = readSourcePixels(img, Math.max(maxPixels, DEFAULT_MAX_PIXELS));
  if (!src) return null;
  const logicalSrc = srcLogicalSize ?? { width: src.srcWidth, height: src.srcHeight };
  const scale = Math.min(1, Math.sqrt(maxPixels / (rect.width * rect.height)));
  const dw = Math.max(1, Math.round(rect.width * scale));
  const dh = Math.max(1, Math.round(rect.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = dw;
  canvas.height = dh;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const out = ctx.createImageData(dw, dh);
  warpRGBA(src.data, src.width, src.height, out.data, dw, dh, rect, logicalSrc);
  ctx.putImageData(out, 0, 0);
  return canvas;
}

export function getRectifiedImage(
  runtime: AppRuntime,
  img: SceneBitmap,
  rect: RectifyTransform,
  forExport = false,
): HTMLCanvasElement | null {
  const maxPixels = forExport ? EXPORT_MAX_PIXELS : DEFAULT_MAX_PIXELS;
  const cached = runtime.rectified;
  if (cached && cached.img === img && cached.key === rect.key && cached.maxPixels >= maxPixels) {
    return cached.canvas;
  }
  const canvas = warpBitmap(img, rect, maxPixels);
  if (!canvas) return null;
  runtime.rectified = { img, key: rect.key, maxPixels, canvas };
  return canvas;
}
