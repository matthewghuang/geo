import type {
  BikeScene,
  ChartSceneV7,
  PhotoSceneV6,
  Point,
  SceneCalibrationInput,
} from "./types";
import { POINT_KEYS } from "./types";
import {
  currentResults,
  tipResults,
  stackReachResults,
  photoGeometryResults,
} from "./measurements";
import { build } from "./chart-geometry";
export interface PhotoSceneInput extends SceneCalibrationInput {
  photoName: string;
  rotationDeg: number;
}
export interface PhotoApplyContext {
  hasPhoto: boolean;
  allowNoPhoto?: boolean;
  photoName: string;
  rotationDeg: number;
  width?: number;
  height?: number;
  wheelbaseMm: number;
}
export type PhotoApplyResult =
  | { ok: false; notice: string }
  | { ok: true; scene: PhotoSceneV6; notice: string };
export type ImportSceneResult =
  | { ok: false; notice: string }
  | { ok: true; kind: "photo"; scene: PhotoSceneV6; notice: string }
  | {
      ok: true;
      kind: "chart";
      scene: ChartSceneV7;
      name: string;
      notice: string;
    };
function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}
export function norm180(deg: number): number {
  const n = ((((deg + 180) % 360) + 360) % 360) - 180;
  return n === -180 ? 180 : n;
}
export function stripExt(name: unknown): string {
  return String(name || "").replace(/\.[^.]*$/, "");
}
export function safeName(name: unknown): string {
  return String(name || "").replace(/[\\/:*?"<>|]+/g, "-") || "photo";
}
export function isChartScene(data: unknown): boolean {
  return record(data).source === "geometry-chart";
}
export function buildScene(
  input: PhotoSceneInput,
  chart?: ChartSceneV7 | null,
  name?: string,
): BikeScene {
  if (chart) return name === undefined ? chart : { ...chart, name };
  var res = currentResults(input);
  var tq = tipResults(input);
  var ht = stackReachResults(input, "headtube"),
    hb = stackReachResults(input, "bar"),
    geometry = photoGeometryResults(input);
  var p = input.points;
  var pt = function (q: Point | null) {
    return q ? { x: q.x, y: q.y } : null;
  };
  var r1 = function (v: number | null) {
    return v == null ? null : Math.round(v * 10) / 10;
  };
  return {
    version: 6,
    tool: "esta-photo-tool",
    photoName: input.photoName,
    // §15.4/§16.2: net bitmap rotation vs the photo as loaded, stored at
    // FULL precision (never rounded to 3 dp) so repeated
    // level/export/import cycles cannot accumulate drift — lets an import
    // map the points below into whatever orientation the display is in.
    imageRotationDeg: norm180(input.rotationDeg),
    wheelbaseMm: input.wheelbaseMm,
    calibration: {
      source:
        input.calibration.source === "diagonal" ? "diagonal" : "wheelbase",
      diagonalMm:
        input.calibration.diagonalMm != null && input.calibration.diagonalMm > 0
          ? input.calibration.diagonalMm
          : null,
    },
    points: {
      rear: pt(p.rear),
      front: pt(p.front),
      bb: pt(p.bb),
      saddle: pt(p.saddle),
      tip: pt(p.tip),
      headtube: pt(p.headtube),
      bar: pt(p.bar),
      headbottom: pt(p.headbottom),
      seattop: pt(p.seattop),
      toprear: pt(p.toprear),
      topfront: pt(p.topfront),
    },
    results: {
      eSTA: res ? r1(res.e) : null,
      diagonalMm: res ? r1(res.d) : null,
      setbackMm: res ? r1(res.q.setback) : null,
      heightMm: res ? r1(res.d) : null,
      rollDeg: res ? r1(res.roll) : null,
      tipSetbackMm: tq ? r1(tq.setback) : null,
      tipHeightMm: tq ? r1(tq.dist) : null,
      headtubeStackMm: ht ? r1(ht.stack) : null, // §13.4 (v5)
      headtubeReachMm: ht ? r1(ht.reach) : null,
      barStackMm: hb ? r1(hb.stack) : null,
      frontCentreMm: r1(geometry.frontCentreMm),
      chainstayMm: r1(geometry.chainstayMm),
      bbDropMm: r1(geometry.bbDropMm),
      seatTubeLengthMm: r1(geometry.seatTubeLengthMm),
      forkRakeMm: r1(geometry.forkRakeMm),
      forkLengthMm: r1(geometry.forkLengthMm),
      headTubeLengthMm: r1(geometry.headTubeLengthMm),
      headTubeAngleDeg: r1(geometry.headTubeAngleDeg),
      effectiveSeatTubeAngleDeg: r1(geometry.effectiveSeatTubeAngleDeg),
      effectiveTopTubeMm: r1(geometry.effectiveTopTubeMm),
      topTubeAngleDeg: r1(geometry.topTubeAngleDeg),
      barReachMm: hb ? r1(hb.reach) : null,
    },
  };
}

export function normalizePhotoScene(
  data: unknown,
  context: PhotoApplyContext,
): PhotoApplyResult {
  const src = record(data);
  if (
    src.tool !== "esta-photo-tool" ||
    ![1, 2, 3, 4, 5, 6].includes(Number(src.version)) ||
    typeof src.version !== "number"
  )
    return {
      ok: false,
      notice: "Import failed: not an eSTA photo tool v1/v2/v3/v4/v5/v6 file",
    };
  if (!context.hasPhoto && !context.allowNoPhoto)
    return { ok: false, notice: "Import: load the matching photo first" };
  const points = {} as PhotoSceneV6["points"];
  const sourcePoints = record(src.points);
  const delta = norm180(
    context.rotationDeg - (Number(src.imageRotationDeg) || 0),
  );
  const width = context.width || 0,
    height = context.height || 0;
  const radians = (delta * Math.PI) / 180,
    cs = Math.cos(radians),
    sn = Math.sin(radians);
  for (const key of POINT_KEYS) {
    const raw = sourcePoints[key];
    if (!raw) {
      points[key] = null;
      continue;
    }
    const q = record(raw),
      x = Number(q.x),
      y = Number(q.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      points[key] = null;
      continue;
    }
    if (Math.abs(delta) > 1e-9 && context.hasPhoto && width > 0 && height > 0) {
      const dx = x - width / 2,
        dy = y - height / 2;
      points[key] = {
        x: width / 2 + dx * cs - dy * sn,
        y: height / 2 + dx * sn + dy * cs,
      };
    } else points[key] = { x, y };
  }
  const wb = Number(src.wheelbaseMm),
    cal = record(src.calibration),
    dm = Number(cal.diagonalMm);
  const scene = buildScene({
    points,
    wheelbaseMm: Number.isFinite(wb) && wb > 0 ? wb : context.wheelbaseMm,
    calibration: {
      source: cal.source === "diagonal" ? "diagonal" : "wheelbase",
      diagonalMm: Number.isFinite(dm) && dm > 0 ? dm : null,
    },
    photoName: context.photoName,
    rotationDeg: context.rotationDeg,
  });
  // No chart argument was provided; this is always the photo serialization path.
  if (scene.version !== 6) throw new Error("Expected photo scene");
  const notice =
    src.photoName &&
    context.photoName &&
    stripExt(src.photoName) !== context.photoName
      ? 'Imported points are for "' +
        stripExt(src.photoName) +
        '" but the loaded photo is "' +
        context.photoName +
        '"'
      : "Imported " + stripExt(src.photoName || "session");
  return { ok: true, scene, notice };
}
export function importScene(
  text: string,
  context: PhotoApplyContext,
): ImportSceneResult {
  let data: unknown;
  try {
    data = JSON.parse(String(text));
  } catch {
    return { ok: false, notice: "Import failed: not valid JSON" };
  }
  if (isChartScene(data)) {
    const src = record(data);
    try {
      const scene = build(src.geometry);
      if (src.tool !== "esta-photo-tool" || src.version !== 7)
        throw new Error("Not an eSTA geometry-chart v7 file.");
      const name =
        typeof src.name === "string" && src.name.trim()
          ? src.name.trim()
          : "Imported chart";
      return {
        ok: true,
        kind: "chart",
        scene,
        name,
        notice: "Imported " + name,
      };
    } catch (err) {
      return {
        ok: false,
        notice:
          "Import failed: " +
          (err instanceof Error ? err.message : String(err)),
      };
    }
  }
  const result = normalizePhotoScene(data, context);
  return result.ok ? { ...result, kind: "photo" } : result;
}
