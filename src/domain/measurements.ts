import * as Geom from "./geometry";
import { fitDualWheelHomography, MIN_HOMOGRAPHY_SPREAD_DEG, rimAngularSpreadDeg } from "./homography";
import { solveLinear } from "./linalg";
import type { Calibration, ChartSceneV7, SceneCalibrationInput, Projection, Point, PointKey, PhotoGeometryResults, WheelCircle, WheelEllipse } from "./types";
const DEG = 180 / Math.PI;
export const WHEEL_G_HEIGHT_MM = 5.5;
export const WHEEL_PRESETS = [
  { id: "700c", label: "700c (622)", bsdMm: 622 },
  { id: "650b", label: "650b (584)", bsdMm: 584 },
  { id: "26", label: '26" (559)', bsdMm: 559 },
] as const;
export function effectiveWheelGHeightMm(gHeightMm: number | null | undefined): number | null {
  if (gHeightMm == null) return WHEEL_G_HEIGHT_MM;
  return Number.isFinite(gHeightMm) && gHeightMm >= 0 ? gHeightMm : null;
}
export function wheelOuterDiameterMm(bsdMm: number, gHeightMm: number = WHEEL_G_HEIGHT_MM): number {
  return bsdMm + gHeightMm * 2;
}
export interface WheelOvalizationWarning { level: "moderate" | "high"; message: string }
function fitEllipse(points: Point[], refCenter: Point, scale: number): { center: Point; ellipse: WheelEllipse } | null {
  if (points.length < 6 || !(scale > 1e-6)) return null;
  const AtA = Array.from({ length: 5 }, () => new Array<number>(5).fill(0));
  const Atb = new Array<number>(5).fill(0);
  for (const p of points) {
    const u = (p.x - refCenter.x) / scale;
    const v = (p.y - refCenter.y) / scale;
    const row = [u * u, u * v, v * v, u, v];
    for (let i = 0; i < 5; i++) {
      Atb[i] += row[i];
      for (let j = 0; j < 5; j++) AtA[i][j] += row[i] * row[j];
    }
  }
  const coef = solveLinear(AtA, Atb, 1e-12);
  if (!coef) return null;
  const [A, B, C, D, E] = coef;
  const disc = 4 * A * C - B * B;
  if (!(disc > 1e-6 && A > 0 && C > 0)) return null;
  const u0 = (B * E - 2 * C * D) / disc;
  const v0 = (B * D - 2 * A * E) / disc;
  if (!(Math.hypot(u0, v0) < 0.35)) return null;
  const rhs = 1 + A * u0 * u0 + B * u0 * v0 + C * v0 * v0;
  if (!(rhs > 1e-6)) return null;
  const tr = A + C, diff = Math.hypot(A - C, B);
  const lam1 = (tr - diff) / 2, lam2 = (tr + diff) / 2;
  if (!(lam1 > 1e-6 && lam2 > 1e-6)) return null;
  const rx = Math.sqrt(rhs / lam1) * scale;
  const ry = Math.sqrt(rhs / lam2) * scale;
  if (!(Number.isFinite(rx) && Number.isFinite(ry) && rx > 0 && ry > 0 && rx / ry <= 1.4)) return null;
  const angleRad = Math.abs(B) < 1e-12 ? (A <= C ? 0 : Math.PI / 2) : Math.atan2(lam1 - A, B / 2);
  const center = { x: refCenter.x + u0 * scale, y: refCenter.y + v0 * scale };
  const ca = Math.cos(angleRad), sa = Math.sin(angleRad);
  let elSq = 0, ciSq = 0;
  for (const p of points) {
    const dx = p.x - center.x, dy = p.y - center.y;
    const lx = (dx * ca + dy * sa) / rx;
    const ly = (-dx * sa + dy * ca) / ry;
    const normErr = Math.abs(Math.hypot(lx, ly) - 1);
    if (normErr > 0.25) return null;
    const errEl = normErr * ((rx + ry) / 2);
    elSq += errEl * errEl;
    const errCi = Math.hypot(p.x - refCenter.x, p.y - refCenter.y) - scale;
    ciSq += errCi * errCi;
  }
  const elRms = Math.sqrt(elSq / points.length);
  const ciRms = Math.sqrt(ciSq / points.length);
  // Only switch from circle to ellipse when points genuinely deviate from a circle and the ellipse substantially improves fit.
  if (!(ciRms > scale * 0.008 && elRms < ciRms * 0.6)) return null;
  return { center, ellipse: { rx, ry, angleRad } };
}
export function fitWheelCircle(points: Point[]): WheelCircle | null {
  const n = points.length;
  if (n < 3) return null;
  let mx = 0, my = 0;
  for (const p of points) { mx += p.x; my += p.y; }
  mx /= n; my /= n;
  let suu = 0, suv = 0, svv = 0, suuu = 0, suvv = 0, svvv = 0, suuv = 0;
  for (const p of points) {
    const u = p.x - mx, v = p.y - my;
    const uu = u * u, vv = v * v;
    suu += uu; suv += u * v; svv += vv;
    suuu += uu * u; suvv += u * vv; svvv += vv * v; suuv += uu * v;
  }
  const det = suu * svv - suv * suv;
  if (!(Math.abs(det) > 1e-6)) return null;
  const b1 = 0.5 * (suuu + suvv), b2 = 0.5 * (svvv + suuv);
  const uc = (b1 * svv - b2 * suv) / det;
  const vc = (suu * b2 - suv * b1) / det;
  const center = { x: mx + uc, y: my + vc };
  let rSum = 0, rMin = Infinity, rMax = 0;
  for (const p of points) {
    const r = Math.hypot(p.x - center.x, p.y - center.y);
    rSum += r;
    if (r < rMin) rMin = r;
    if (r > rMax) rMax = r;
  }
  const radiusPx = rSum / n;
  if (!(Number.isFinite(radiusPx) && radiusPx > 0)) return null;
  const copyPts = points.map((p) => ({ x: p.x, y: p.y }));
  if (n >= 6 && rimAngularSpreadDeg(points, center) >= MIN_HOMOGRAPHY_SPREAD_DEG) {
    const el = fitEllipse(points, center, radiusPx);
    if (el) {
      const { rx, ry } = el.ellipse;
      const ovalizationPct = Math.abs(rx - ry) < 1e-9 * rx ? 0 : ((rx - ry) / ((rx + ry) / 2)) * 100;
      return { center: el.center, radiusPx: rx, points: copyPts, ovalizationPct, ellipse: el.ellipse };
    }
  }
  const ovalizationPct = n >= 4 ? ((rMax - rMin) / radiusPx) * 100 : null;
  return { center, radiusPx, points: copyPts, ovalizationPct };
}
export function wheelOvalizationWarning(ovalizationPct: number | null | undefined): WheelOvalizationWarning | null {
  if (ovalizationPct == null || !Number.isFinite(ovalizationPct) || ovalizationPct < 2) return null;
  const pct = ovalizationPct.toFixed(1);
  if (ovalizationPct >= 5) {
    return {
      level: "high",
      message: `Rim is ${pct}% ovalized — strong fisheye distortion or camera angle; calibration may be inaccurate`,
    };
  }
  return {
    level: "moderate",
    message: `Rim is ${pct}% ovalized — possible fisheye distortion or camera angle`,
  };
}
export function wheelCalibrationWarning(
  cal: Calibration | null,
  ovalizationPct: number | null | undefined,
): WheelOvalizationWarning | null {
  if (cal?.homography) {
    const rms = cal.homography.rmsPx;
    if (!Number.isFinite(rms) || rms < 3) return null;
    const txt = rms.toFixed(1);
    if (rms >= 6) {
      return {
        level: "high",
        message: `Rim fit RMS is ${txt} px — check for lens distortion or misclicked rim points`,
      };
    }
    return {
      level: "moderate",
      message: `Rim fit RMS is ${txt} px — possible lens distortion or imprecise rim click`,
    };
  }
  return wheelOvalizationWarning(ovalizationPct);
}
export const REAR_AXLE_OFFSET_MM = 75;
export const FRONT_AXLE_OFFSET_MM = 55;
export const BB_OFFSET_MM = 75;

