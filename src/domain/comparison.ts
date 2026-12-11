import * as Geom from "./geometry";
import { centerlineAxle, centerlineBB, photoGeometryResults, sceneCalibration } from "./measurements";
import { POINT_KEYS } from "./types";
import type {
  BikeScene, Calibration, CompareBike, CompareModel, CompareSettings, CompareValues, PersistedTabRecord, Points,
} from "./types";
const KEYS = POINT_KEYS;
const DEG = 180 / Math.PI;
// Farthest-first OKLab spacing, with at least 4.5:1 opaque contrast on #23262a.
const PALETTE = ["#ffdd00", "#ff00ff", "#00aaee", "#ff5522", "#44aa00", "#ffbbff", "#00ffee", "#00ff00"];
const MARGIN = 44, PX_MIN = 0.02, PX_MAX = 20;
const NULL_VALUES: CompareValues = {
  eSTA: null, diagonalMm: null, setbackMm: null, tipSetbackMm: null, tipHeightMm: null,
  headtubeStackMm: null, headtubeReachMm: null, barStackMm: null, barReachMm: null,
  seatTubeAngleDeg: null, seatTubeLengthMm: null, bbDropMm: null, chainstayMm: null, headTubeAngleDeg: null,
};

const localPoints = (points: Points, bb: NonNullable<Points["bb"]>, cal: Calibration): Points =>
  Object.fromEntries(KEYS.map(key => {
    const p = key === "bb" ? bb
      : key === "rear" || key === "front" ? centerlineAxle(key, points[key], cal)
      : points[key];
    if (!p) return [key, null];
    const q = Geom.project(p, bb, cal);
    return [key, Number.isFinite(q.setback) && Number.isFinite(q.height)
      ? { x: -q.setback, y: q.height } : null];
  })) as Points;

function valuesFrom(scene: BikeScene, lp: Points, cal: Calibration): CompareValues {
  const v: CompareValues = { ...NULL_VALUES };
  const { saddle, tip, headtube, bar } = lp;
  if (saddle) {
    v.eSTA = Math.atan2(saddle.y, -saddle.x) * DEG; v.diagonalMm = Math.hypot(saddle.x, saddle.y); v.setbackMm = -saddle.x;
  }
  if (tip) { v.tipSetbackMm = -tip.x; v.tipHeightMm = Math.hypot(tip.x, tip.y); }
  if (headtube) { v.headtubeStackMm = headtube.y; v.headtubeReachMm = headtube.x; }
  if (bar) { v.barStackMm = bar.y; v.barReachMm = bar.x; }
  const g = scene.version === 7 ? scene.geometry : photoGeometryResults(scene, cal);
  v.seatTubeAngleDeg = "seatTubeAngleDeg" in g ? g.seatTubeAngleDeg : g.effectiveSeatTubeAngleDeg;
  Object.assign(v, { seatTubeLengthMm: g.seatTubeLengthMm, bbDropMm: g.bbDropMm, chainstayMm: g.chainstayMm, headTubeAngleDeg: g.headTubeAngleDeg });
  return v;
}

export function cmpCalibrated(tab: PersistedTabRecord): boolean {
  const s = tab.scene;
  if (!s || !s.points.rear || !s.points.front || !s.points.bb) return false;
  try { return !!sceneCalibration(s); } catch { return false; }
}
const isIncluded = (id: string, settings: CompareSettings) =>
  settings.included === null || settings.included.includes(id);

export function cmpSyncIncluded(tabs: readonly PersistedTabRecord[], settings: CompareSettings): string[] | null {
  return settings.included === null ? null
    : tabs.filter(t => cmpCalibrated(t) && settings.included!.includes(t.id)).map(t => t.id);
}

export function cmpMaterialize(tabs: readonly PersistedTabRecord[], settings: CompareSettings): string[] {
  return settings.included === null
    ? tabs.filter(cmpCalibrated).map(t => t.id)
    : [...settings.included];
}

