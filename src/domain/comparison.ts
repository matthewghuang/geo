import * as Geom from "./geometry";
import { photoGeometryResults, sceneCalibration } from "./measurements";
import { POINT_KEYS } from "./types";
import type {
  BikeScene,
  Calibration,
  CompareBike,
  CompareModel,
  CompareSettings,
  CompareValues,
  PersistedTabRecord,
  Points,
} from "./types";
const KEYS = POINT_KEYS;
// Farthest-first OKLab spacing, with at least 4.5:1 opaque contrast on #23262a.
// Store sRGB hex so canvas, legend swatches, and PNG exports use the same colors.
export const CMP_PALETTE = [
  "#ffdd00",
  "#ff00ff",
  "#00aaee",
  "#ff5522",
  "#44aa00",
  "#ffbbff",
  "#00ffee",
  "#00ff00",
];
const CMP_MARGIN = 44,
  CMP_PX_MIN = 0.02,
  CMP_PX_MAX = 20;
export function cmpCalibrated(tab: PersistedTabRecord): boolean {
  const s = tab.scene;
  if (!s || !s.points.rear || !s.points.front || !s.points.bb) return false;
  try {
    return !!sceneCalibration(s);
  } catch {
    return false;
  }
}
export function cmpIsIncluded(id: string, settings: CompareSettings): boolean {
  return settings.included === null || settings.included.includes(id);
}
export function cmpSyncIncluded(
  tabs: readonly PersistedTabRecord[],
  settings: CompareSettings,
): string[] | null {
  return settings.included === null
    ? null
    : tabs
        .filter((t) => cmpCalibrated(t) && settings.included!.includes(t.id))
        .map((t) => t.id);
}
export function cmpMaterialize(
  tabs: readonly PersistedTabRecord[],
  settings: CompareSettings,
): string[] {
  return settings.included === null
    ? tabs.filter(cmpCalibrated).map((t) => t.id)
    : [...settings.included];
}
export function cmpValues(scene: BikeScene, cal: Calibration): CompareValues {
  var p = scene.points,
    bb = p.bb;
  var v: CompareValues = {
    eSTA: null,
    diagonalMm: null,
    setbackMm: null,
    tipSetbackMm: null,
    tipHeightMm: null,
    headtubeStackMm: null,
    headtubeReachMm: null,
    barStackMm: null,
    barReachMm: null,
    seatTubeAngleDeg: null,
    seatTubeLengthMm: null,
    bbDropMm: null,
    chainstayMm: null,
    headTubeAngleDeg: null,
  };
  if (!bb) return v;
  if (p.saddle) {
    v.eSTA = Geom.eSTA(p.saddle, bb, cal);
    v.diagonalMm = Geom.distanceMm(p.saddle, bb, cal);
    v.setbackMm = Geom.project(p.saddle, bb, cal).setback;
  }
  if (p.tip) {
    v.tipSetbackMm = Geom.project(p.tip, bb, cal).setback;
    v.tipHeightMm = Geom.distanceMm(p.tip, bb, cal);
  }
  var sr;
  if (p.headtube) {
    sr = Geom.project(p.headtube, bb, cal);
    v.headtubeStackMm = sr.height;
    v.headtubeReachMm = -sr.setback;
  }
  if (p.bar) {
    sr = Geom.project(p.bar, bb, cal);
    v.barStackMm = sr.height;
    v.barReachMm = -sr.setback;
  }
  const frame = scene.version === 7 ? scene.geometry : photoGeometryResults(scene);
  v.seatTubeAngleDeg = "seatTubeAngleDeg" in frame
    ? frame.seatTubeAngleDeg
    : frame.effectiveSeatTubeAngleDeg;
  v.seatTubeLengthMm = frame.seatTubeLengthMm;
  v.bbDropMm = frame.bbDropMm;
  v.chainstayMm = frame.chainstayMm;
  v.headTubeAngleDeg = frame.headTubeAngleDeg;
  return v;
}
export function compareModel(
  tabs: readonly PersistedTabRecord[],
  settings: CompareSettings,
  W = 800,
  H = 600,
): CompareModel {
  const bikes: CompareBike[] = [],
    excluded: CompareModel["excluded"] = [],
    drawn: CompareBike[] = [];
  let i: number, k: number;
  for (i = 0; i < tabs.length; i++) {
    var t = tabs[i],
      s = t.scene;
    var rec: CompareBike = {
      id: t.id,
      name: t.name,
      tab: t,
      color: CMP_PALETTE[i % CMP_PALETTE.length],
      included: false,
      pxPerMm: null,
      mmPerPx: null,
      eSTA: null,
      rollDeg: null,
      bb: null,
      pts: null,
      rayEnd: null,
      values: null,
      cal: null,
      scene: null,
      lp: null,
    };
    var cal: Calibration | null = null;
    try {
      if (s && s.points) cal = sceneCalibration(s);
    } catch (err) {
      cal = null;
    }
    if (!cal || !s || !s.points || !s.points.bb) {
      // no usable calibration (missing axles, bad wheelbase, or a diagonal
      // source without diagonal+b+s): never drawn, flagged in the legend
      excluded.push({ id: t.id, name: t.name, reason: "not calibrated" });
      bikes.push(rec);
      continue;
    }
    var bb = s.points.bb;
    const lp = {} as Points;
    for (k = 0; k < KEYS.length; k++) {
      const key = KEYS[k],
        p = s.points[key];
      if (!p) {
        lp[key] = null;
        continue;
      }
      const q = Geom.project(p, bb, cal); // folded-up cal -> rotation invariant
      lp[key] = { x: -q.setback, y: q.height };
    }
    rec.cal = cal;
    rec.scene = s;
    rec.lp = lp;
    rec.included = cmpIsIncluded(t.id, settings);
    rec.pxPerMm = cal.pxPerMm;
    rec.mmPerPx = cal.mmPerPx;
    rec.rollDeg = cal.rollDeg;
    rec.eSTA = s.points.saddle ? Geom.eSTA(s.points.saddle, bb, cal) : null;
    rec.values = cmpValues(s, cal);
    bikes.push(rec);
    if (rec.included) drawn.push(rec);
    else excluded.push({ id: t.id, name: t.name, reason: "excluded by user" });
  }
  // ---- auto-fit: union of the INCLUDED bikes' drawn local-mm bounding box
  var minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity,
    any = false;
  for (i = 0; i < drawn.length; i++) {
    for (k = 0; k < KEYS.length; k++) {
      var v = drawn[i].lp![KEYS[k]];
      if (!v) continue;
      any = true;
      if (v.x < minX) minX = v.x;
      if (v.x > maxX) maxX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.y > maxY) maxY = v.y;
    }
  }
  var PX, origin, spanX, spanY;
  if (!any) {
    spanX = 1000;
    spanY = 800;
    PX = 0.5;
    origin = { x: W / 2, y: H / 2 };
  } else {
    spanX = Math.max(1e-6, maxX - minX);
    spanY = Math.max(1e-6, maxY - minY);
    PX = Math.min((W - 2 * CMP_MARGIN) / spanX, (H - 2 * CMP_MARGIN) / spanY);
    PX = Math.min(CMP_PX_MAX, Math.max(CMP_PX_MIN, PX));
    origin = {
      x: W / 2 - ((minX + maxX) / 2) * PX,
      y: H / 2 + ((minY + maxY) / 2) * PX,
    };
  }
  var R = Math.max(28, 0.42 * Math.min(spanX * PX, spanY * PX));
  // canvas points + reference + eSTA ray end (all LOGICAL px, pre-view)
  var refId = null;
  for (i = 0; i < drawn.length; i++) {
    if (drawn[i].id === settings.reference) refId = drawn[i].id;
  }
  if (!refId && drawn.length) refId = drawn[0].id; // default = first included
  for (i = 0; i < bikes.length; i++) {
    var b = bikes[i];
    if (!b.lp) continue;
    b.bb = { x: origin.x, y: origin.y };
    b.pts = {} as Points;
    for (k = 0; k < KEYS.length; k++) {
      var lv = b.lp[KEYS[k]];
      b.pts[KEYS[k]] = lv
        ? { x: origin.x + lv.x * PX, y: origin.y - lv.y * PX }
        : null;
    }
    if (b.eSTA != null) {
      var th = (b.eSTA * Math.PI) / 180;
      b.rayEnd = {
        x: origin.x - R * 1.1 * PX * Math.cos(th),
        y: origin.y - R * 1.1 * PX * Math.sin(th),
      };
    }
  }
  return {
    W: W,
    H: H,
    PX: PX,
    origin: origin,
    R: R,
    bikes: bikes,
    excluded: excluded,
    drawn: drawn,
    refId: refId,
  };
}

export function compareDeltas(
  values: CompareValues,
  reference: CompareValues,
): CompareValues {
  const out = {} as CompareValues;
  for (const key of Object.keys(values) as (keyof CompareValues)[]) {
    const a = values[key],
      b = reference[key];
    out[key] = a == null || b == null ? null : a - b;
  }
  return out;
}