export function centerlineBB(spindle: Point | null, cal: Calibration): Point | null {
  if (!spindle || !cal.homography) return spindle;
  const world = Geom.unprojectPoint(spindle, cal, BB_OFFSET_MM);
  return world ? Geom.worldToImage(world.x, world.y, cal) : null;
}

export function centerlineAxle(target: "rear" | "front", clicked: Point | null, cal: Calibration): Point | null {
  if (!cal.homography) return clicked;
  return Geom.worldToImage(target === "front" ? cal.homography.W : 0, 0, cal);
}
export interface WheelAxleOffset { center: Point; px: number; mm: number | null }
export interface WheelAxleCheck { rear: WheelAxleOffset | null; front: WheelAxleOffset | null; warn: boolean }
export function estimatedAxlePoint(target: "rear" | "front", wc: WheelCircle, cal: Calibration | null): Point {
  if (cal?.homography) {
    const X = target === "front" ? cal.homography.W : 0;
    const Z = target === "front" ? FRONT_AXLE_OFFSET_MM : REAR_AXLE_OFFSET_MM;
    const pt = Geom.worldToImage(X, 0, cal, Z);
    if (pt) return pt;
  }
  return wc.center;
}
export function wheelAxleCheck(scene: SceneCalibrationInput, cal: Calibration | null): WheelAxleCheck | null {
  const rearCircle = scene.calibration.wheelCircle;
  const frontCircle = scene.calibration.frontWheelCircle;
  const one = (target: "rear" | "front", marker: Point | null, wc: WheelCircle | null | undefined): WheelAxleOffset | null => {
    if (!marker || !wc || !(wc.radiusPx > 0)) return null;
    const est = estimatedAxlePoint(target, wc, cal);
    const px = Geom.len(Geom.sub(marker, est));
    const z = target === "front" ? FRONT_AXLE_OFFSET_MM : REAR_AXLE_OFFSET_MM;
    const mm = cal ? Geom.distanceMm(marker, est, cal, z, z) : null;
    return { center: est, px, mm };
  };
  const rear = one("rear", scene.points.rear, rearCircle);
  const front = one("front", scene.points.front, frontCircle);
  if (!rear && !front) return null;
  const isOff = (o: WheelAxleOffset | null) => o != null && (o.mm != null ? o.mm > 5 : o.px > 8);
  return { rear, front, warn: isOff(rear) || isOff(front) };
}
export interface CrossCheck {
  label: "wheelbase" | "diagonal"; reads: number; ref: number | null; delta?: number; pct?: number | null;
}
export interface GhostData {
  theta: number; g80: Point; gtip: Point; setback80: number; setbackTip: number;
  now80: number; nowTip: number; d80: number; dTip: number;
}

