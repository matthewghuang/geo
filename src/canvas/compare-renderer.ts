import type { CompareModel, CompareBike, PointKey } from "../domain/types";
import * as Geom from "../domain/geometry";
import { chartSegments } from "./chart-renderer";
import type { Label } from "./scene-renderer";
import type { AppStore } from "../app/store";
import { compareModel } from "../domain/comparison";
import { publishCompare, publishGhost } from "../app/browser-hooks";
import { syncComparePhotos } from "./images";
const CMP_LINE_A = 0.75;
function cmpX(m: CompareModel, x: number) {
  return m.origin.x + x * m.PX;
}
function cmpY(m: CompareModel, y: number) {
  return m.origin.y - y * m.PX;
}

// Shared protractor arc 70–82° at the COMMON scale, centred on `origin`,
// with 1°/5° ticks like the single-bike protractor — computed in the local
// frame (angle from the rearward horizontal: pos = (−r·cos a, +r·sin a)),
// mapped by the single PX. NEVER Geom.pointAtAngle with a per-bike cal.
function drawCompareProtractor(
  ctx: CanvasRenderingContext2D,
  m: CompareModel,
  labels: Label[],
) {
  var ox = m.origin.x,
    oy = m.origin.y,
    PX = m.PX,
    R = m.R;
  var at = function (a: number, r: number) {
    var t = (a * Math.PI) / 180;
    return { x: ox - r * PX * Math.cos(t), y: oy - r * PX * Math.sin(t) };
  };
  var a, p;
  ctx.save();
  ctx.lineCap = "round";
  // faint rays every 1°
  ctx.strokeStyle = "rgba(70,80,90,0.5)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (a = 70; a <= 82; a++) {
    if (a % 5 === 0) continue;
    p = at(a, R);
    ctx.moveTo(ox, oy);
    ctx.lineTo(p.x, p.y);
  }
  ctx.stroke();
  // extended rays every 5°
  ctx.strokeStyle = "rgba(55,65,75,0.7)";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (a = 70; a <= 80; a += 5) {
    p = at(a, R * 1.1);
    ctx.moveTo(ox, oy);
    ctx.lineTo(p.x, p.y);
  }
  ctx.stroke();
  // tick marks on the arc: short at every 1°, longer at every 5°
  ctx.strokeStyle = "rgba(90,100,110,0.95)";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (a = 70; a <= 82; a++) {
    var e = a % 5 === 0 ? 7 : 4;
    var p1 = at(a, R - e),
      p2 = at(a, R + e);
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
  }
  ctx.stroke();
  // the 70–82° arc itself (dashed, like the single-bike constant-radius arc)
  ctx.strokeStyle = "rgba(207,112,24,0.85)";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 5]);
  ctx.beginPath();
  for (a = 70; a <= 82; a += 0.5) {
    p = at(a, R);
    if (a === 70) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
  for (a = 70; a <= 80; a += 5) {
    p = at(a, R * 1.17);
    labels.push({
      x: p.x,
      y: p.y,
      text: a + "°",
      color: "#f4f6f7",
      outline: "#2b3238",
      size: 11,
    });
  }
}

