import type { BikeScene, ChartSceneV7, PhotoSceneV6, Point, SceneCalibrationInput, PhotoGeometryResults } from "./types";
import { POINT_KEYS } from "./types";
import { currentResults, getCal, tipResults, stackReachResults, photoGeometryResults } from "./measurements";
import { build } from "./chart-geometry";
export interface PhotoSceneInput extends SceneCalibrationInput { photoName: string; rotationDeg: number }
export interface PhotoApplyContext {
  hasPhoto: boolean; allowNoPhoto?: boolean; photoName: string; rotationDeg: number; width?: number; height?: number;
}
export type PhotoApplyResult =
  | { ok: false; notice: string }
  | { ok: true; scene: PhotoSceneV6; notice: string };
export type ImportSceneResult =
  | { ok: false; notice: string }
  | { ok: true; kind: "photo"; scene: PhotoSceneV6; notice: string }
  | { ok: true; kind: "chart"; scene: ChartSceneV7; name: string; notice: string };

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? value as Record<string, unknown> : {};

export function norm180(deg: number): number {
  const n = ((((deg + 180) % 360) + 360) % 360) - 180;
  return n === -180 ? 180 : n;
}
export const stripExt = (name: unknown): string => String(name || "").replace(/\.[^.]*$/, "");
export const safeName = (name: unknown): string => String(name || "").replace(/[\\/:*?"<>|]+/g, "-") || "photo";
const isChartScene = (data: unknown) => record(data).source === "geometry-chart";

function referenceFields(cal: Record<string, unknown>) {
  const length = Number(cal.referenceLengthMm), offset = Number(cal.referenceOffsetMm), distance = Number(cal.referenceDistanceMm);
  return {
    ...(Number.isFinite(length) && length > 0 ? { referenceLengthMm: length } : {}),
    ...(Number.isFinite(offset) && offset !== 0 ? { referenceOffsetMm: offset } : {}),
    ...(Number.isFinite(distance) && distance > 0 ? { referenceDistanceMm: distance } : {}),
  };
}

export function buildScene(input: PhotoSceneInput, chart?: null, name?: string): PhotoSceneV6;
export function buildScene(input: PhotoSceneInput, chart: ChartSceneV7, name?: string): ChartSceneV7;
export function buildScene(input: PhotoSceneInput, chart?: ChartSceneV7 | null, name?: string): BikeScene;
export function buildScene(input: PhotoSceneInput, chart?: ChartSceneV7 | null, name?: string): BikeScene {
  if (chart) return name === undefined ? chart : { ...chart, name };
  const cal = getCal(input);
  const res = currentResults(input, cal), tq = tipResults(input, cal);
  const ht = stackReachResults(input, "headtube", cal), hb = stackReachResults(input, "bar", cal);
  const geo = photoGeometryResults(input, cal), p = input.points;
  const pt = (q: Point | null) => q ? { x: q.x, y: q.y } : null;
  const r1 = (v: number | null) => v == null ? null : Math.round(v * 10) / 10;
  const points = Object.fromEntries(POINT_KEYS.map(k => [k, pt(p[k])])) as PhotoSceneV6["points"];
  const rounded = Object.fromEntries(Object.entries(geo).map(([k, v]) => [k, r1(v)])) as unknown as PhotoGeometryResults;
  return {
    version: 6, tool: "esta-photo-tool", photoName: input.photoName,
    // Net bitmap rotation vs the loaded photo is stored at full precision.
    imageRotationDeg: norm180(input.rotationDeg),
    ...(input.imageSize && input.imageSize.width > 0 && input.imageSize.height > 0
      ? { imageSize: { width: input.imageSize.width, height: input.imageSize.height } } : {}),
    calibration: {
      source: input.calibration.source,
      diagonalMm: input.calibration.diagonalMm != null && input.calibration.diagonalMm > 0 ? input.calibration.diagonalMm : null,
      ...referenceFields(input.calibration),
      ...(input.calibration.wheelBsdMm != null && input.calibration.wheelBsdMm > 0
        ? { wheelBsdMm: input.calibration.wheelBsdMm } : {}),
      ...(input.calibration.wheelGHeightMm != null && Number.isFinite(input.calibration.wheelGHeightMm) && input.calibration.wheelGHeightMm >= 0
        ? { wheelGHeightMm: input.calibration.wheelGHeightMm } : {}),
      ...(input.calibration.focalLength35mm != null && Number.isFinite(input.calibration.focalLength35mm) && input.calibration.focalLength35mm >= 8 && input.calibration.focalLength35mm <= 2000
        ? { focalLength35mm: input.calibration.focalLength35mm } : {}),
      ...(input.calibration.wheelCircle && input.calibration.wheelCircle.radiusPx > 0
        ? {
            wheelCircle: {
              center: { ...input.calibration.wheelCircle.center },
              radiusPx: input.calibration.wheelCircle.radiusPx,
              ...(input.calibration.wheelCircle.points?.length
                ? { points: input.calibration.wheelCircle.points.map((pt) => ({ x: pt.x, y: pt.y })) } : {}),
              ...(input.calibration.wheelCircle.ovalizationPct != null
                ? { ovalizationPct: input.calibration.wheelCircle.ovalizationPct } : {}),
              ...(input.calibration.wheelCircle.ellipse
                ? { ellipse: { ...input.calibration.wheelCircle.ellipse } } : {}),
            },
          } : {}),
      ...(input.calibration.frontWheelCircle && input.calibration.frontWheelCircle.radiusPx > 0
        ? {
            frontWheelCircle: {
              center: { ...input.calibration.frontWheelCircle.center },
              radiusPx: input.calibration.frontWheelCircle.radiusPx,
              ...(input.calibration.frontWheelCircle.points?.length
                ? { points: input.calibration.frontWheelCircle.points.map((pt) => ({ x: pt.x, y: pt.y })) } : {}),
              ...(input.calibration.frontWheelCircle.ovalizationPct != null
                ? { ovalizationPct: input.calibration.frontWheelCircle.ovalizationPct } : {}),
              ...(input.calibration.frontWheelCircle.ellipse
                ? { ellipse: { ...input.calibration.frontWheelCircle.ellipse } } : {}),
            },
          } : {}),
      ...(input.calibration.flattenImage ? { flattenImage: true } : {}),
    },
    points,
    results: {
      eSTA: res ? r1(res.e) : null, diagonalMm: res ? r1(res.d) : null,
      setbackMm: res ? r1(res.q.setback) : null, heightMm: res ? r1(res.d) : null,
      ...(res?.spindleDistanceMm != null ? { spindleHeightMm: Math.round(res.spindleDistanceMm * 10) / 10 } : {}),
      rollDeg: res ? r1(res.roll) : null,
      tipSetbackMm: tq ? r1(tq.setback) : null, tipHeightMm: tq ? r1(tq.dist) : null,
      headtubeStackMm: ht ? r1(ht.stack) : null, headtubeReachMm: ht ? r1(ht.reach) : null,
      barStackMm: hb ? r1(hb.stack) : null, ...rounded, barReachMm: hb ? r1(hb.reach) : null,
    },
  };
}

export function normalizePhotoScene(data: unknown, context: PhotoApplyContext): PhotoApplyResult {
  const src = record(data);
  if (src.tool !== "esta-photo-tool" || ![1, 2, 3, 4, 5, 6].includes(Number(src.version)) || typeof src.version !== "number")
    return { ok: false, notice: "Import failed: not an eSTA photo tool v1/v2/v3/v4/v5/v6 file" };
  if (!context.hasPhoto && !context.allowNoPhoto)
    return { ok: false, notice: "Import: load the matching photo first" };
  const sourcePoints = record(src.points);
  const delta = norm180(context.rotationDeg - (Number(src.imageRotationDeg) || 0));
  const width = context.width || 0, height = context.height || 0;
  const radians = delta * Math.PI / 180, cs = Math.cos(radians), sn = Math.sin(radians);
  const rotate = Math.abs(delta) > 1e-9 && context.hasPhoto && width > 0 && height > 0;
  const points = Object.fromEntries(POINT_KEYS.map(key => {
    const raw = sourcePoints[key];
    if (!raw) return [key, null];
    const q = record(raw), x = Number(q.x), y = Number(q.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return [key, null];
    if (!rotate) return [key, { x, y }];
    const dx = x - width / 2, dy = y - height / 2;
    return [key, { x: width / 2 + dx * cs - dy * sn, y: height / 2 + dx * sn + dy * cs }];
  })) as PhotoSceneV6["points"];
  const cal = record(src.calibration), dm = Number(cal.diagonalMm);
  const wbsd = Number(cal.wheelBsdMm);
  const wg = cal.wheelGHeightMm == null || cal.wheelGHeightMm === "" ? undefined : Number(cal.wheelGHeightMm);
  const f35 = cal.focalLength35mm == null || cal.focalLength35mm === "" ? undefined : Number(cal.focalLength35mm);
  const parseWheelCircle = (rawVal: unknown): PhotoSceneV6["calibration"]["wheelCircle"] => {
    const rawCircle = record(rawVal), rawCenter = record(rawCircle.center);
    const cx = Number(rawCenter.x), cy = Number(rawCenter.y), cr = Number(rawCircle.radiusPx);
    if (!(Number.isFinite(cx) && Number.isFinite(cy) && Number.isFinite(cr) && cr > 0)) return null;
    const rotPt = (x: number, y: number): Point => {
      if (!rotate) return { x, y };
      const dx = x - width / 2, dy = y - height / 2;
      return { x: width / 2 + dx * cs - dy * sn, y: height / 2 + dx * sn + dy * cs };
    };
    const rawPts = Array.isArray(rawCircle.points)
      ? rawCircle.points.map((item) => {
          const q = record(item), x = Number(q.x), y = Number(q.y);
          return Number.isFinite(x) && Number.isFinite(y) ? rotPt(x, y) : null;
        }).filter((item): item is Point => item !== null)
      : undefined;
    const oval = rawCircle.ovalizationPct == null || rawCircle.ovalizationPct === "" ? NaN : Number(rawCircle.ovalizationPct);
    const rawEl = record(rawCircle.ellipse);
    const rx = Number(rawEl.rx), ry = Number(rawEl.ry), angleRad = Number(rawEl.angleRad);
    const ellipse = Number.isFinite(rx) && rx > 0 && Number.isFinite(ry) && ry > 0 && Number.isFinite(angleRad)
      ? { rx, ry, angleRad: rotate ? angleRad + radians : angleRad }
      : undefined;
    return {
      center: rotPt(cx, cy),
      radiusPx: cr,
      ...(rawPts && rawPts.length ? { points: rawPts } : {}),
      ...(Number.isFinite(oval) ? { ovalizationPct: oval } : {}),
      ...(ellipse ? { ellipse } : {}),
    };
  };
  const wheelCircle = parseWheelCircle(cal.wheelCircle);
  const frontWheelCircle = parseWheelCircle(cal.frontWheelCircle);
  const rawImgSize = record(src.imageSize);
  const sw = Number(rawImgSize.width), sh = Number(rawImgSize.height);
  const imageSize = width > 0 && height > 0 ? { width, height }
    : (Number.isFinite(sw) && sw > 0 && Number.isFinite(sh) && sh > 0 ? { width: sw, height: sh } : undefined);
  const scene = buildScene({
    points,
    ...(imageSize ? { imageSize } : {}),
    calibration: {
      source: cal.source === "reference" ? "reference"
        : cal.source === "diagonal" || (cal.source === "wheelbase" && Number.isFinite(dm) && dm > 0) ? "diagonal" : "wheel",
      diagonalMm: Number.isFinite(dm) && dm > 0 ? dm : null,
      ...referenceFields(cal),
      wheelBsdMm: Number.isFinite(wbsd) && wbsd > 0 ? wbsd : null,
      ...(wg !== undefined && Number.isFinite(wg) && wg >= 0 ? { wheelGHeightMm: wg } : {}),
      ...(f35 !== undefined && Number.isFinite(f35) && f35 >= 8 && f35 <= 2000 ? { focalLength35mm: f35 } : {}),
      wheelCircle,
      frontWheelCircle,
      ...(cal.flattenImage === true ? { flattenImage: true } : {}),
    },
    photoName: context.photoName, rotationDeg: context.rotationDeg,
  }) as PhotoSceneV6;
  const notice = src.photoName && context.photoName && stripExt(src.photoName) !== context.photoName
    ? `Imported points are for "${stripExt(src.photoName)}" but the loaded photo is "${context.photoName}"`
    : "Imported " + stripExt(src.photoName || "session");
  const needsCalibration = scene.calibration.source === "wheel" && !wheelCircle && !frontWheelCircle &&
    (cal.source === "wheelbase" || (cal.source == null && Number(src.wheelbaseMm) > 0));
  return {
    ok: true, scene,
    notice: needsCalibration
      ? `${notice}. Wheelbase calibration is no longer supported. Calibrate from a rim or enter the saddle diagonal.`
      : notice,
  };
}

export function importScene(text: string, context: PhotoApplyContext): ImportSceneResult {
  let data: unknown;
  try { data = JSON.parse(String(text)); } catch { return { ok: false, notice: "Import failed: not valid JSON" }; }
  if (isChartScene(data)) {
    const src = record(data);
    try {
      const scene = build(src.geometry);
      if (src.tool !== "esta-photo-tool" || src.version !== 7)
        throw new Error("Not an eSTA geometry-chart v7 file.");
      const name = typeof src.name === "string" && src.name.trim() ? src.name.trim() : "Imported chart";
      return { ok: true, kind: "chart", scene, name, notice: "Imported " + name };
    } catch (err) {
      return { ok: false, notice: "Import failed: " + (err instanceof Error ? err.message : String(err)) };
    }
  }
  const result = normalizePhotoScene(data, context);
  return result.ok ? { ...result, kind: "photo" } : result;
}