const foldRoll = (r: number) => r > 90 ? r - 180 : r <= -90 ? r + 180 : r;

export function sceneCalibration(scene: SceneCalibrationInput | ChartSceneV7): Calibration | null {
  const p = scene.points;
  if (!p.rear || !p.front) return null;
  if ("source" in scene && scene.source === "geometry-chart") {
    const cal = Geom.calibration(p.rear, p.front, scene.wheelbaseMm);
    const up = cal.up.y > 0 ? { x: -cal.up.x, y: -cal.up.y } : cal.up;
    return { mmPerPx: cal.mmPerPx, pxPerMm: cal.pxPerMm, forward: cal.forward, up, rollDeg: foldRoll(cal.rollDeg) };
  }
  const cal = Geom.calibration(p.rear, p.front, 1);
  const up = cal.up.y > 0 ? { x: -cal.up.x, y: -cal.up.y } : cal.up;
  const rollDeg = foldRoll(cal.rollDeg);
  if (scene.calibration.source === "reference") {
    const { referenceLengthMm: length, referenceOffsetMm: offset = 0, referenceDistanceMm: distance } = scene.calibration;
    if (!p.referenceStart || !p.referenceEnd || length == null || !Number.isFinite(length) || length <= 0) return null;
    const pixels = Geom.len(Geom.sub(p.referenceEnd, p.referenceStart));
    if (!(pixels > 0) || !Number.isFinite(offset)) return null;
    let mmPerPx = length / pixels;
    if (offset !== 0) {
      if (distance == null || !Number.isFinite(distance) || distance <= 0 || distance + offset <= 0) return null;
      // Positive Z puts the reference closer to the camera than the bike plane.
      mmPerPx *= (distance + offset) / distance;
    }
    if (!(mmPerPx > 0) || !Number.isFinite(1 / mmPerPx)) return null;
    return { mmPerPx, pxPerMm: 1 / mmPerPx, forward: cal.forward, up, rollDeg };
  }
  if (scene.calibration.source === "diagonal") {
    const diag = Number(scene.calibration.diagonalMm);
    if (!(diag > 0) || !p.bb || !p.saddle) return null;
    const sBB = Geom.len(Geom.sub(p.saddle, p.bb));
    if (!(sBB > 0)) return null;
    return { mmPerPx: diag / sBB, pxPerMm: sBB / diag, forward: cal.forward, up, rollDeg };
  }
  if (scene.calibration.source === "wheel") {
    const bsd = Number(scene.calibration.wheelBsdMm);
    const gHeight = effectiveWheelGHeightMm(scene.calibration.wheelGHeightMm);
    const rear = scene.calibration.wheelCircle;
    const front = scene.calibration.frontWheelCircle;
    const hasRear = !!(rear && rear.radiusPx > 0);
    const hasFront = !!(front && front.radiusPx > 0);
    if (!(bsd > 0) || gHeight == null || (!hasRear && !hasFront)) return null;
    const diamMm = wheelOuterDiameterMm(bsd, gHeight);
    if (hasRear && hasFront) {
      const sRear = (rear!.radiusPx * 2) / diamMm;
      const sFront = (front!.radiusPx * 2) / diamMm;
      const pxPerMm = (sRear + sFront) / 2;
      const df = Geom.sub(front!.center, rear!.center);
      const axleSpan = df.x * cal.forward.x + df.y * cal.forward.y;
      const avgR = (rear!.radiusPx + front!.radiusPx) / 2;
      const parallaxPct = (Math.abs(front!.radiusPx - rear!.radiusPx) / avgR) * 100;
      let parallax: Calibration["parallax"];
      if (axleSpan > 1) {
        const imgSize = scene.imageSize;
        let origin: Point;
        if (imgSize && imgSize.width > 0 && imgSize.height > 0) {
          const dc = Geom.sub({ x: imgSize.width / 2, y: imgSize.height / 2 }, rear!.center);
          const uCenter = dc.x * cal.forward.x + dc.y * cal.forward.y;
          origin = { x: rear!.center.x + cal.forward.x * uCenter, y: rear!.center.y + cal.forward.y * uCenter };
        } else {
          origin = { x: (rear!.center.x + front!.center.x) / 2, y: (rear!.center.y + front!.center.y) / 2 };
        }
        const dRear = Geom.sub(rear!.center, origin);
        const dFront = Geom.sub(front!.center, origin);
        const uRear = dRear.x * cal.forward.x + dRear.y * cal.forward.y;
        const uFront = dFront.x * cal.forward.x + dFront.y * cal.forward.y;
        parallax = { origin, uRear, uFront, sRear, sFront, parallaxPct };
      }
      const homography = rear!.points && rear!.points.length >= 5 && front!.points && front!.points.length >= 5
        ? fitDualWheelHomography(
            rear!.points, front!.points, rear!.center, front!.center,
            rear!.radiusPx, front!.radiusPx, diamMm,
            {
              imageSize: scene.imageSize, focalLength35mm: scene.calibration.focalLength35mm,
              axles: [{ point: p.rear, depth: REAR_AXLE_OFFSET_MM }, { point: p.front, depth: FRONT_AXLE_OFFSET_MM }],
            },
          ) ?? undefined
        : undefined;
      return {
        mmPerPx: 1 / pxPerMm, pxPerMm, forward: cal.forward, up, rollDeg,
        ...(parallax ? { parallax } : {}),
        ...(homography ? { homography } : {}),
      };
    }
    const single = hasRear ? rear! : front!;
    const diamPx = single.radiusPx * 2;
    return { mmPerPx: diamMm / diamPx, pxPerMm: diamPx / diamMm, forward: cal.forward, up, rollDeg };
  }
  return null;
}