// Per-bike LINES (phase 1, translucent — all bikes before any marker so a
// ray/segment crossing another bike's BB can never tint its disc pixels).
function drawCompareLines(
  ctx: CanvasRenderingContext2D,
  m: CompareModel,
  b: CompareBike,
  idx: number,
  labels: Label[],
) {
  var pts = b.pts!,
    lp = b.lp!,
    i;
  let key: PointKey;
  ctx.save();
  ctx.globalAlpha = CMP_LINE_A;
  ctx.strokeStyle = b.color;
  if (b.scene && "source" in b.scene && b.scene.source === "geometry-chart") {
    const scene = b.scene;
    ctx.lineWidth = 3;
    chartSegments(scene).forEach(function (seg) {
      if (!seg[0] || !seg[1]) return;
      var a = Geom.project(seg[0], scene.points.bb!, b.cal!);
      var c = Geom.project(seg[1], scene.points.bb!, b.cal!);
      ctx.beginPath();
      ctx.moveTo(cmpX(m, a.h), cmpY(m, a.v));
      ctx.lineTo(cmpX(m, c.h), cmpY(m, c.v));
      ctx.stroke();
    });
  }
  // rear/front axle line (both axles share one local y -> horizontal)
  if (pts.rear && pts.front) {
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 5]);
    ctx.lineDashOffset = -idx * 3.7;
    ctx.beginPath();
    ctx.moveTo(pts.rear.x, pts.rear.y);
    ctx.lineTo(pts.front.x, pts.front.y);
    ctx.stroke();
    ctx.lineDashOffset = 0;
    ctx.setLineDash([]);
  }
  // BB vertical plane: the line X = origin.x, from 350 mm below the BB to
  // 60 mm above the highest of saddle/tip (same span as the single-bike view)
  var topMm = 60;
  var marks: PointKey[] = ["saddle", "tip"];
  for (i = 0; i < marks.length; i++) {
    if (lp[marks[i]]! && lp[marks[i]]!.y + 60 > topMm)
      topMm = lp[marks[i]]!.y + 60;
  }
  ctx.lineWidth = 1.2;
  ctx.setLineDash([6, 5]);
  ctx.lineDashOffset = -idx * 4.3;
  ctx.beginPath();
  ctx.moveTo(cmpX(m, 0), cmpY(m, -350));
  ctx.lineTo(cmpX(m, 0), cmpY(m, topMm));
  ctx.stroke();
  ctx.lineDashOffset = 0;
  ctx.setLineDash([]);
  // BB -> saddle segment + the bike's eSTA ray from origin, with angle label
  if (pts.saddle) {
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(m.origin.x, m.origin.y);
    ctx.lineTo(pts.saddle.x, pts.saddle.y);
    ctx.stroke();
    if (b.rayEnd) {
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(m.origin.x, m.origin.y);
      ctx.lineTo(b.rayEnd.x, b.rayEnd.y);
      ctx.stroke();
      labels.push({
        x: b.rayEnd.x,
        y: b.rayEnd.y,
        text: "eSTA " + b.eSTA!.toFixed(1) + "°",
        color: b.color,
        outline: "#23262a",
        size: 11,
        dx: 10,
        dy: -10,
      });
    }
  }
  // head tube / bar stack+reach guides: horizontal + vertical legs from the
  // BB frame (x = 0 / y = 0) out to the marker
  var guide: PointKey[] = ["headtube", "bar"];
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  for (i = 0; i < guide.length; i++) {
    key = guide[i];
    if (!pts[key]!) continue; // missing marker -> nothing drawn
    ctx.beginPath();
    ctx.moveTo(cmpX(m, 0), cmpY(m, lp[key]!.y)); // horizontal leg
    ctx.lineTo(pts[key]!.x, pts[key]!.y);
    ctx.moveTo(pts[key]!.x, cmpY(m, 0)); // vertical leg
    ctx.lineTo(pts[key]!.x, pts[key]!.y);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.restore();
}

