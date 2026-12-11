export interface Point { x: number; y: number }
export const POINT_KEYS = [
  "rear", "front", "bb", "saddle", "tip", "headtube", "bar", "headbottom", "seattop", "toprear", "topfront",
  "referenceStart", "referenceEnd",
] as const;
export type PointKey = (typeof POINT_KEYS)[number];
export type Points = Record<PointKey, Point | null>;
export type ScaleSource = "diagonal" | "wheel" | "reference";
export type WheelPreset = "700c" | "650b" | "26" | "custom";
export type WheelTarget = "rear" | "front";
export interface WheelEllipse { rx: number; ry: number; angleRad: number }
export interface WheelCircle { center: Point; radiusPx: number; points?: Point[]; ovalizationPct?: number | null; ellipse?: WheelEllipse }
export interface ParallaxCalibration {
  origin: Point; uRear: number; uFront: number; sRear: number; sFront: number; parallaxPct: number;
}
export interface HomographyCalibration {
  H?: number[]; invH: number[]; h3: [number, number, number]; W: number;
  cx: number; cy: number; forward: Point; up: Point; yawDeg: number; pitchDeg: number; rmsPx: number;
}
export interface Calibration {
  mmPerPx: number; pxPerMm: number; forward: Point; up: Point; rollDeg: number;
  parallax?: ParallaxCalibration;
  homography?: HomographyCalibration;
}
export interface Projection { h: number; v: number; setback: number; height: number }
export interface SceneCalibrationInput {
  points: Points; imageSize?: { width: number; height: number } | null; calibration: {
    source: ScaleSource; diagonalMm: number | null;
    referenceLengthMm?: number | null; referenceOffsetMm?: number; referenceDistanceMm?: number | null;
    wheelBsdMm?: number | null; wheelGHeightMm?: number | null; focalLength35mm?: number | null;
    wheelCircle?: WheelCircle | null; frontWheelCircle?: WheelCircle | null; flattenImage?: boolean;
  };
}
export interface SceneResults {
  eSTA: number | null; diagonalMm: number | null; setbackMm: number | null; heightMm: number | null;
  rollDeg: number | null; tipSetbackMm: number | null; tipHeightMm: number | null;
  headtubeStackMm: number | null; headtubeReachMm: number | null; barStackMm: number | null; barReachMm: number | null;
}
export interface PhotoGeometryResults {
  frontCentreMm: number | null; chainstayMm: number | null; bbDropMm: number | null;
  seatTubeLengthMm: number | null; forkRakeMm: number | null; forkLengthMm: number | null;
  headTubeLengthMm: number | null; headTubeAngleDeg: number | null;
  effectiveSeatTubeAngleDeg: number | null; effectiveTopTubeMm: number | null; topTubeAngleDeg: number | null;
}
export interface PhotoSceneV6 extends SceneCalibrationInput {
  version: 6; tool: "esta-photo-tool"; photoName: string; imageRotationDeg: number;
  results: SceneResults & PhotoGeometryResults & { spindleHeightMm?: number };
}
export type GeometryField =
  | "stackMm" | "reachMm" | "wheelbaseMm" | "chainstayMm" | "bbDropMm"
  | "seatTubeAngleDeg" | "seatTubeLengthMm" | "headTubeAngleDeg" | "headTubeLengthMm" | "effectiveTopTubeMm"
  | "saddleDiagonalMm" | "saddleAngleDeg" | "headsetTopStackMm" | "headsetSpacerStackMm" | "stemStackMm"
  | "stemAngleDeg" | "stemLengthMm" | "barStackMm" | "barReachMm";
export type FitField =
  | "headsetTopStackMm" | "headsetSpacerStackMm" | "stemStackMm" | "stemAngleDeg" | "stemLengthMm"
  | "saddleDiagonalMm" | "saddleAngleDeg" | "barStackMm" | "barReachMm";
export type GeometryInputs = Record<GeometryField, number | null>;
export interface ChartSceneV7 {
  version: 7; tool: "esta-photo-tool"; source: "geometry-chart"; name?: string;
  photoName: string; imageRotationDeg: number; wheelbaseMm: number;
  points: Points; calibration: { source: "chart"; diagonalMm: null };
  geometry: GeometryInputs;
  frame: {
    seatTop: Point | null; headBottom: Point | null; headsetTop?: Point | null; spacerTop?: Point | null;
    stemClamp?: Point | null; steererTop?: Point | null; stemEnd?: Point | null;
  };
  imageSize: { width: number; height: number }; results: SceneResults;
}
export type BikeScene = PhotoSceneV6 | ChartSceneV7;
export interface PhotoRecord { blob: Blob | null; type: string; name: string; width: number; height: number }
export interface PersistedTabRecord {
  id: string; name: string; createdAt: number; updatedAt: number; scene: BikeScene | null; photo: PhotoRecord | null;
}
export interface TabRecord extends PersistedTabRecord { pendingScene: BikeScene | null }
export interface CompareSettings {
  included: string[] | null; reference: string | null; overlay: boolean; opacity: number; alignMode: "axle";
}
export type CompareValues = Omit<SceneResults, "heightMm" | "rollDeg"> &
  Pick<GeometryInputs, "seatTubeAngleDeg" | "seatTubeLengthMm" | "bbDropMm" | "chainstayMm" | "headTubeAngleDeg">;
export interface CompareBike {
  id: string; name: string; tab: PersistedTabRecord; color: string; included: boolean;
  pxPerMm: number | null; mmPerPx: number | null; eSTA: number | null; rollDeg: number | null;
  bb: Point | null; pts: Points | null; rayEnd: Point | null; values: CompareValues | null;
  cal: Calibration | null; scene: BikeScene | null; lp: Points | null;
}
export interface CompareModel {
  W: number; H: number; PX: number; origin: Point; R: number; bikes: CompareBike[];
  excluded: { id: string; name: string; reason: string }[]; drawn: CompareBike[]; refId: string | null;
}