export function cmpValues(scene: BikeScene, cal: Calibration): CompareValues {
  const bb = centerlineBB(scene.points.bb, cal);
  return bb ? valuesFrom(scene, localPoints(scene.points, bb, cal), cal) : { ...NULL_VALUES };
}

export function compareModel(tabs: readonly PersistedTabRecord[], settings: CompareSettings, W = 800, H = 600): CompareModel {
  const bikes: CompareBike[] = [], excluded: CompareModel["excluded"] = [], drawn: CompareBike[] = [];
  tabs.forEach((t, i) => {
    const s = t.scene;
    const rec: CompareBike = {
      id: t.id, name: t.name, tab: t, color: PALETTE[i % PALETTE.length], included: false,
      pxPerMm: null, mmPerPx: null, eSTA: null, rollDeg: null, bb: null, pts: null, rayEnd: null, values: null, cal: null, scene: null, lp: null,
    };
    let cal: Calibration | null = null;
    try { if (s && s.points) cal = sceneCalibration(s); } catch { cal = null; }
    const bb = cal && s ? centerlineBB(s.points.bb, cal) : null;
    if (!cal || !s || !bb) {
      // no usable calibration: never drawn, flagged in the legend
      excluded.push({ id: t.id, name: t.name, reason: "not calibrated" });
      bikes.push(rec);
      return;
    }
    const lp = localPoints(s.points, bb, cal);
    rec.cal = cal; rec.scene = s; rec.lp = lp; rec.included = isIncluded(t.id, settings);
    rec.pxPerMm = cal.pxPerMm; rec.mmPerPx = cal.mmPerPx; rec.rollDeg = cal.rollDeg;
    rec.values = valuesFrom(s, lp, cal);
    rec.eSTA = rec.values.eSTA;
    bikes.push(rec);
    if (rec.included) drawn.push(rec);
    else excluded.push({ id: t.id, name: t.name, reason: "excluded by user" });
  });

  // Auto-fit: union of the INCLUDED bikes' drawn local-mm bounding box.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, any = false;
  for (const b of drawn) for (const k of KEYS) {
    const v = b.lp![k];
    if (!v) continue;
    any = true;
    minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x); minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
  }
  let spanX: number, spanY: number, PX: number, origin: CompareModel["origin"];
  if (!any) {
    spanX = 1000; spanY = 800; PX = 0.5; origin = { x: W / 2, y: H / 2 };
  } else {
    spanX = Math.max(1e-6, maxX - minX); spanY = Math.max(1e-6, maxY - minY);
    PX = Math.min((W - 2 * MARGIN) / spanX, (H - 2 * MARGIN) / spanY);
    PX = Math.min(PX_MAX, Math.max(PX_MIN, PX));
    origin = { x: W / 2 - (minX + maxX) / 2 * PX, y: H / 2 + (minY + maxY) / 2 * PX };
  }
  const R = Math.max(28, 0.42 * Math.min(spanX * PX, spanY * PX));
  const refId = drawn.find(b => b.id === settings.reference)?.id ?? drawn[0]?.id ?? null;

  // Canvas points + eSTA ray end (all LOGICAL px, pre-view).
  for (const b of bikes) {
    if (!b.lp) continue;
    b.bb = { x: origin.x, y: origin.y };
    b.pts = Object.fromEntries(KEYS.map(k => {
      const lv = b.lp![k];
      return [k, lv ? { x: origin.x + lv.x * PX, y: origin.y - lv.y * PX } : null];
    })) as Points;
    if (b.eSTA != null) {
      const th = b.eSTA * Math.PI / 180;
      b.rayEnd = { x: origin.x - R * 1.1 * PX * Math.cos(th), y: origin.y - R * 1.1 * PX * Math.sin(th) };
    }
  }
  return { W, H, PX, origin, R, bikes, excluded, drawn, refId };
}

export function compareDeltas(values: CompareValues, reference: CompareValues): CompareValues {
  return Object.fromEntries(Object.keys(values).map(key => {
    const k = key as keyof CompareValues, a = values[k], b = reference[k];
    return [key, a == null || b == null ? null : a - b];
  })) as CompareValues;
}
