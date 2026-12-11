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
function unprojectHomography(p: Point, cal: Calibration, zMm = 0): { x: number; y: number } {
  const h = cal.homography!;
  const dx = p.x - h.cx, dy = p.y - h.cy;
  const u = dx * h.forward.x + dy * h.forward.y;
  const v = dx * h.up.x + dy * h.up.y;
  let m = h.invH;
  if (zMm !== 0) {
    const H = invert3x3(h.invH);
    if (H) {
      const h3 = h.h3;
      const Hz = [
        H[0], H[1], H[2] - h3[0] * zMm,
        H[3], H[4], H[5] - h3[1] * zMm,
        H[6], H[7], H[8] - h3[2] * zMm,
      ];
      const invHz = invert3x3(Hz);
      if (invHz) m = invHz;
    }
  }
  const w = m[6] * u + m[7] * v + m[8];
  return { x: (m[0] * u + m[1] * v + m[2]) / w, y: (m[3] * u + m[4] * v + m[5]) / w };
}
export function unprojectPoint(p: Point, cal: Calibration, zMm = 0): { x: number; y: number } | null {
  if (cal.homography) return unprojectHomography(p, cal, zMm);
  if (cal.parallax) {
    const raw = pointMm(p, cal);
    const xRear = cal.parallax.uRear / cal.parallax.sRear;
    return { x: raw.x - xRear, y: raw.y };
  }
  return null;
}
export function project(p: Point, bb: Point, cal: Calibration, zP = 0, zBb = 0): Projection {
  if (cal.homography) {
    const a = unprojectHomography(p, cal, zP), b = unprojectHomography(bb, cal, zBb);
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

export function distanceMm(p: Point, bb: Point, cal: Calibration, zP = 0, zBb = 0): number {
  const q = project(p, bb, cal, zP, zBb);
  return Math.hypot(q.h, q.v);
}

// eSTA in degrees: angle from horizontal (rearward) up to BB->saddle point.
export function eSTA(saddle: Point, bb: Point, cal: Calibration, zSaddle = 0, zBb = 0): number {
  const q = project(saddle, bb, cal, zSaddle, zBb);
  return Math.atan2(q.height, q.setback) * DEG;
}

function invert3x3(m: number[]): number[] | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const D = -(b * i - c * h), E = a * i - c * g, F = -(a * h - b * g);
  const G = b * f - c * e, H = -(a * f - c * d), I = a * e - b * d;
  const det = a * A + b * B + c * C;
  if (!(Math.abs(det) > 1e-12)) return null;
  const inv = 1 / det;
  return [A * inv, D * inv, G * inv, B * inv, E * inv, H * inv, C * inv, F * inv, I * inv];
}

// Map bike-plane world coordinates (X, Y, Z toward camera) in mm back to image pixel coordinates.
export function worldToImage(X: number, Y: number, cal: Calibration, Z = 0): Point | null {
  if (cal.homography) {
    const H = invert3x3(cal.homography.invH);
    if (!H) return null;
    const h3 = cal.homography.h3;
    const w = H[6] * X + H[7] * Y + H[8] - h3[2] * Z;
    if (!(w > 1e-6)) return null;
    const u = (H[0] * X + H[1] * Y + H[2] - h3[0] * Z) / w;
    const v = (H[3] * X + H[4] * Y + H[5] - h3[1] * Z) / w;
    return {
      x: cal.homography.cx + u * cal.homography.forward.x + v * cal.homography.up.x,
      y: cal.homography.cy + u * cal.homography.forward.y + v * cal.homography.up.y,
    };
  }
  if (cal.parallax) {
    const px = cal.parallax;
    const k = (px.sFront - px.sRear) / (px.uFront - px.uRear);
    const s0 = px.sRear - k * px.uRear;
    const Xabs = X + px.uRear / px.sRear;
    const denom = 1 - k * Xabs;
    if (!(denom > 1e-4)) return null;
    const u = (s0 * Xabs) / denom;
    const s = s0 + k * u;
    if (!(s > 1e-6)) return null;
    const v = Y * s;
    return {
      x: px.origin.x + u * cal.forward.x + v * cal.up.x,
      y: px.origin.y + u * cal.forward.y + v * cal.up.y,
    };
  }
  return null;
}
// Project an out-of-plane marker (e.g., BB at Z=75mm) back onto the bike centerplane (Z=0) in image px.
export function centerplanePoint(p: Point, cal: Calibration, zMm: number): Point {
  if (cal.homography && zMm !== 0) {
    const w = unprojectHomography(p, cal, zMm);
    const pt = worldToImage(w.x, w.y, cal, 0);
    if (pt) return pt;
  }
  return p;
}
// Image-px position at angle thetaDeg (from rearward horizontal), radius rMm.
export function pointAtAngle(bb: Point, cal: Calibration, thetaDeg: number, rMm: number, zBb = 0): Point {
  const t = thetaDeg / DEG, c = Math.cos(t), s = Math.sin(t);
  if (cal.homography || cal.parallax) {
    const bbW = unprojectPoint(bb, cal, zBb);
    if (bbW) {
      const pt = worldToImage(bbW.x - rMm * c, bbW.y + rMm * s, cal, 0);
      if (pt) return pt;
    }
  }
  const rPx = rMm * cal.pxPerMm;
  const dx = -cal.forward.x * c + cal.up.x * s, dy = -cal.forward.y * c + cal.up.y * s;
  return { x: bb.x + dx * rPx, y: bb.y + dy * rPx };
}
// (setback, height) for radius Rmm at angle thetaDeg — readout-table math.
export function arcComponents(Rmm: number, thetaDeg: number): { setback: number; height: number } {
  const t = thetaDeg / DEG;
  return { setback: Rmm * Math.cos(t), height: Rmm * Math.sin(t) };
}