export function getCal(scene: SceneCalibrationInput | ChartSceneV7): Calibration | null {
  try { return sceneCalibration(scene); } catch { return null; }
}

export function crossCheckData(scene: SceneCalibrationInput, preCal?: Calibration | null): CrossCheck | null {
  const p = scene.points;
  if (!p.rear || !p.front || !p.bb || !p.saddle) return null;
  const cal = preCal === undefined ? getCal(scene) : preCal;
  if (!cal) return null;
  const axlePx = Geom.len(Geom.sub(p.front, p.rear)), sBB = Geom.len(Geom.sub(p.saddle, p.bb));
  if (!(axlePx > 0 && sBB > 0)) return null;
  if (scene.calibration.source === "wheel") {
    const ref = scene.calibration.diagonalMm;
    if (ref != null && ref > 0) {
      const reads = Geom.distanceMm(p.saddle, p.bb, cal, 0, BB_OFFSET_MM);
      if (!Number.isFinite(reads)) return null;
      const delta = reads - ref;
      return { label: "diagonal", reads, ref, delta, pct: (delta / ref) * 100 };
    }
  }
  const reads = cal.homography?.W ?? (cal.parallax ? Geom.distanceMm(p.front, p.rear, cal) : axlePx * cal.mmPerPx);
  return Number.isFinite(reads) ? { label: "wheelbase", reads, ref: null } : null;
}

