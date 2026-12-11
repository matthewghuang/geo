import type { PointKey, Points, WheelCircle } from "../domain/types";
import type { RectifyTransform } from "../domain/rectify";
export type SceneBitmap = HTMLImageElement | HTMLCanvasElement;
export interface PointHistoryEntry { points: Points; selected: PointKey | null }
export interface OverlayPhoto {
  blob: Blob; cnv: HTMLCanvasElement; iw: number; ih: number; rotationDeg: number;
  sourceWidth: number; sourceHeight: number;
  rect?: RectifyTransform | null; homographyKey?: string | null;
}
export interface AppRuntime {
  img: SceneBitmap | null; originalImg: SceneBitmap | null; originalBlob: Blob | null;
  restoringPhoto: boolean; levelSnap: { img: SceneBitmap; points: Points; rotationDeg: number; wheelCircle: WheelCircle | null; frontWheelCircle: WheelCircle | null } | null;
  view: { zoom: number; x: number; y: number }; pendingFit: boolean;
  canvas: HTMLCanvasElement | null; wrapper: HTMLElement | null; pointer: { x: number; y: number; inside: boolean };
  drag: { mode: "pan" | "marker" | "wheelPoint"; key?: PointKey; wheelIdx?: number; x: number; y: number; startX: number; startY: number } | null;
  spaceDown: boolean; pointDrag: { tabId: string; entry: PointHistoryEntry } | null; redraw: () => void;
  generation: number; started: boolean; disposed: boolean; overlays: Map<string, OverlayPhoto>;
  overlayBusy: boolean; logicalWidth: number; logicalHeight: number; dpr: number; photoSeq: number; fitKey: string;
  decodeCleanups: Set<() => void>; timers: Set<ReturnType<typeof setTimeout>>;
  rectified: { img: SceneBitmap; key: string; maxPixels: number; canvas: HTMLCanvasElement } | null;
}
export function createRuntime(): AppRuntime {
  return {
    img: null, originalImg: null, originalBlob: null, restoringPhoto: false, levelSnap: null,
    view: { zoom: 1, x: 0, y: 0 }, pendingFit: false, canvas: null, wrapper: null, pointer: { x: 0, y: 0, inside: false },
    drag: null, spaceDown: false, pointDrag: null, redraw: () => {}, generation: 0, started: false, disposed: false,
    overlays: new Map(), overlayBusy: false, logicalWidth: 800, logicalHeight: 600, dpr: 1, photoSeq: 0, fitKey: "",
    decodeCleanups: new Set(), timers: new Set(),
    rectified: null,
  };
}
export function invalidateDecodes(runtime: AppRuntime): void {
  runtime.generation++;
  runtime.restoringPhoto = false;
  for (const cancel of runtime.decodeCleanups) cancel();
  runtime.decodeCleanups.clear();
}
export function bitmapSize(img: SceneBitmap): { width: number; height: number } {
  const isImage = typeof HTMLImageElement !== "undefined" && img instanceof HTMLImageElement;
  return isImage
    ? { width: (img as HTMLImageElement).naturalWidth || img.width, height: (img as HTMLImageElement).naturalHeight || img.height }
    : { width: img.width, height: img.height };
}
