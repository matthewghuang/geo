import type { PointKey, Calibration } from "../domain/types";
import { POINT_KEYS } from "../domain/types";
import type { AppStore, AppSnapshot } from "../app/store";
import type { AppRuntime } from "../app/runtime";
import * as Geom from "../domain/geometry";
import { publishGhost } from "../app/browser-hooks";
export interface Label {
  x: number;
  y: number;
  text: string;
  color?: string;
  outline?: string;
  size?: number;
  dx?: number;
  dy?: number;
}
export interface DrawOptions {
  tx: number;
  ty: number;
  zoom: number;
  w: number;
  h: number;
  image: HTMLImageElement | HTMLCanvasElement;
  legend: boolean;
  loupe: boolean;
  L: number;
}
const KEYS: PointKey[] = [...POINT_KEYS];
const COLORS: Record<PointKey, string> = {
  rear: "#3b82f6",
  front: "#3b82f6",
  bb: "#dc2626",
  saddle: "#16a34a",
  tip: "#ef7d1a",
  headtube: "#0d9488",
  bar: "#c026d3",
  headbottom: "#0f766e",
  seattop: "#65a30d",
  toprear: "#ea580c",
  topfront: "#f97316",
};
const LBL2: Record<PointKey, string> = {
  rear: "RE",
  front: "FR",
  bb: "BB",
  saddle: "SD",
  tip: "TIP",
  headtube: "HT",
  bar: "HB",
  headbottom: "HBOT",
  seattop: "ST",
  toprear: "TTR",
  topfront: "TTF",
};
const PRESETS = [74, 76, 78, 80, 82];
const BBV_COLOR = "#4682b4"; // BB vertical reference line (steel blue, §9.3)
const GHOST_COLOR = "#8a48be"; // ghost saddle outline (violet, §10.3)
const GHOST_FILL = "rgba(138,72,190,0.30)";
// §12.3: schematic side-profile silhouette (length x THICKNESS, not width)
// for the ghost outline: [t, d] in mm — t along the nose→tail axis from the
// ghost tip, d along the axis-perpendicular "up" direction. The top edge
// (d = 0) runs through the ghost tip (0,0) and the ghost 80 mm point (which
// sits at the CURRENT tip→80 mm spacing — ~51 mm in the demo — always on
// the top edge), with a slight tail rise; the body hangs at d < 0
// (frame-down): thickness ~25 mm at t=25, 38 mm from t≈51 (the demo's ghost
// 80 mm point) through mid-saddle, ~48 mm near the rounded tail.
const GHOST_PROFILE = [
  [0, 0],
  [12, -17],
  [25, -25],
  [40, -32],
  [51, -38],
  [100, -39],
  [140, -41],
  [180, -44],
  [215, -47],
  [235, -48],
  [244, -40],
  [250, -22],
  [250, 6],
  [230, 5],
  [180, 2.5],
  [140, 1],
  [80, 0],
  [40, 0],
];
const LOUPE_PX = 120,
  LOUPE_ZOOM = 4;
const FONT = "'Roboto', system-ui, sans-serif"; // matches the page/typeface tokens (vendored Roboto)

interface RenderContext {
  store: AppStore;
  snapshot: AppSnapshot;
  runtime: AppRuntime;
  labels: Label[];
}

const contexts = new WeakMap<AppStore, RenderContext>();
const fmt1 = (value: number) => value.toFixed(1).replace("-", "−");
const fmtTheta = (value: number) =>
  value
    .toFixed(2)
    .replace(/\.?0+$/, "")
    .replace("-", "−");

export function drawScene(
  ctx: CanvasRenderingContext2D,
  opts: DrawOptions,
  store: AppStore,
): void {
  let render = contexts.get(store);
  if (!render) {
    render = {
      store,
      snapshot: store.getSnapshot(),
      runtime: store.runtime,
      labels: [],
    };
    contexts.set(store, render);
  }
  render.snapshot = store.getSnapshot();
  render.labels.length = 0;
  paint(ctx, opts, render);
}