export function currentResults(scene: SceneCalibrationInput, preCal?: Calibration | null): {
  e: number; d: number; spindleDistanceMm: number | null; q: Projection; roll: number; cal: Calibration;
} | null {
  const cal = preCal === undefined ? getCal(scene) : preCal, p = scene.points;
  if (!cal || !p.bb || !p.saddle) return null;
  const q = Geom.project(p.saddle, p.bb, cal, 0, BB_OFFSET_MM);
  const d = Math.hypot(q.h, q.v);
  if (!Number.isFinite(d)) return null;
  return {
    e: Math.atan2(q.height, q.setback) * DEG, d,
    spindleDistanceMm: cal.homography ? Math.hypot(d, BB_OFFSET_MM) : null,
    q, roll: cal.rollDeg, cal,
  };
}

export function tipResults(scene: SceneCalibrationInput, preCal?: Calibration | null): (Projection & { dist: number }) | null {
  const cal = preCal === undefined ? getCal(scene) : preCal, p = scene.points;
  if (!cal || !p.bb || !p.tip) return null;
  const q = Geom.project(p.tip, p.bb, cal, 0, BB_OFFSET_MM);
  const dist = Math.hypot(q.h, q.v);
  return Number.isFinite(dist) ? { ...q, dist } : null;
}

export function stackReachResults(scene: SceneCalibrationInput, key: "headtube" | "bar", preCal?: Calibration | null): { stack: number; reach: number } | null {
  const cal = preCal === undefined ? getCal(scene) : preCal, p = scene.points;
  if (!cal || !p.bb || !p[key]) return null;
  const q = Geom.project(p[key], p.bb, cal, 0, BB_OFFSET_MM);
  return Number.isFinite(q.height) && Number.isFinite(q.setback) ? { stack: q.height, reach: -q.setback } : null;
}

const EMPTY_GEOMETRY: PhotoGeometryResults = {
  frontCentreMm: null, chainstayMm: null, bbDropMm: null, seatTubeLengthMm: null,
  forkRakeMm: null, forkLengthMm: null, headTubeLengthMm: null, headTubeAngleDeg: null,
  effectiveSeatTubeAngleDeg: null, effectiveTopTubeMm: null, topTubeAngleDeg: null,
};

