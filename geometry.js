/* geometry.js — pure geometry for the eSTA photo tool.
   Works in the browser (window.Geom) and in Node (module.exports). */
(function (global) {
  'use strict';

  // Points are {x, y} in image pixels, y increases downward.
  function sub(a, b) { return { x: a.x - b.x, y: a.y - b.y }; }
  function dot(a, b) { return a.x * b.x + a.y * b.y; }
  function len(v) { return Math.hypot(v.x, v.y); }
  var DEG = 180 / Math.PI;

  // Calibrate from two axle centers + real axle-to-axle distance (mm).
  function calibration(rear, front, wheelbaseMm) {
    if (!(wheelbaseMm > 0)) throw new Error('Wheelbase must be > 0');
    var d = sub(front, rear);
    var px = len(d);
    if (px < 1) throw new Error('Axle points too close together');
    var forward = { x: d.x / px, y: d.y / px };   // unit vector, rear -> front
    var up = { x: forward.y, y: -forward.x };     // unit vector, toward the sky
    return {
      mmPerPx: wheelbaseMm / px,
      pxPerMm: px / wheelbaseMm,
      forward: forward,
      up: up,
      rollDeg: Math.atan2(forward.y, forward.x) * DEG
    };
  }

  // Project a point into bike-frame mm coordinates relative to the BB.
  // h: + toward the front wheel; v: + upward. setback = -h.
  function project(p, bb, cal) {
    var d = sub(p, bb);
    var h = dot(d, cal.forward) * cal.mmPerPx;
    var v = dot(d, cal.up) * cal.mmPerPx;
    return { h: h, v: v, setback: -h, height: v };
  }

  function distanceMm(p, bb, cal) {
    var q = project(p, bb, cal);
    return Math.hypot(q.h, q.v);
  }

  // eSTA in degrees: angle from horizontal (rearward) up to BB->saddle point.
  function eSTA(saddle, bb, cal) {
    var q = project(saddle, bb, cal);
    return Math.atan2(q.height, q.setback) * DEG;
  }

  // Image-px position at angle thetaDeg (from rearward horizontal), radius rMm.
  function pointAtAngle(bb, cal, thetaDeg, rMm) {
    var t = thetaDeg / DEG;                        // degrees -> radians
    var c = Math.cos(t), s = Math.sin(t);
    var dx = -cal.forward.x * c + cal.up.x * s;
    var dy = -cal.forward.y * c + cal.up.y * s;
    var rPx = rMm * cal.pxPerMm;
    return { x: bb.x + dx * rPx, y: bb.y + dy * rPx };
  }

  // (setback, height) for radius Rmm at angle thetaDeg — readout-table math.
  function arcComponents(Rmm, thetaDeg) {
    var t = thetaDeg / DEG;
    return { setback: Rmm * Math.cos(t), height: Rmm * Math.sin(t) };
  }

  var Geom = { sub: sub, dot: dot, len: len, calibration: calibration,
               project: project, distanceMm: distanceMm, eSTA: eSTA,
               pointAtAngle: pointAtAngle, arcComponents: arcComponents };

  if (typeof module !== 'undefined' && module.exports) module.exports = Geom;
  else global.Geom = Geom;
})(typeof window !== 'undefined' ? window : globalThis);