function paint(
  ctx: CanvasRenderingContext2D,
  opts: DrawOptions,
  render: RenderContext,
) {
  ctx.save();
  ctx.translate(opts.tx, opts.ty);
  ctx.scale(opts.zoom, opts.zoom);
  ctx.drawImage(opts.image, 0, 0);
  var labels = render.labels;
  var cal = render.snapshot.measurements.cal;
  // §10.3 state hook for the acceptance suite: set to the rendered ghost px
  // inside drawGhostSaddle, nulled here so a hidden ghost can't go stale.
  publishGhost(render.store, null);
  if (cal && render.snapshot.editor.points.bb)
    drawBBVertical(ctx, cal, opts, labels, render);
  drawFrameGuides(ctx, cal, opts, labels, render);
  if (render.snapshot.protractor.on && cal && render.snapshot.editor.points.bb)
    drawProtractor(ctx, cal, opts, labels, render);
  if (
    render.snapshot.protractor.on &&
    cal &&
    render.snapshot.editor.points.bb &&
    render.snapshot.editor.points.saddle &&
    render.snapshot.editor.points.tip
  )
    drawGhostSaddle(ctx, cal, opts, labels, render);
  drawMarkers(ctx, opts, labels, render);
  ctx.restore();
  drawLabels(ctx, labels, opts, render);
  if (opts.legend) drawLegend(ctx, opts, render);
  if (opts.loupe) drawLoupe(ctx, opts, render);
}

// §9.3: the vertical plane through the BB — the datum every setback number is
// measured from — seen edge-on in a side photo. Direction = the calibrated up
// vector (frame-vertical, perpendicular to the axle line). Spans from 350 mm
// below the BB to 60 mm above the highest of the saddle/tip markers.
// Always drawn when applicable (live canvas + PNG export share drawScene).
function drawBBVertical(
  ctx: CanvasRenderingContext2D,
  cal: Calibration,
  o: DrawOptions,
  labels: Label[],
  render: RenderContext,
) {
  var bb = render.snapshot.editor.points.bb!,
    L = o.L,
    z = o.zoom;
  const saddleHeight = render.snapshot.measurements.result?.q.height;
  const tipHeight = render.snapshot.measurements.tip?.height;
  const topMm = Math.max(60, (saddleHeight ?? 0) + 60, (tipHeight ?? 0) + 60);
  var ppm = cal.pxPerMm;
  var x0 = bb.x - cal.up.x * 350 * ppm,
    y0 = bb.y - cal.up.y * 350 * ppm;
  var x1 = bb.x + cal.up.x * topMm * ppm,
    y1 = bb.y + cal.up.y * topMm * ppm;
  ctx.save();
  ctx.strokeStyle = BBV_COLOR;
  ctx.lineWidth = (1.2 * L) / z;
  ctx.setLineDash([(6 * L) / z, (5 * L) / z]);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  ctx.restore();
  labels.push({
    x: x1,
    y: y1,
    text: "BB vertical",
    color: "#cfe1f0",
    outline: "#274055",
    size: 10,
    dx: 6,
    dy: 10,
  });
}

