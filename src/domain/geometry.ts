import type { Point, Calibration, Projection } from "./types";
// Points are {x, y} in image pixels, y increases downward.
export function sub(a: Point, b: Point): Point {
  return { x: a.x - b.x, y: a.y - b.y };
}
export function dot(a: Point, b: Point): number {
  return a.x * b.x + a.y * b.y;
}
export function len(v: Point): number {
  return Math.hypot(v.x, v.y);
}
var DEG = 180 / Math.PI;

// Calibrate from two axle centers + real axle-to-axle distance (mm).
export function calibration(
  rear: Point,
  front: Point,
  wheelbaseMm: number,
): Calibration {
  if (!(wheelbaseMm > 0)) throw new Error("Wheelbase must be > 0");
  var d = sub(front, rear);
  var px = len(d);
  if (px < 1) throw new Error("Axle points too close together");
  var forward = { x: d.x / px, y: d.y / px }; // unit vector, rear -> front
  var up = { x: forward.y, y: -forward.x }; // unit vector, toward the sky
  return {
    mmPerPx: wheelbaseMm / px,
    pxPerMm: px / wheelbaseMm,
    forward: forward,
    up: up,
    rollDeg: Math.atan2(forward.y, forward.x) * DEG,
  };
}

// Project a point into bike-frame mm coordinates relative to the BB.
// h: + toward the front wheel; v: + upward. setback = -h.
export function project(p: Point, bb: Point, cal: Calibration): Projection {
  var d = sub(p, bb);
  var h = dot(d, cal.forward) * cal.mmPerPx;
  var v = dot(d, cal.up) * cal.mmPerPx;
  return { h: h, v: v, setback: -h, height: v };
}

export function distanceMm(p: Point, bb: Point, cal: Calibration): number {
  var q = project(p, bb, cal);
  return Math.hypot(q.h, q.v);
}

// eSTA in degrees: angle from horizontal (rearward) up to BB->saddle point.
export function eSTA(saddle: Point, bb: Point, cal: Calibration): number {
  var q = project(saddle, bb, cal);
  return Math.atan2(q.height, q.setback) * DEG;
}

// Image-px position at angle thetaDeg (from rearward horizontal), radius rMm.
export function pointAtAngle(
  bb: Point,
  cal: Calibration,
  thetaDeg: number,
  rMm: number,
): Point {
  var t = thetaDeg / DEG; // degrees -> radians
  var c = Math.cos(t),
    s = Math.sin(t);
  var dx = -cal.forward.x * c + cal.up.x * s;
  var dy = -cal.forward.y * c + cal.up.y * s;
  var rPx = rMm * cal.pxPerMm;
  return { x: bb.x + dx * rPx, y: bb.y + dy * rPx };
}

// (setback, height) for radius Rmm at angle thetaDeg — readout-table math.
export function arcComponents(
  Rmm: number,
  thetaDeg: number,
): { setback: number; height: number } {
  var t = thetaDeg / DEG;
  return { setback: Rmm * Math.cos(t), height: Rmm * Math.sin(t) };
}