// Per-bike MARKERS (phase 2, opaque). BB and saddle discs get staggered
// radii (larger first): every bike's BB shares `origin` — and B/C-class
// saddles can coincide too — so equal discs would hide each other and the
// probes would find only the topmost colour. Concentric/scaled discs keep
// every colour visible with an exact common centroid; the steps (4 px for BB,
// 3 px for saddle) are wide enough that the neighbour's anti-aliased
// edge never eats the visible annulus's core, so each centroid stays exact.
function drawCompareMarkers(
  ctx: CanvasRenderingContext2D,
  m: CompareModel,
  b: CompareBike,
  idx: number,
) {
  var n = m.drawn.length,
    pts = b.pts!;
  var bbR = 10 + (n - 1 - idx) * 4;
  var sdR = 5 + (n - 1 - idx) * 3;
  var keys: PointKey[] = ["tip", "headtube", "bar"];
  let i: number;
  ctx.save();
  ctx.fillStyle = b.color;
  if (pts.bb) {
    ctx.beginPath();
    ctx.arc(pts.bb.x, pts.bb.y, bbR, 0, Math.PI * 2);
    ctx.fill();
  }
  if (pts.saddle) {
    ctx.beginPath();
    ctx.arc(pts.saddle.x, pts.saddle.y, sdR, 0, Math.PI * 2);
    ctx.fill();
  }
  for (i = 0; i < keys.length; i++) {
    if (!pts[keys[i]]!) continue;
    ctx.beginPath();
    ctx.arc(pts[keys[i]]!.x, pts[keys[i]]!.y, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// ---- optional photo overlay (§18.2, default OFF) --------------------------

function paintPhotos(
  ctx: CanvasRenderingContext2D,
  model: CompareModel,
  store: AppStore,
): {
  ready: number;
  wanted: number;
} {
  const snapshot = store.getSnapshot();
  let ready = 0;
  let wanted = 0;
  if (!snapshot.compare.overlay) return { ready, wanted };
  let reference: CompareBike | undefined;
  // Defer the reference photo without changing geometry or color order.
  for (let index = 0; index <= model.drawn.length; index++) {
    const bike = index === model.drawn.length ? reference : model.drawn[index];
    if (!bike) continue;
    if (index < model.drawn.length && bike.id === model.refId) {
      reference = bike;
      continue;
    }
    if (!bike.tab.photo || !bike.scene || "source" in bike.scene) continue;
    wanted++;
    const photo = store.runtime.overlays.get(bike.id);
    const bb = bike.scene.points.bb;
    if (!photo || !bike.cal || !bb) continue;
    ready++;
    const scale = model.PX * bike.cal.mmPerPx;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, snapshot.compare.opacity));
    ctx.translate(model.origin.x, model.origin.y);
    ctx.transform(
      scale * bike.cal.forward.x,
      -scale * bike.cal.up.x,
      scale * bike.cal.forward.y,
      -scale * bike.cal.up.y,
      0,
      0,
    );
    ctx.translate(-bb.x, -bb.y);
    ctx.drawImage(
      photo.cnv,
      0,
      0,
      photo.cnv.width,
      photo.cnv.height,
      0,
      0,
      photo.iw,
      photo.ih,
    );
    ctx.restore();
  }
  return { ready, wanted };
}

export function paintCompare(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  store: AppStore,
): void {
  const snapshot = store.getSnapshot();
  const runtime = store.runtime;
  const settings = { ...snapshot.compare, reference: snapshot.compare.refId };
  const model = compareModel(snapshot.tabs, settings, width, height);
  const labels: Label[] = [];
  if (snapshot.compare.overlay) syncComparePhotos(store, model);
  ctx.fillStyle = "#23262a";
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.translate(runtime.view.x, runtime.view.y);
  ctx.scale(runtime.view.zoom, runtime.view.zoom);
  const photos = paintPhotos(ctx, model, store);
  drawCompareProtractor(ctx, model, labels);
  model.drawn.forEach((bike, index) =>
    drawCompareLines(ctx, model, bike, index, labels),
  );
  model.drawn.forEach((bike, index) =>
    drawCompareMarkers(ctx, model, bike, index),
  );
  ctx.restore();
  ctx.save();
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  for (const label of labels) {
    const x = label.x * runtime.view.zoom + runtime.view.x + (label.dx || 0);
    const y = label.y * runtime.view.zoom + runtime.view.y + (label.dy || 0);
    ctx.font =
      "600 " + (label.size || 12) + "px 'Roboto', system-ui, sans-serif";
    ctx.lineWidth = 3;
    ctx.strokeStyle = label.outline || "#23262a";
    ctx.strokeText(label.text, x, y);
    ctx.fillStyle = label.color || "#fff";
    ctx.fillText(label.text, x, y);
  }
  ctx.restore();
  publishGhost(store, null);
  publishCompare(store, {
    active: true,
    commonPxPerMm: model.PX,
    origin: model.origin,
    refId: model.refId,
    overlay: snapshot.compare.overlay,
    opacity: snapshot.compare.opacity,
    alignMode: snapshot.compare.alignMode,
    view: { ...runtime.view },
    excluded: model.excluded,
    bikes: model.bikes.map((bike) => ({
      id: bike.id,
      name: bike.name,
      color: bike.color,
      included: bike.included,
      pxPerMm: bike.pxPerMm,
      mmPerPx: bike.mmPerPx,
      eSTA: bike.eSTA,
      rollDeg: bike.rollDeg,
      bb: bike.bb,
      pts: bike.pts,
      rayEnd: bike.rayEnd,
      values: bike.values,
    })),
    photos,
  });
}
