import type { CompareModel, CompareBike, Point, PointKey } from "../domain/types";
import * as Geom from "../domain/geometry";
import { BB_SPINDLE_OFFSET_MM } from "../domain/measurements";
import { worldToRectified } from "../domain/rectify";
import { chartSegments } from "./chart-renderer";
import type { AppSnapshot, AppStore } from "../app/store";
import { compareModel } from "../domain/comparison";
import { publishCompare, publishGhost } from "../app/browser-hooks";
import { syncComparePhotos } from "./images";
import { fan, Label, line, paintLabels } from "./draw";
const CMP_LINE_A = 0.75;
const models = new WeakMap<AppSnapshot, CompareModel>();
const cmpX = (m: CompareModel, x: number) => m.origin.x + x * m.PX;
const cmpY = (m: CompareModel, y: number) => m.origin.y - y * m.PX;
function drawCompareProtractor(ctx: CanvasRenderingContext2D, m: CompareModel, labels: Label[]) {
  const at = (a: number, r: number) => {
    const t = (a * Math.PI) / 180;
    return { x: m.origin.x - r * m.PX * Math.cos(t), y: m.origin.y - r * m.PX * Math.sin(t) };
  };
  fan(ctx, labels, m.origin, at, {
    from: 70, to: 82, rayR: m.R, rayW: 1, extW: 1.2, extTo: 80,
    labelR: m.R * 1.17, labelTo: 80,
    ticks: { r: m.R, width: 1.2 }, arc: { r: m.R },
  });
}
function drawCompareLines(
  ctx: CanvasRenderingContext2D,
  m: CompareModel,
  b: CompareBike,
  idx: number,
  labels: Label[],
) {
  const pts = b.pts!, lp = b.lp!;
  ctx.save(); ctx.globalAlpha = CMP_LINE_A; ctx.strokeStyle = b.color;
  if (b.scene && "source" in b.scene && b.scene.source === "geometry-chart") {
    const scene = b.scene;
    for (const seg of chartSegments(scene)) {
      if (!seg[0] || !seg[1]) continue;
      const a = Geom.project(seg[0], scene.points.bb!, b.cal!);
      const c = Geom.project(seg[1], scene.points.bb!, b.cal!);
      line(ctx, { x: cmpX(m, a.h), y: cmpY(m, a.v) }, { x: cmpX(m, c.h), y: cmpY(m, c.v) }, { color: b.color, width: 3, alpha: CMP_LINE_A });
    }
  }
  if (pts.rear && pts.front) {
    ctx.lineWidth = 1.5; ctx.setLineDash([6, 5]); ctx.lineDashOffset = -idx * 3.7;
    ctx.beginPath(); ctx.moveTo(pts.rear.x, pts.rear.y); ctx.lineTo(pts.front.x, pts.front.y); ctx.stroke();
    ctx.lineDashOffset = 0; ctx.setLineDash([]);
  }
  let topMm = 60;
  for (const key of ["saddle", "tip"] as PointKey[])
    if (lp[key] && lp[key]!.y + 60 > topMm) topMm = lp[key]!.y + 60;
  ctx.lineWidth = 1.2; ctx.setLineDash([6, 5]); ctx.lineDashOffset = -idx * 4.3;
  ctx.beginPath(); ctx.moveTo(cmpX(m, 0), cmpY(m, -350)); ctx.lineTo(cmpX(m, 0), cmpY(m, topMm)); ctx.stroke();
  ctx.lineDashOffset = 0; ctx.setLineDash([]);
  if (pts.saddle) {
    ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(m.origin.x, m.origin.y); ctx.lineTo(pts.saddle.x, pts.saddle.y); ctx.stroke();
    if (b.rayEnd) {
      ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(m.origin.x, m.origin.y); ctx.lineTo(b.rayEnd.x, b.rayEnd.y); ctx.stroke();
      labels.push({
        ...b.rayEnd, text: "eSTA " + b.eSTA!.toFixed(1) + "°", color: b.color,
        outline: "#23262a", size: 11, dx: 10, dy: -10,
      });
    }
  }
  ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
  for (const key of ["headtube", "bar"] as PointKey[]) {
    const p = pts[key];
    if (!p) continue;
    ctx.beginPath();
    ctx.moveTo(cmpX(m, 0), cmpY(m, lp[key]!.y)); ctx.lineTo(p.x, p.y);
    ctx.moveTo(p.x, cmpY(m, 0)); ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }
  ctx.setLineDash([]); ctx.restore();
}
function drawCompareMarkers(ctx: CanvasRenderingContext2D, m: CompareModel, b: CompareBike, idx: number) {
  const n = m.drawn.length, pts = b.pts!;
  const marks: [Point | null, number][] = [
    [pts.bb, 10 + (n - 1 - idx) * 4],
    [pts.saddle, 5 + (n - 1 - idx) * 3],
    [pts.tip, 3],
    [pts.headtube, 3],
    [pts.bar, 3],
  ];
  ctx.save(); ctx.fillStyle = b.color;
  for (const [p, r] of marks) {
    if (!p) continue;
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}
function paintPhotos(ctx: CanvasRenderingContext2D, model: CompareModel, store: AppStore): { ready: number; wanted: number } {
  const snapshot = store.getSnapshot();
  let ready = 0, wanted = 0, reference: CompareBike | undefined;
  if (!snapshot.compare.overlay) return { ready, wanted };
  for (let index = 0; index <= model.drawn.length; index++) {
    const bike = index === model.drawn.length ? reference : model.drawn[index];
    if (!bike) continue;
    if (index < model.drawn.length && bike.id === model.refId) { reference = bike; continue; }
    if (!bike.tab.photo || !bike.scene || "source" in bike.scene) continue;
    wanted++;
    const photo = store.runtime.overlays.get(bike.id), bb = bike.scene.points.bb;
    if (!photo || !bike.cal || !bb) continue;
    ready++;
    if (photo.rect) {
      const bbW = Geom.unprojectPoint(bb, bike.cal, BB_SPINDLE_OFFSET_MM);
      if (!bbW) continue;
      const bbRect = worldToRectified(bbW.x, bbW.y, photo.rect);
      const s = model.PX / photo.rect.scale;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, snapshot.compare.opacity));
      ctx.translate(model.origin.x, model.origin.y);
      ctx.scale(photo.rect.dir * s, s);
      ctx.translate(-bbRect.x, -bbRect.y);
      ctx.drawImage(photo.cnv, 0, 0, photo.cnv.width, photo.cnv.height, 0, 0, photo.iw, photo.ih);
      ctx.restore();
      continue;
    }
    const scale = model.PX * bike.cal.mmPerPx;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, snapshot.compare.opacity));
    ctx.translate(model.origin.x, model.origin.y);
    ctx.transform(
      scale * bike.cal.forward.x, -scale * bike.cal.up.x,
      scale * bike.cal.forward.y, -scale * bike.cal.up.y, 0, 0,
    );
    ctx.translate(-bb.x, -bb.y);
    ctx.drawImage(photo.cnv, 0, 0, photo.cnv.width, photo.cnv.height, 0, 0, photo.iw, photo.ih);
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
  const snapshot = store.getSnapshot(), runtime = store.runtime;
  let model = models.get(snapshot);
  if (!model || model.W !== width || model.H !== height) {
    model = compareModel(snapshot.tabs, { ...snapshot.compare, reference: snapshot.compare.refId }, width, height);
    models.set(snapshot, model);
  }
  const labels: Label[] = [];
  if (snapshot.compare.overlay) syncComparePhotos(store, model);
  ctx.fillStyle = "#23262a"; ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.translate(runtime.view.x, runtime.view.y); ctx.scale(runtime.view.zoom, runtime.view.zoom);
  const photos = paintPhotos(ctx, model, store);
  drawCompareProtractor(ctx, model, labels);
  model.drawn.forEach((bike, index) => drawCompareLines(ctx, model, bike, index, labels));
  model.drawn.forEach((bike, index) => drawCompareMarkers(ctx, model, bike, index));
  ctx.restore();
  paintLabels(ctx, labels, runtime.view.x, runtime.view.y, runtime.view.zoom, 1, "#23262a");
  publishGhost(store, null);
  publishCompare(store, {
    active: true, commonPxPerMm: model.PX, origin: model.origin, refId: model.refId,
    overlay: snapshot.compare.overlay, opacity: snapshot.compare.opacity,
    alignMode: snapshot.compare.alignMode, view: { ...runtime.view },
    excluded: model.excluded,
    bikes: model.bikes.map((bike) => ({
      id: bike.id, name: bike.name, color: bike.color, included: bike.included,
      pxPerMm: bike.pxPerMm, mmPerPx: bike.mmPerPx, eSTA: bike.eSTA, rollDeg: bike.rollDeg,
      bb: bike.bb, pts: bike.pts, rayEnd: bike.rayEnd, values: bike.values,
    })),
    photos,
  });
}