export function photoGeometryResults(scene: SceneCalibrationInput, preCal?: Calibration | null): PhotoGeometryResults {
  const p = scene.points, cal = preCal === undefined ? getCal(scene) : preCal;
  if (!cal) return { ...EMPTY_GEOMETRY };
  const rear = centerlineAxle("rear", p.rear, cal), front = centerlineAxle("front", p.front, cal);
  const finite = (n: number) => Number.isFinite(n) ? n : null;
  const deg = (dy: number, dx: number) => finite(Math.atan2(dy, dx) * DEG);
  const dist = (a: Point | null, b: Point | null, zB = 0) => {
    if (!a || !b) return null;
    const mm = Geom.distanceMm(a, b, cal, 0, zB);
    return mm > 0 ? finite(mm) : null;
  };
  const r: PhotoGeometryResults = {
    ...EMPTY_GEOMETRY,
    frontCentreMm: dist(front, p.bb, BB_OFFSET_MM),
    chainstayMm: dist(rear, p.bb, BB_OFFSET_MM),
    seatTubeLengthMm: dist(p.seattop, p.bb, BB_OFFSET_MM),
    forkLengthMm: dist(front, p.headbottom),
    headTubeLengthMm: dist(p.headtube, p.headbottom),
  };
  if (rear && p.bb) r.bbDropMm = finite(Geom.project(rear, p.bb, cal, 0, BB_OFFSET_MM).height);
  if (p.headtube && p.headbottom) {
    const a = Geom.project(p.headbottom, p.headtube, cal), dx = a.h, dy = -a.height, length = Math.hypot(dx, dy);
    if (length > 0) {
      r.headTubeAngleDeg = deg(dy, dx);
      if (front) {
        const axle = Geom.project(front, p.headbottom, cal);
        // Perpendicular steering-axis offset, positive toward the front.
        r.forkRakeMm = finite((axle.h * dy + axle.height * dx) / length);
      }
    }
  }
  if (p.seattop && p.bb) {
    const seat = Geom.project(p.seattop, p.bb, cal, 0, BB_OFFSET_MM);
    if (Math.hypot(seat.setback, seat.height) > 0)
      r.effectiveSeatTubeAngleDeg = deg(seat.height, seat.setback);
    if (p.headtube && seat.height !== 0) {
      const head = Geom.project(p.headtube, p.bb, cal, 0, BB_OFFSET_MM);
      const intersectionH = seat.h * head.height / seat.height, dx = head.h - intersectionH;
      if (Number.isFinite(intersectionH) && Number.isFinite(dx))
        r.effectiveTopTubeMm = finite(Math.abs(dx));
    }
  }
  if (p.toprear && p.topfront) {
    const tube = Geom.project(p.topfront, p.toprear, cal), dx = tube.h, dy = tube.height;
    if (Math.hypot(dx, dy) > 0) r.topTubeAngleDeg = deg(dy, dx);
  }
  return r;
}

export function ghostData(scene: SceneCalibrationInput, theta: number, preCal?: Calibration | null): GhostData | null {
  const cal = preCal === undefined ? getCal(scene) : preCal, p = scene.points;
  if (!cal || !p.saddle || !p.tip) return null;
  const bb = centerlineBB(p.bb, cal);
  if (!bb) return null;
  const now80 = Geom.project(p.saddle, bb, cal);
  const nowTip = Geom.project(p.tip, bb, cal);
  const Rmm = Math.hypot(now80.h, now80.v);
  if (!Number.isFinite(Rmm) || !Number.isFinite(nowTip.setback)) return null;
  const g80 = Geom.pointAtAngle(bb, cal, theta, Rmm);
  let gtip: Point | null = null;
  if (cal.homography || cal.parallax) {
    const bbW = Geom.unprojectPoint(bb, cal);
    if (bbW) {
      const rad = theta / DEG;
      const g80X = bbW.x - Rmm * Math.cos(rad);
      const g80Y = bbW.y + Rmm * Math.sin(rad);
      gtip = Geom.worldToImage(g80X + (nowTip.h - now80.h), g80Y + (nowTip.height - now80.height), cal, 0);
    }
  }
  if (!gtip) {
    const off = Geom.sub(p.tip, p.saddle);
    gtip = { x: g80.x + off.x, y: g80.y + off.y };
  }
  const q80 = Geom.project(g80, bb, cal);
  const qTip = Geom.project(gtip, bb, cal);
  if (!Number.isFinite(q80.setback) || !Number.isFinite(qTip.setback)) return null;
  return {
    theta, g80, gtip, setback80: q80.setback, setbackTip: qTip.setback,
    now80: now80.setback, nowTip: nowTip.setback, d80: q80.setback - now80.setback, dTip: qTip.setback - nowTip.setback,
  };
}

export function crossCheckWarning(cc: CrossCheck | null): boolean {
  return cc?.pct != null && Math.abs(cc.pct) > 2;
}
