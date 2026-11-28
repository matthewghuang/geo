import * as Geom from "./geometry";
import type {
  Calibration,
  SceneCalibrationInput,
  Projection,
  Point,
  PhotoGeometryResults,
} from "./types";
const DEG = 180 / Math.PI;
export interface CrossCheck {
  label: "wheelbase" | "diagonal";
  reads: number;
  ref: number | null;
  delta?: number;
  pct?: number | null;
}
export interface GhostData {
  theta: number;
  g80: Point;
  gtip: Point;
  setback80: number;
  setbackTip: number;
  now80: number;
  nowTip: number;
  d80: number;
  dTip: number;
}
export function sceneCalibration(
  scene: SceneCalibrationInput,
): Calibration | null {
  var p = scene.points;
  if (!Geom || !p.rear || !p.front) return null;
  var cal = Geom.calibration(p.rear, p.front, scene.wheelbaseMm);
  var up = cal.up.y > 0 ? { x: -cal.up.x, y: -cal.up.y } : cal.up;
  var out = {
    mmPerPx: cal.mmPerPx,
    pxPerMm: cal.pxPerMm,
    forward: cal.forward,
    up: up,
    // Camera roll folded into (-90, 90]: a left-facing photo's raw ~180 deg
    // reads 0.0 for a level shot. Identity for right-facing photos (their raw
    // roll is atan2(forward.y, forward.x) with forward.x > 0, already in range).
    rollDeg: foldRoll(cal.rollDeg),
  };
  var blk = scene.calibration;
  if (blk.source === "diagonal") {
    var diag = Number(blk.diagonalMm);
    if (!(diag > 0) || !p.bb || !p.saddle) return null;
    var sBB = Geom.len(Geom.sub(p.saddle, p.bb));
    if (!(sBB > 0)) return null;
    out.mmPerPx = diag / sBB; // pxPerMm = |S - BB| px / diagonalMm
    out.pxPerMm = sBB / diag;
  }
  return out;
}
export function foldRoll(rollDeg: number): number {
  if (rollDeg > 90) return rollDeg - 180;
  if (rollDeg <= -90) return rollDeg + 180;
  return rollDeg;
}
export function getCal(scene: SceneCalibrationInput): Calibration | null {
  try {
    return sceneCalibration(scene);
  } catch {
    return null;
  }
}
export function crossCheckData(
  scene: SceneCalibrationInput,
): CrossCheck | null {
  var p = scene.points;
  if (!Geom || !p.rear || !p.front || !p.bb || !p.saddle) return null;
  var cal = getCal(scene);
  if (!cal) return null;
  var axlePx = Geom.len(Geom.sub(p.front, p.rear));
  var sBB = Geom.len(Geom.sub(p.saddle, p.bb));
  if (!(axlePx > 0 && sBB > 0)) return null;
  if (scene.calibration.source === "diagonal") {
    var impliedWheel = axlePx * cal.mmPerPx;
    var dW = impliedWheel - scene.wheelbaseMm;
    return {
      label: "wheelbase",
      reads: impliedWheel,
      ref: scene.wheelbaseMm,
      delta: dW,
      pct: scene.wheelbaseMm ? (dW / scene.wheelbaseMm) * 100 : null,
    };
  }
  var impliedDiag = sBB * cal.mmPerPx;
  if (!(
    scene.calibration.diagonalMm != null && scene.calibration.diagonalMm > 0
  ))
    return { label: "diagonal", reads: impliedDiag, ref: null };
  var dD = impliedDiag - scene.calibration.diagonalMm;
  return {
    label: "diagonal",
    reads: impliedDiag,
    ref: scene.calibration.diagonalMm,
    delta: dD,
    pct: (dD / scene.calibration.diagonalMm) * 100,
  };
}
export function currentResults(
  scene: SceneCalibrationInput,
): {
  e: number;
  d: number;
  q: Projection;
  roll: number;
  cal: Calibration;
} | null {
  var cal = getCal(scene),
    p = scene.points;
  if (!cal || !p.bb || !p.saddle) return null;
  return {
    e: Geom.eSTA(p.saddle, p.bb, cal),
    d: Geom.distanceMm(p.saddle, p.bb, cal),
    q: Geom.project(p.saddle, p.bb, cal),
    roll: cal.rollDeg,
    cal: cal,
  };
}
export function tipResults(
  scene: SceneCalibrationInput,
): (Projection & { dist: number }) | null {
  var cal = getCal(scene),
    p = scene.points;
  if (!cal || !p.bb || !p.tip) return null;
  var q = Geom.project(p.tip, p.bb, cal);
  return { ...q, dist: Geom.distanceMm(p.tip, p.bb, cal) };
}
export function stackReachResults(
  scene: SceneCalibrationInput,
  key: "headtube" | "bar",
): { stack: number; reach: number } | null {
  var cal = getCal(scene),
    p = scene.points;
  if (!cal || !p.bb || !p[key]) return null;
  var q = Geom.project(p[key], p.bb, cal);
  return { stack: q.height, reach: -q.setback };
}
export function photoGeometryResults(
  scene: SceneCalibrationInput,
): PhotoGeometryResults {
  const empty: PhotoGeometryResults = {
    frontCentreMm: null,
    chainstayMm: null,
    bbDropMm: null,
    seatTubeLengthMm: null,
    forkRakeMm: null,
    forkLengthMm: null,
    headTubeLengthMm: null,
    headTubeAngleDeg: null,
    effectiveSeatTubeAngleDeg: null,
    effectiveTopTubeMm: null,
    topTubeAngleDeg: null,
  };
  const p = scene.points;
  const cal = getCal(scene);
  if (!cal) return empty;
  const finite = (n: number): number | null => Number.isFinite(n) ? n : null;
  const angle = (dy: number, dx: number): number | null =>
    finite(Math.atan2(dy, dx) * DEG);
  const distance = (a: Point | null, b: Point | null): number | null => {
    if (!a || !b) return null;
    const mm = Geom.distanceMm(a, b, cal);
    return mm > 0 ? finite(mm) : null;
  };

  const result: PhotoGeometryResults = { ...empty };
  result.frontCentreMm = distance(p.front, p.bb);
  result.chainstayMm = distance(p.rear, p.bb);
  if (p.rear && p.bb)
    result.bbDropMm = finite(Geom.project(p.rear, p.bb, cal).height);
  result.seatTubeLengthMm = distance(p.seattop, p.bb);
  // Head tube bottom is a crown proxy, without a lower-headset correction.
  result.forkLengthMm = distance(p.front, p.headbottom);
  result.headTubeLengthMm = distance(p.headtube, p.headbottom);
  if (p.headtube && p.headbottom) {
    const axis = Geom.project(p.headbottom, p.headtube, cal);
    const dx = axis.h;
    const dy = -axis.height;
    const length = Math.hypot(dx, dy);
    if (length > 0) {
      result.headTubeAngleDeg = angle(dy, dx);
      if (p.front) {
        const axle = Geom.project(p.front, p.headbottom, cal);
        // Perpendicular steering-axis offset, positive toward the front.
        result.forkRakeMm = finite((axle.h * dy + axle.height * dx) / length);
      }
    }
  }
  if (p.seattop && p.bb) {
    const seat = Geom.project(p.seattop, p.bb, cal);
    if (Math.hypot(seat.setback, seat.height) > 0)
      result.effectiveSeatTubeAngleDeg = angle(seat.height, seat.setback);
    if (p.headtube && seat.height !== 0) {
      const head = Geom.project(p.headtube, p.bb, cal);
      const intersectionH = seat.h * head.height / seat.height;
      const dx = head.h - intersectionH;
      if (Number.isFinite(intersectionH) && Number.isFinite(dx))
        result.effectiveTopTubeMm = finite(Math.abs(dx));
    }
  }
  if (p.toprear && p.topfront) {
    const tube = Geom.project(p.topfront, p.toprear, cal);
    const dx = tube.h;
    const dy = tube.height;
    if (Math.hypot(dx, dy) > 0)
      result.topTubeAngleDeg = angle(dy, dx);
  }
  return result;
}

export function ghostData(
  scene: SceneCalibrationInput,
  theta: number,
): GhostData | null {
  var cal = getCal(scene),
    p = scene.points;
  if (!cal || !p.bb || !p.saddle || !p.tip) return null;
  var Rmm = Geom.distanceMm(p.saddle, p.bb, cal);
  var g80 = Geom.pointAtAngle(p.bb, cal, theta, Rmm);
  var off = Geom.sub(p.tip, p.saddle);
  var gtip = { x: g80.x + off.x, y: g80.y + off.y };
  var now80 = Geom.project(p.saddle, p.bb, cal);
  var nowTip = Geom.project(p.tip, p.bb, cal);
  var q80 = Geom.project(g80, p.bb, cal);
  var qTip = Geom.project(gtip, p.bb, cal);
  return {
    theta: theta,
    g80: g80,
    gtip: gtip,
    setback80: q80.setback,
    setbackTip: qTip.setback,
    now80: now80.setback,
    nowTip: nowTip.setback,
    d80: q80.setback - now80.setback,
    dTip: qTip.setback - nowTip.setback,
  };
}
export function crossCheckWarning(cc: CrossCheck | null): boolean {
  return cc?.pct != null && Math.abs(cc.pct) > 2;
}