function drawProtractor(
  ctx: CanvasRenderingContext2D,
  cal: Calibration,
  o: DrawOptions,
  labels: Label[],
  render: RenderContext,
) {
  var bb = render.snapshot.editor.points.bb!;
  var L = o.L,
    z = o.zoom;
  var Rmm = render.snapshot.measurements.result?.d ?? null;
  var rayMm = Math.max(
    render.snapshot.editor.wheelbaseMm * 0.55,
    Rmm ? Rmm * 1.1 : 0,
  );
  var a, end, lp;

  // faint rays every 1 deg
  ctx.save();
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(70,80,90,0.5)";
  ctx.lineWidth = (1 * L) / z;
  ctx.beginPath();
  for (a = 60; a <= 90; a++) {
    if (a % 5 === 0) continue;
    end = Geom.pointAtAngle(bb, cal, a, rayMm);
    ctx.moveTo(bb.x, bb.y);
    ctx.lineTo(end.x, end.y);
  }
  ctx.stroke();
  // extended rays every 5 deg
  ctx.strokeStyle = "rgba(55,65,75,0.7)";
  ctx.lineWidth = (1.2 * L) / z;
  ctx.beginPath();
  for (a = 60; a <= 90; a += 5) {
    end = Geom.pointAtAngle(bb, cal, a, rayMm * 1.1);
    ctx.moveTo(bb.x, bb.y);
    ctx.lineTo(end.x, end.y);
  }
  ctx.stroke();
  ctx.restore();
  for (a = 60; a <= 90; a += 5) {
    lp = Geom.pointAtAngle(bb, cal, a, rayMm * 1.17);
    labels.push({
      x: lp.x,
      y: lp.y,
      text: a + "\u00b0",
      color: "#f4f6f7",
      outline: "#2b3238",
      size: 11,
    });
  }

  // current actual eSTA ray, thicker, labelled with its value
  if (Rmm != null) {
    var eNow = render.snapshot.measurements.result!.e;
    end = Geom.pointAtAngle(bb, cal, eNow, rayMm * 1.1);
    ctx.save();
    ctx.strokeStyle = "#cf7018";
    ctx.lineWidth = (2.5 * L) / z;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(bb.x, bb.y);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();
    ctx.restore();
    labels.push({
      x: render.snapshot.editor.points.saddle!.x,
      y: render.snapshot.editor.points.saddle!.y,
      text: "eSTA " + eNow.toFixed(1) + "\u00b0",
      color: "#ffd9a8",
      outline: "#5b3608",
      dx: 10,
      dy: -10,
    });

    // constant-radius arc (pure-rotation model)
    var Rpx = Rmm * cal.pxPerMm;
    ctx.save();
    ctx.strokeStyle = "rgba(207,112,24,0.85)";
    ctx.lineWidth = (1.5 * L) / z;
    ctx.setLineDash([(6 * L) / z, (5 * L) / z]);
    ctx.beginPath();
    ctx.arc(bb.x, bb.y, Rpx, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // ghost dots on the arc at the preset angles
    var g, gp;
    for (g = 0; g < PRESETS.length; g++) {
      gp = Geom.pointAtAngle(bb, cal, PRESETS[g], Rmm);
      ctx.save();
      ctx.strokeStyle = "rgba(105,112,118,0.95)";
      ctx.lineWidth = (1.2 * L) / z;
      ctx.beginPath();
      ctx.arc(gp.x, gp.y, (3.5 * L) / z, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      lp = Geom.pointAtAngle(bb, cal, PRESETS[g], Rmm * 1.055);
      labels.push({
        x: lp.x,
        y: lp.y,
        text: String(PRESETS[g]),
        color: "#eef0f1",
        outline: "#2b3238",
        size: 10,
      });
    }

    // pure-rotation preview at theta
    var th = render.snapshot.protractor.theta;
    var pp = Geom.pointAtAngle(bb, cal, th, Rmm);
    ctx.save();
    ctx.strokeStyle = "rgba(224,123,0,0.95)";
    ctx.lineWidth = (1.6 * L) / z;
    ctx.setLineDash([(4 * L) / z, (4 * L) / z]);
    ctx.beginPath();
    ctx.moveTo(bb.x, bb.y);
    ctx.lineTo(pp.x, pp.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#e07b00";
    ctx.beginPath();
    ctx.arc(pp.x, pp.y, (5 * L) / z, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    lp = Geom.pointAtAngle(bb, cal, th, Rmm * 1.05);
    labels.push({
      x: lp.x,
      y: lp.y,
      text: fmtTheta(th) + "\u00b0",
      color: "#ffd08a",
      outline: "#5b3608",
    });
  }
}

// §10.3/§12.3: schematic ghost saddle at the target eSTA — semi-transparent
// violet fill + dashed border. The outline is a SIDE-PROFILE silhouette
// (length x thickness, not a top-down footprint) built along the tip→80 mm
// axis: the top edge runs through the ghost tip and the ghost 80 mm point
// (~250 mm total to the tail), and the body hangs frame-down below it
// (GHOST_PROFILE in mm: ~25 mm at t=25, 38 mm at the ghost 80 mm point,
// ~48 mm near the tail). Drawn only when the protractor is on and cal + bb + saddle + tip
// are all placed (drawScene guards this); live canvas + PNG export share
// drawScene, so exports carry it too.
function drawGhostSaddle(
  ctx: CanvasRenderingContext2D,
  cal: Calibration,
  o: DrawOptions,
  labels: Label[],
  render: RenderContext,
) {
  var g = render.snapshot.measurements.ghost;
  if (!g) return;
  var L = o.L,
    z = o.zoom,
    ppm = cal.pxPerMm;
  var ax = Geom.sub(g.g80, g.gtip);
  var alen = Geom.len(ax);
  if (!(alen > 0)) return;
  var axis = { x: ax.x / alen, y: ax.y / alen }; // nose -> tail, image px
  // §12.3: positive profile d runs along the perpendicular that points
  // frame-UP (cal.up); the body hangs at d < 0, i.e. on the frame-down side,
  // away from cal.up. Handle the left-facing case: cal.up is folded to
  // screen-up, so the dot picks the correct side for either orientation.
  var perp = { x: -axis.y, y: axis.x };
  if (perp.x * cal.up.x + perp.y * cal.up.y < 0) {
    perp.x = -perp.x;
    perp.y = -perp.y;
  }
  var i, t, w, vx, vy;
  ctx.save();
  ctx.beginPath();
  for (i = 0; i < GHOST_PROFILE.length; i++) {
    t = GHOST_PROFILE[i][0] * ppm;
    w = GHOST_PROFILE[i][1] * ppm;
    vx = g.gtip.x + axis.x * t + perp.x * w;
    vy = g.gtip.y + axis.y * t + perp.y * w;
    if (i === 0) ctx.moveTo(vx, vy);
    else ctx.lineTo(vx, vy);
  }
  ctx.closePath();
  ctx.fillStyle = GHOST_FILL;
  ctx.fill();
  ctx.strokeStyle = GHOST_COLOR;
  ctx.lineWidth = (1.5 * L) / z;
  ctx.setLineDash([(6 * L) / z, (5 * L) / z]);
  ctx.stroke();
  ctx.setLineDash([]);
  // ghost dots: filled at the ghost tip, hollow ring at the ghost 80 mm point
  ctx.fillStyle = GHOST_COLOR;
  ctx.beginPath();
  ctx.arc(g.gtip.x, g.gtip.y, (3.5 * L) / z, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = (1.5 * L) / z;
  ctx.beginPath();
  ctx.arc(g.g80.x, g.g80.y, (6.5 * L) / z, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
  labels.push({
    x: g.gtip.x,
    y: g.gtip.y,
    text: "tip @ " + fmtTheta(g.theta) + "\u00b0",
    color: "#ecd9fb",
    outline: "#452065",
    dx: 10,
    dy: -16,
  });
  labels.push({
    x: g.g80.x,
    y: g.g80.y,
    text: "80 mm @ " + fmtTheta(g.theta) + "\u00b0",
    color: "#ecd9fb",
    outline: "#452065",
    dx: 9,
    dy: 14,
  });
  // state hook: the exact image px the renderer used (test/acceptance.js §s)
  publishGhost(render.store, {
    tip: { x: g.gtip.x, y: g.gtip.y },
    point80: { x: g.g80.x, y: g.g80.y },
    theta: g.theta,
  });
}

function drawFrameGuides(
  ctx: CanvasRenderingContext2D,
  cal: Calibration | null,
  o: DrawOptions,
  labels: Label[],
  render: RenderContext,
) {
  if (!cal) return;
  const p = render.snapshot.editor.points;
  const line = (a: { x: number; y: number } | null, b: { x: number; y: number } | null, color: string, dash: number[], label: string) => {
    if (!a || !b) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5 / o.zoom;
    ctx.setLineDash(dash.map((v) => v / o.zoom));
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.restore();
    labels.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, text: label, color });
  };
  line(p.headtube, p.headbottom, "#0f766e", [6, 4], "Head axis");
  line(p.bb, p.seattop, "#65a30d", [6, 4], "Seat axis");
  line(p.toprear, p.topfront, "#ea580c", [6, 4], "Top tube");
  const top = p.headtube, bb = p.bb, seat = p.seattop;
  if (top && bb && seat) {
    const seatHeight = (seat.x - bb.x) * cal.up.x + (seat.y - bb.y) * cal.up.y;
    const topHeight = (top.x - bb.x) * cal.up.x + (top.y - bb.y) * cal.up.y;
    if (Math.abs(seatHeight) > 1e-8) {
      const s = topHeight / seatHeight;
      if (Number.isFinite(s)) {
        const hit = { x: bb.x + s * (seat.x - bb.x), y: bb.y + s * (seat.y - bb.y) };
        const delta = (hit.x - top.x) * cal.forward.x + (hit.y - top.y) * cal.forward.y;
        if (Number.isFinite(delta)) {
          ctx.save();
          ctx.strokeStyle = "#84cc16";
          ctx.lineWidth = 1.5 / o.zoom;
          ctx.setLineDash([3 / o.zoom, 4 / o.zoom]);
          ctx.beginPath();
          ctx.moveTo(top.x, top.y);
          ctx.lineTo(top.x + cal.forward.x * delta, top.y + cal.forward.y * delta);
          ctx.stroke();
          ctx.restore();
          labels.push({ x: top.x + cal.forward.x * delta / 2, y: top.y + cal.forward.y * delta / 2, text: "Effective TT", color: "#84cc16" });
        }
      }
    }
  }
}

function drawMarkers(
  ctx: CanvasRenderingContext2D,
  o: DrawOptions,
  labels: Label[] | null,
  render: RenderContext,
  zoom = o.zoom,
) {
  var L = o.L,
    z = zoom;
  for (var i = 0; i < KEYS.length; i++) {
    var k = KEYS[i],
      p = render.snapshot.editor.points[k];
    if (!p) continue;
    var col = COLORS[k];
    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = (1.5 * L) / z;
    var arm = (7 * L) / z;
    ctx.beginPath();
    ctx.moveTo(p.x - arm, p.y);
    ctx.lineTo(p.x + arm, p.y);
    ctx.moveTo(p.x, p.y - arm);
    ctx.lineTo(p.x, p.y + arm);
    ctx.stroke();
    if (render.snapshot.editor.selected === k) {
      ctx.setLineDash([(3 * L) / z, (3 * L) / z]);
      ctx.lineWidth = (1 * L) / z;
      ctx.beginPath();
      ctx.arc(p.x, p.y, (10 * L) / z, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(p.x, p.y, (2.5 * L) / z, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    labels?.push({ x: p.x, y: p.y, text: LBL2[k], color: col, dx: 9, dy: -8 });
  }
}

// Labels are drawn in screen space so text stays crisp at any zoom.
function drawLabels(
  ctx: CanvasRenderingContext2D,
  labels: Label[],
  o: DrawOptions,
  render: RenderContext,
) {
  ctx.save();
  ctx.lineJoin = "round";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  for (var i = 0; i < labels.length; i++) {
    var s = labels[i];
    var sx = s.x * o.zoom + o.tx + (s.dx || 0) * o.L;
    var sy = s.y * o.zoom + o.ty + (s.dy || 0) * o.L;
    ctx.font = "600 " + ((s.size || 12) * o.L).toFixed(1) + "px " + FONT;
    ctx.strokeStyle = s.outline || "rgba(0,0,0,0.75)";
    ctx.lineWidth = 3 * o.L;
    ctx.strokeText(s.text, sx, sy);
    ctx.fillStyle = s.color || "#ffffff";
    ctx.fillText(s.text, sx, sy);
  }
  ctx.restore();
}

// 4x loupe inset, follows the cursor over a photo.
function drawLoupe(
  ctx: CanvasRenderingContext2D,
  o: DrawOptions,
  render: RenderContext,
) {
  if (
    !render.runtime.img ||
    !render.runtime.pointer.inside ||
    render.runtime.spaceDown ||
    render.snapshot.compare.active ||
    render.snapshot.editor.chartScene
  )
    return;
  var L = o.L;
  var size = LOUPE_PX * L;
  var x0 = o.w - size - 10 * L,
    y0 = 10 * L;
  var cx = x0 + size / 2,
    cy = y0 + size / 2;
  var imgPt = {
    x: (render.runtime.pointer.x - render.runtime.view.x) / render.runtime.view.zoom,
    y: (render.runtime.pointer.y - render.runtime.view.y) / render.runtime.view.zoom,
  };
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, y0, size, size);
  ctx.clip();
  ctx.fillStyle = "#1b1d1f";
  ctx.fillRect(x0, y0, size, size);
  var lz = o.zoom * LOUPE_ZOOM;
  ctx.translate(cx, cy);
  ctx.scale(lz, lz);
  ctx.translate(-imgPt.x, -imgPt.y);
  ctx.drawImage(render.runtime.img, 0, 0);
  drawMarkers(ctx, o, null, render, lz);
  ctx.restore();
  ctx.save();
  var ca = 8 * L;
  ctx.strokeStyle = "rgba(255,255,255,0.9)";
  ctx.lineWidth = 1 * L;
  ctx.beginPath();
  ctx.moveTo(cx - ca, cy);
  ctx.lineTo(cx + ca, cy);
  ctx.moveTo(cx, cy - ca);
  ctx.lineTo(cx, cy + ca);
  ctx.stroke();
  ctx.strokeStyle = "#888f95";
  ctx.strokeRect(x0 + 0.5 * L, y0 + 0.5 * L, size - L, size - L);
  ctx.font = "600 " + 10 * L + "px " + FONT;
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.textAlign = "right";
  ctx.textBaseline = "bottom";
  ctx.fillText(LOUPE_ZOOM + "×", x0 + size - 3 * L, y0 + size - 3 * L);
  ctx.restore();
}

// Legend box bottom-left of exported PNG.
function drawLegend(
  ctx: CanvasRenderingContext2D,
  o: DrawOptions,
  render: RenderContext,
) {
  var res = render.snapshot.measurements.result;
  var cal = render.snapshot.measurements.cal;
  var tq = render.snapshot.measurements.tip;
  var lines = [
    "eSTA photo tool \u00b7 " +
      (render.snapshot.editor.photoName || "untitled"),
    "eSTA " +
      (res ? fmt1(res.e) + "\u00b0" : "\u2014") +
      "    diagonal " +
      (res ? fmt1(res.d) + " mm" : "\u2014"),
    "setback " +
      (res ? fmt1(res.q.setback) + " mm" : "\u2014") +
      "    height " +
      (res ? fmt1(res.d) + " mm" : "\u2014"),
    "wheelbase " +
      render.snapshot.editor.wheelbaseMm +
      " mm    " +
      (cal ? cal.pxPerMm.toFixed(3) + " px/mm" : "\u2014") +
      "    roll " +
      (cal ? fmt1(cal.rollDeg) + "\u00b0" : "\u2014"),
    "exported " + new Date().toLocaleString(),
  ];
  if (tq)
    lines.splice(
      3,
      0,
      "tip setback " +
        (tq.setback < 0
          ? fmt1(-tq.setback) + " mm ahead"
          : fmt1(tq.setback) + " mm") +
        "    tip height " +
        fmt1(tq.dist) +
        " mm",
    );
  // §13.4: head tube / handlebar stack+reach rows when those points are placed
  var li = 3 + (tq ? 1 : 0),
    sr = render.snapshot.measurements.ht;
  if (sr)
    lines.splice(
      li++,
      0,
      "head tube stack " +
        fmt1(sr.stack) +
        " mm    reach " +
        fmt1(sr.reach) +
        " mm",
    );
  sr = render.snapshot.measurements.bar;
  if (sr)
    lines.splice(
      li++,
      0,
      "bar clamp centre stack " +
        fmt1(sr.stack) +
        " mm    reach " +
        fmt1(sr.reach) +
        " mm",
    );
  const frame = render.snapshot.measurements.frame;
  const f = (n: number | null, unit: string) =>
    n == null ? "\u2014" : fmt1(n) + unit;
  if (frame.frontCentreMm != null)
    lines.splice(li++, 0, "front centre " + f(frame.frontCentreMm, " mm"));
  if (frame.chainstayMm != null || frame.bbDropMm != null)
    lines.splice(li++, 0, "chainstay " + f(frame.chainstayMm, " mm") + "    BB drop " + f(frame.bbDropMm, " mm"));
  if (frame.seatTubeLengthMm != null)
    lines.splice(li++, 0, "seat tube length " + f(frame.seatTubeLengthMm, " mm"));
  if (frame.forkRakeMm != null)
    lines.splice(li++, 0, "fork rake " + f(frame.forkRakeMm, " mm") + " (perpendicular offset)");
  if (frame.forkLengthMm != null)
    lines.splice(li++, 0, "fork length " + f(frame.forkLengthMm, " mm") + " (head-tube bottom to axle; crown proxy)");
  if (frame.headTubeLengthMm != null || frame.headTubeAngleDeg != null)
    lines.splice(li++, 0, "head tube " + f(frame.headTubeLengthMm, " mm") + "    head angle " + f(frame.headTubeAngleDeg, "\u00b0"));
  if (frame.effectiveSeatTubeAngleDeg != null)
    lines.splice(li++, 0, "effective seat angle " + f(frame.effectiveSeatTubeAngleDeg, "\u00b0"));
  if (frame.effectiveTopTubeMm != null || frame.topTubeAngleDeg != null)
    lines.splice(li++, 0, "effective top tube " + f(frame.effectiveTopTubeMm, " mm") + "    actual top-tube angle " + f(frame.topTubeAngleDeg, "\u00b0"));
  var fs = Math.max(11, Math.round(o.h * 0.02));
  var lh = fs * 1.35,
    pad = fs * 0.6;
  ctx.save();
  var maxw = 0,
    i;
  // Cap the legend to the export width with smaller text on portrait exports.
  for (i = 0; i < 3 && fs > 8; i++) {
    ctx.font = "600 " + fs + "px " + FONT;
    maxw = 0;
    for (var j = 0; j < lines.length; j++)
      maxw = Math.max(maxw, ctx.measureText(lines[j]).width);
    if (maxw + pad * 2 <= o.w - fs * 2) break;
    fs = Math.max(8, Math.floor(fs * 0.8));
    lh = fs * 1.35;
    pad = fs * 0.6;
  }
  ctx.font = "600 " + fs + "px " + FONT;
  maxw = 0;
  for (i = 0; i < lines.length; i++)
    maxw = Math.max(maxw, ctx.measureText(lines[i]).width);
  var bw = Math.min(maxw + pad * 2, o.w - fs * 2),
    bh = lines.length * lh + pad;
  var bx = fs,
    by = Math.max(fs, o.h - bh - fs);
  ctx.fillStyle = "rgba(255,255,255,0.88)";
  ctx.strokeStyle = "rgba(0,0,0,0.45)";
  ctx.lineWidth = Math.max(1, fs * 0.08);
  ctx.beginPath();
  ctx.rect(bx, by, bw, bh);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#1c2126";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  for (i = 0; i < lines.length; i++)
    ctx.fillText(lines[i], bx + pad, by + pad * 0.6 + i * lh);
  ctx.restore();
}

// ================================================================ §18 compare
