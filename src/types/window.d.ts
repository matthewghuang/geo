import type { CompareBike, Point } from "../domain/types";

export interface CompareHook {
  active: boolean;
  commonPxPerMm: number | null;
  origin: Point | null;
  refId: string | null;
  overlay: boolean;
  opacity: number;
  alignMode: string;
  view: { zoom: number; x: number; y: number };
  excluded: { id: string; name: string; reason: string }[];
  bikes: Array<
    Pick<
      CompareBike,
      | "id"
      | "name"
      | "color"
      | "included"
      | "pxPerMm"
      | "mmPerPx"
      | "eSTA"
      | "rollDeg"
      | "bb"
      | "pts"
      | "rayEnd"
      | "values"
    >
  >;
  photos: { ready: number; wanted: number };
}

declare global {
  interface Window {
    rotateScene?: (degrees: number) => void;
    __estaGhost: { tip: Point; point80: Point; theta: number } | null;
    __estaCompare: CompareHook;
    __estaPhotoSeq?: number;
    __estaCloseIDB?: () => void;
    __estaStorageWipe?: () => Promise<boolean>;
  }
}
