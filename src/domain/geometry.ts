import type { Point, Calibration, Projection } from "./types";
const DEG = 180 / Math.PI;
// Points are {x, y} in image pixels, y increases downward.
export const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
export const len = (v: Point) => Math.hypot(v.x, v.y);

// Calibrate from two axle centers + real axle-to-axle distance (mm).
export function calibration(rear: Point, front: Point, wheelbaseMm: number): Calibration {
  if (!(wheelbaseMm > 0)) throw new Error("Wheelbase must be > 0");
  const d = sub(front, rear), px = len(d);
  if (px < 1) throw new Error("Axle points too close together");
  const forward = { x: d.x / px, y: d.y / px }; // rear -> front
  const up = { x: forward.y, y: -forward.x }; // toward the sky
  return {
    mmPerPx: wheelbaseMm / px, pxPerMm: px / wheelbaseMm, forward, up,
    rollDeg: Math.atan2(forward.y, forward.x) * DEG,
  };
}

// Project a point into bike-frame mm coordinates relative to the BB.
// h: + toward the front wheel; v: + upward. setback = -h.
function pointMm(p: Point, cal: Calibration): { x: number; y: number } {
  const px = cal.parallax!;
  const d = sub(p, px.origin);
  const u = d.x * cal.forward.x + d.y * cal.forward.y;
  const v = d.x * cal.up.x + d.y * cal.up.y;
  const t = (u - px.uRear) / (px.uFront - px.uRear);
  const s = Math.max(1e-6, px.sRear + (px.sFront - px.sRear) * t);
  return { x: u / s, y: v / s };
}
function unprojectHomography(p: Point, cal: Calibration): { x: number; y: number } {
  const h = cal.homography!;
  const dx = p.x - h.cx, dy = p.y - h.cy;
  const u = dx * cal.forward.x + dy * cal.forward.y;
  const v = dx * cal.up.x + dy * cal.up.y;
  const m = h.invH;
  const w = m[6] * u + m[7] * v + m[8];
  return { x: (m[0] * u + m[1] * v + m[2]) / w, y: (m[3] * u + m[4] * v + m[5]) / w };
}
export function project(p: Point, bb: Point, cal: Calibration): Projection {
  if (cal.homography) {
    const a = unprojectHomography(p, cal), b = unprojectHomography(bb, cal);
    const h = a.x - b.x, v = a.y - b.y;
    return { h, v, setback: -h, height: v };
  }
  if (cal.parallax) {
    const a = pointMm(p, cal), b = pointMm(bb, cal);
    const h = a.x - b.x, v = a.y - b.y;
    return { h, v, setback: -h, height: v };
  }
  const d = sub(p, bb);
  const h = (d.x * cal.forward.x + d.y * cal.forward.y) * cal.mmPerPx;
  const v = (d.x * cal.up.x + d.y * cal.up.y) * cal.mmPerPx;
  return { h, v, setback: -h, height: v };
}

export function distanceMm(p: Point, bb: Point, cal: Calibration): number {
  const q = project(p, bb, cal);
  return Math.hypot(q.h, q.v);
}

// eSTA in degrees: angle from horizontal (rearward) up to BB->saddle point.
export function eSTA(saddle: Point, bb: Point, cal: Calibration): number {
  const q = project(saddle, bb, cal);
  return Math.atan2(q.height, q.setback) * DEG;
}

// Image-px position at angle thetaDeg (from rearward horizontal), radius rMm.
export function pointAtAngle(bb: Point, cal: Calibration, thetaDeg: number, rMm: number): Point {
  const t = thetaDeg / DEG, c = Math.cos(t), s = Math.sin(t), rPx = rMm * cal.pxPerMm;
  const dx = -cal.forward.x * c + cal.up.x * s, dy = -cal.forward.y * c + cal.up.y * s;
  return { x: bb.x + dx * rPx, y: bb.y + dy * rPx };
}

// (setback, height) for radius Rmm at angle thetaDeg — readout-table math.
export function arcComponents(Rmm: number, thetaDeg: number): { setback: number; height: number } {
  const t = thetaDeg / DEG;
  return { setback: Rmm * Math.cos(t), height: Rmm * Math.sin(t) };
}
