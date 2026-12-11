import type { PointKey, Calibration, Point, WheelCircle } from "../domain/types";
import { POINT_KEYS } from "../domain/types";
import type { AppStore, AppSnapshot } from "../app/store";
import * as Geom from "../domain/geometry";
import { centerlineAxle, centerlineBB, estimatedAxlePoint, fitWheelCircle, FRONT_AXLE_OFFSET_MM, REAR_AXLE_OFFSET_MM, wheelOuterDiameterMm } from "../domain/measurements";
import { publishGhost } from "../app/browser-hooks";
import { rawToRectified, worldToRectified, type RectifyTransform } from "../domain/rectify";
import { activeRectify, getRectifiedImage } from "./rectify";
import { circle, fan, fmt1, fmtTheta, FONT, Label, line, paintLabels, shape, stroke } from "./draw";
import { guidePoint, projectOnGuide } from "./head-tube-guide";
export type { Label } from "./draw";
export interface DrawOptions {
  tx: number; ty: number; zoom: number; w: number; h: number;
  image: HTMLImageElement | HTMLCanvasElement;
  legend: boolean; loupe: boolean; L: number; forExport?: boolean;
}
const KEYS: PointKey[] = [...POINT_KEYS];
const COLORS: Record<PointKey, string> = {
  rear: "#3b82f6", front: "#3b82f6", bb: "#dc2626", saddle: "#16a34a",
  tip: "#ef7d1a", headtube: "#0d9488", bar: "#c026d3", headbottom: "#0f766e",
  seattop: "#65a30d", toprear: "#ea580c", topfront: "#f97316",
  referenceStart: "#a855f7", referenceEnd: "#a855f7",
};
const LBL2: Record<PointKey, string> = {
  rear: "RE", front: "FR", bb: "BB", saddle: "SD", tip: "TIP", headtube: "HT",
  bar: "HB", headbottom: "HBOT", seattop: "ST", toprear: "TTR", topfront: "TTF",
  referenceStart: "REF A", referenceEnd: "REF B",
};
const PRESETS = [74, 76, 78, 80, 82];
const BBV_COLOR = "#4682b4";
const GHOST_COLOR = "#8a48be";
const GHOST_FILL = "rgba(138,72,190,0.30)";
// Schematic side-profile silhouette: [t, d] in mm along the ghost axis.
const GHOST_PROFILE = [
  [0, 0], [12, -17], [25, -25], [40, -32], [51, -38], [100, -39],
  [140, -41], [180, -44], [215, -47], [235, -48], [244, -40], [250, -22],
  [250, 6], [230, 5], [180, 2.5], [140, 1], [80, 0], [40, 0],
];
const LOUPE_PX = 120, LOUPE_ZOOM = 4;
const mapPt = (pt: Point, rect: RectifyTransform | null): Point => (rect ? rawToRectified(pt, rect) ?? pt : pt);
export function drawScene(ctx: CanvasRenderingContext2D, o: DrawOptions, store: AppStore): void {
  const s = store.getSnapshot(), labels: Label[] = [], cal = s.measurements.cal, pts = s.editor.points;
  const rect = activeRectify(s, o.image);
  const warped = rect ? getRectifiedImage(store.runtime, o.image, rect, !!o.forExport) : null;
  const activeRect = warped ? rect : null;
  ctx.save();
  ctx.translate(o.tx, o.ty); ctx.scale(o.zoom, o.zoom);
  if (activeRect && warped) {
    ctx.drawImage(warped, 0, 0, warped.width, warped.height, 0, 0, activeRect.width, activeRect.height);
  } else {
    ctx.drawImage(o.image, 0, 0);
  }
  publishGhost(store, null);
  if (s.editor.parallaxGrid && cal && (cal.homography || cal.parallax)) drawParallaxGrid(ctx, o, cal, labels, activeRect);
  const bb = cal ? centerlineBB(pts.bb, cal) : null;
  if (cal && bb) drawBBVertical(ctx, o, cal, bb, s, labels, activeRect);
  drawFrameGuides(ctx, o, cal, bb, s, labels, activeRect);
  if (s.protractor.on && cal && bb) drawProtractor(ctx, o, cal, bb, s, labels, activeRect);
  if (s.protractor.on && cal && bb && pts.saddle && pts.tip) drawGhostSaddle(ctx, o, cal, s, labels, store, activeRect);
  drawWheelCircle(ctx, o, s, cal, labels, o.zoom, activeRect);
  if (s.editor.scaleSource === "reference" && pts.referenceStart && pts.referenceEnd) {
    line(ctx, mapPt(pts.referenceStart, activeRect), mapPt(pts.referenceEnd, activeRect),
      { color: COLORS.referenceStart, width: 2 * o.L / o.zoom });
  }
  if (cal?.homography && bb && pts.bb) {
    drawCenterline(ctx, o, labels, mapPt(bb, activeRect), mapPt(pts.bb, activeRect), COLORS.bb, "BB centerline", o.zoom);
  }
  drawMarkers(ctx, o, labels, s, o.zoom, activeRect);
  const guide = !o.forExport && s.headTubeGuide;
  if (guide) {
    const px = 1 / o.zoom, color = "#5eead4", outline = "#134e4a";
    const half = guide.picking
      ? Math.hypot((o.w / 2 - o.tx) * px - guide.center.x, (o.h / 2 - o.ty) * px - guide.center.y) + Math.hypot(o.w, o.h) * px / 2
      : guide.half;
    const a = guidePoint(guide, -half), b = guidePoint(guide, half);
    line(ctx, a, b, { color: outline, width: 5 * px });
    line(ctx, a, b, { color, width: 2 * px });
    const dot = (p: Point, fill: string) =>
      circle(ctx, p, 6 * px, { fill, stroke: outline, width: 2 * px });
    if (!guide.picking) {
      dot(a, color);
      dot(b, color);
    } else {
      if (guide.top) dot(guide.top, color);
      const pointer = store.runtime.pointer;
      if (pointer.inside && !store.runtime.spaceDown && !store.runtime.drag) {
        dot(projectOnGuide(guide, { x: (pointer.x - o.tx) * px, y: (pointer.y - o.ty) * px }), "#fff");
      }
    }
  }
  ctx.restore();
  paintLabels(ctx, labels, o.tx, o.ty, o.zoom, o.L, "rgba(0,0,0,0.75)");
  if (o.legend) drawLegend(ctx, o, s);
  if (o.loupe) drawLoupe(ctx, o, s, store, activeRect, warped);
}
function drawBBVertical(ctx: CanvasRenderingContext2D, o: DrawOptions, cal: Calibration, bb: Point, s: AppSnapshot, labels: Label[], rect: RectifyTransform | null) {
  const ppm = cal.pxPerMm;
  const top = Math.max(60, (s.measurements.result?.q.height ?? 0) + 60, (s.measurements.tip?.height ?? 0) + 60);
  let a: Point | null = null, b: Point | null = null;
  if (cal.homography || cal.parallax) {
    const bbW = Geom.unprojectPoint(bb, cal);
    if (bbW) {
      a = rect ? worldToRectified(bbW.x, bbW.y - 350, rect) : Geom.worldToImage(bbW.x, bbW.y - 350, cal, 0);
      b = rect ? worldToRectified(bbW.x, bbW.y + top, rect) : Geom.worldToImage(bbW.x, bbW.y + top, cal, 0);
    }
  }
  a ??= mapPt({ x: bb.x - cal.up.x * 350 * ppm, y: bb.y - cal.up.y * 350 * ppm }, rect);
  b ??= mapPt({ x: bb.x + cal.up.x * top * ppm, y: bb.y + cal.up.y * top * ppm }, rect);
  line(ctx, a, b, { color: BBV_COLOR, width: (1.2 * o.L) / o.zoom, dash: [(6 * o.L) / o.zoom, (5 * o.L) / o.zoom] });
  labels.push({ x: b.x, y: b.y, text: "BB vertical", color: "#cfe1f0", outline: "#274055", size: 10, dx: 6, dy: 10 });
}
function drawProtractor(ctx: CanvasRenderingContext2D, o: DrawOptions, cal: Calibration, bb: Point, s: AppSnapshot, labels: Label[], rect: RectifyTransform | null) {
  const L = o.L, z = o.zoom;
  const bbW = rect ? Geom.unprojectPoint(bb, cal) : null;
  if (rect && !bbW) return;
  const bb0D = mapPt(bb, rect);
  const Rmm = s.measurements.result?.d ?? null;
  const rawAxleSpanMm = cal.homography?.W ?? (s.editor.points.rear && s.editor.points.front
    ? Geom.distanceMm(s.editor.points.front, s.editor.points.rear, cal)
    : 1000);
  const axleSpanMm = Number.isFinite(rawAxleSpanMm) && rawAxleSpanMm > 0 ? rawAxleSpanMm : 1000;
  const rayMm = Math.max(axleSpanMm * 0.55, Rmm != null && Number.isFinite(Rmm) ? Rmm * 1.1 : 0);
  const at = (a: number, r: number) => {
    if (rect && bbW) {
      const t = (a * Math.PI) / 180, c = Math.cos(t), sn = Math.sin(t);
      return worldToRectified(bbW.x - r * c, bbW.y + r * sn, rect);
    }
    return Geom.pointAtAngle(bb, cal, a, r);
  };
  fan(ctx, labels, bb0D, at, {
    from: 60, to: 90, rayR: rayMm, rayW: (1 * L) / z, extW: (1.2 * L) / z, labelR: rayMm * 1.17,
  });
  if (Rmm == null || !Number.isFinite(Rmm)) return;
  const e = s.measurements.result!.e;
  line(ctx, bb0D, at(e, rayMm * 1.1), { color: "#cf7018", width: (2.5 * L) / z });
  labels.push({ ...mapPt(s.editor.points.saddle!, rect), text: "eSTA " + e.toFixed(1) + "\u00b0", color: "#ffd9a8", outline: "#5b3608", dx: 10, dy: -10 });
  if (rect) {
    circle(ctx, bb0D, Rmm * rect.scale, {
      stroke: "rgba(207,112,24,0.85)", width: (1.5 * L) / z, dash: [(6 * L) / z, (5 * L) / z],
    });
  } else if (cal.homography || cal.parallax) {
    ctx.save();
    ctx.strokeStyle = "rgba(207,112,24,0.85)";
    ctx.lineWidth = (1.5 * L) / z;
    ctx.setLineDash([(6 * L) / z, (5 * L) / z]);
    ctx.beginPath();
    for (let deg = 0; deg <= 360; deg += 3) {
      const pt = at(deg, Rmm);
      if (deg === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  } else {
    circle(ctx, bb0D, Rmm * cal.pxPerMm, {
      stroke: "rgba(207,112,24,0.85)", width: (1.5 * L) / z, dash: [(6 * L) / z, (5 * L) / z],
    });
  }
  for (const preset of PRESETS) {
    circle(ctx, at(preset, Rmm), (3.5 * L) / z, { stroke: "rgba(105,112,118,0.95)", width: (1.2 * L) / z });
    labels.push({ ...at(preset, Rmm * 1.055), text: String(preset), color: "#eef0f1", outline: "#2b3238", size: 10 });
  }
  const theta = s.protractor.theta, preview = at(theta, Rmm);
  line(ctx, bb0D, preview, { color: "rgba(224,123,0,0.95)", width: (1.6 * L) / z, dash: [(4 * L) / z, (4 * L) / z] });
  circle(ctx, preview, (5 * L) / z, { fill: "#e07b00" });
  labels.push({ ...at(theta, Rmm * 1.05), text: fmtTheta(theta) + "\u00b0", color: "#ffd08a", outline: "#5b3608" });
}
function drawGhostSaddle(ctx: CanvasRenderingContext2D, o: DrawOptions, cal: Calibration, s: AppSnapshot, labels: Label[], store: AppStore, rect: RectifyTransform | null) {
  const g = s.measurements.ghost;
  if (!g) return;
  const L = o.L, z = o.zoom, ppm = cal.pxPerMm;
  let points: Point[] | null = null;
  if (cal.homography || cal.parallax) {
    const w80 = Geom.unprojectPoint(g.g80, cal, 0);
    const wTip = Geom.unprojectPoint(g.gtip, cal, 0);
    if (w80 && wTip) {
      const dx = w80.x - wTip.x, dy = w80.y - wTip.y, alenW = Math.hypot(dx, dy);
      if (alenW > 1e-6) {
        const axW = { x: dx / alenW, y: dy / alenW };
        let perpW = { x: -axW.y, y: axW.x };
        if (perpW.y < 0) perpW = { x: -perpW.x, y: -perpW.y };
        const mapped = GHOST_PROFILE.map(([t, d]) => {
          const wx = wTip.x + axW.x * t + perpW.x * d, wy = wTip.y + axW.y * t + perpW.y * d;
          return rect ? worldToRectified(wx, wy, rect) : Geom.worldToImage(wx, wy, cal, 0);
        });
        if (mapped.every((pt): pt is Point => pt !== null)) points = mapped;
      }
    }
  }
  if (!points) {
    const axis = Geom.sub(g.g80, g.gtip), alen = Geom.len(axis);
    if (!(alen > 0)) return;
    const ax = { x: axis.x / alen, y: axis.y / alen }, perp = { x: -ax.y, y: ax.x };
    if (perp.x * cal.up.x + perp.y * cal.up.y < 0) { perp.x = -perp.x; perp.y = -perp.y; }
    points = GHOST_PROFILE.map(([t, d]) => mapPt({
      x: g.gtip.x + ax.x * t * ppm + perp.x * d * ppm,
      y: g.gtip.y + ax.y * t * ppm + perp.y * d * ppm,
    }, rect));
  }
  const gtipD = mapPt(g.gtip, rect), g80D = mapPt(g.g80, rect);
  shape(ctx, points, { fill: GHOST_FILL, color: GHOST_COLOR, width: (1.5 * L) / z, dash: [(6 * L) / z, (5 * L) / z] });
  circle(ctx, gtipD, (3.5 * L) / z, { fill: GHOST_COLOR });
  circle(ctx, g80D, (6.5 * L) / z, { stroke: GHOST_COLOR, width: (1.5 * L) / z });
  labels.push({ ...gtipD, text: "tip @ " + fmtTheta(g.theta) + "\u00b0", color: "#ecd9fb", outline: "#452065", dx: 10, dy: -16 });
  labels.push({ ...g80D, text: "80 mm @ " + fmtTheta(g.theta) + "\u00b0", color: "#ecd9fb", outline: "#452065", dx: 9, dy: 14 });
  publishGhost(store, { tip: { x: gtipD.x, y: gtipD.y }, point80: { x: g80D.x, y: g80D.y }, theta: g.theta });
}
function drawFrameGuides(ctx: CanvasRenderingContext2D, o: DrawOptions, cal: Calibration | null, bb: Point | null, s: AppSnapshot, labels: Label[], rect: RectifyTransform | null) {
  if (!cal) return;
  const p = s.editor.points;
  const guide = (a: Point | null, b: Point | null, color: string, label: string) => {
    if (!a || !b) return;
    const aD = mapPt(a, rect), bD = mapPt(b, rect);
    line(ctx, aD, bD, { color, width: 1.5 / o.zoom, dash: [6 / o.zoom, 4 / o.zoom] });
    labels.push({ x: (aD.x + bD.x) / 2, y: (aD.y + bD.y) / 2, text: label, color });
  };
  guide(p.headtube, p.headbottom, "#0f766e", "Head axis");
  guide(bb, p.seattop, "#65a30d", "Seat axis");
  guide(p.toprear, p.topfront, "#ea580c", "Top tube");
  const top = p.headtube, seat = p.seattop;
  if (!top || !bb || !seat) return;
  let end: Point | null = null;
  if (cal.homography || cal.parallax) {
    const bbW = Geom.unprojectPoint(bb, cal);
    const seatQ = Geom.project(seat, bb, cal);
    const headQ = Geom.project(top, bb, cal);
    if (bbW && Math.abs(seatQ.height) > 1e-8) {
      const ix = bbW.x + (seatQ.h * headQ.height) / seatQ.height;
      if (Number.isFinite(ix)) {
        end = rect ? worldToRectified(ix, bbW.y + headQ.height, rect) : Geom.worldToImage(ix, bbW.y + headQ.height, cal, 0);
      }
    }
  }
  if (!end) {
    const seatHeight = (seat.x - bb.x) * cal.up.x + (seat.y - bb.y) * cal.up.y;
    const topHeight = (top.x - bb.x) * cal.up.x + (top.y - bb.y) * cal.up.y;
    if (!(Math.abs(seatHeight) > 1e-8)) return;
    const k = topHeight / seatHeight;
    if (!Number.isFinite(k)) return;
    const hit = { x: bb.x + k * (seat.x - bb.x), y: bb.y + k * (seat.y - bb.y) };
    const delta = (hit.x - top.x) * cal.forward.x + (hit.y - top.y) * cal.forward.y;
    if (!Number.isFinite(delta)) return;
    end = mapPt({ x: top.x + cal.forward.x * delta, y: top.y + cal.forward.y * delta }, rect);
  }
  const topD = mapPt(top, rect);
  line(ctx, topD, end, { color: "#84cc16", width: 1.5 / o.zoom, dash: [3 / o.zoom, 4 / o.zoom] });
  labels.push({ x: (topD.x + end.x) / 2, y: (topD.y + end.y) / 2, text: "Effective TT", color: "#84cc16" });
}
function drawCenterline(ctx: CanvasRenderingContext2D, o: DrawOptions, labels: Label[] | null, center: Point, visible: Point, color: string, text: string, z: number) {
  line(ctx, center, visible, { color, width: (2 * o.L) / z });
  circle(ctx, center, (3.5 * o.L) / z, { fill: "#fff", stroke: color, width: o.L / z });
  labels?.push({ ...center, text, color, dx: 0, dy: 14, size: 10 });
}
function drawOneWheel(
  ctx: CanvasRenderingContext2D, o: DrawOptions, labels: Label[] | null,
  wc: WheelCircle | null,
  rimPts: Point[] | null,
  axleMarker: Point | null,
  cal: Calibration | null,
  active: boolean,
  color: string,
  fillRgb: string,
  prefix: string,
  diamMm: number | null,
  selectedIdx: number | null = null,
  z = o.zoom,
  rect: RectifyTransform | null = null,
) {
  if (!wc && !rimPts?.length) return;
  const L = o.L, arm = (8 * L) / z;
  if (wc) {
    const { center, radiusPx } = wc;
    const target = prefix === "Front" ? "front" : "rear";
    const estAxle = !active ? estimatedAxlePoint(target, wc, cal) : center;
    const estAxleD = mapPt(estAxle, rect);
    const centerD = mapPt(center, rect);
    // The crosshair marks the camera-facing end, not the bike centerline.
    circle(ctx, estAxleD, (12 * L) / z, {
      fill: `rgba(${fillRgb}, 0.14)`,
      stroke: color,
      width: (1.5 * L) / z,
      dash: [(3 * L) / z, (3 * L) / z],
    });
    line(ctx, { x: estAxleD.x - arm, y: estAxleD.y }, { x: estAxleD.x + arm, y: estAxleD.y }, { color, width: (1.5 * L) / z });
    line(ctx, { x: estAxleD.x, y: estAxleD.y - arm }, { x: estAxleD.x, y: estAxleD.y + arm }, { color, width: (1.5 * L) / z });
    circle(ctx, estAxleD, (2.5 * L) / z, { fill: color });
    if (!active && cal?.homography) {
      const rawCenterline = centerlineAxle(target, axleMarker, cal);
      const centerline = rawCenterline && (rect ? rawToRectified(rawCenterline, rect) : rawCenterline);
      const visible = rect ? rawToRectified(estAxle, rect) : estAxle;
      if (centerline && visible) {
        // Same world X/Y at both ends. Only depth changes along this segment.
        drawCenterline(ctx, o, labels, centerline, visible, color, "Centerline", z);
      }
    }
    if (!active && axleMarker) {
      const offsetPx = Geom.len(Geom.sub(axleMarker, estAxle));
      if (offsetPx >= 2) {
        const hubZ = target === "front" ? FRONT_AXLE_OFFSET_MM : REAR_AXLE_OFFSET_MM;
        const offsetMm = cal ? Geom.distanceMm(axleMarker, estAxle, cal, hubZ, hubZ) : null;
        const warn = offsetMm != null ? offsetMm > 5 : offsetPx > 8;
        const lineColor = warn ? "#f59e0b" : color;
        const axleD = mapPt(axleMarker, rect);
        line(ctx, axleD, estAxleD, { color: lineColor, width: (1.5 * L) / z, dash: [(4 * L) / z, (3 * L) / z] });
        const deltaText = offsetMm != null ? `Δ ${fmt1(offsetMm)} mm` : `Δ ${fmt1(offsetPx)} px`;
        labels?.push({ x: (axleD.x + estAxleD.x) / 2, y: (axleD.y + estAxleD.y) / 2, text: deltaText, color: lineColor, dx: 0, dy: -8, size: 10 });
      }
    }
    if (radiusPx > 0) {
      const fill = active ? `rgba(${fillRgb}, 0.14)` : `rgba(${fillRgb}, 0.08)`;
      const width = (active ? 2 : 1.5) * L / z;
      const dash = active ? undefined : [(6 * L) / z, (4 * L) / z];
      let drewProjected = false;
      let labelCenter = centerD;
      let labelR = radiusPx;
      if (!active && cal?.homography && diamMm && diamMm > 0) {
        const cxW = prefix === "Front" ? cal.homography.W : 0;
        const rMm = diamMm / 2;
        if (rect) {
          const rc = worldToRectified(cxW, 0, rect);
          const rr = rMm * rect.scale;
          circle(ctx, rc, rr, { fill, stroke: color, width, dash });
          labelCenter = rc;
          labelR = rr;
          drewProjected = true;
        } else {
          const poly: Point[] = [];
          let allOk = true;
          for (let i = 0; i < 72; i++) {
            const a = (i / 72) * Math.PI * 2;
            const pt = Geom.worldToImage(cxW + rMm * Math.cos(a), rMm * Math.sin(a), cal, 0);
            if (!pt) { allOk = false; break; }
            poly.push(pt);
          }
          if (allOk && poly.length === 72) {
            shape(ctx, poly, { fill, color, width, dash });
            drewProjected = true;
          }
        }
      }
      if (!drewProjected && rect) {
        const poly: Point[] = [];
        let allOk = true;
        const el = wc.ellipse;
        const ca = el ? Math.cos(el.angleRad) : 1, sa = el ? Math.sin(el.angleRad) : 0;
        for (let i = 0; i < 72; i++) {
          const a = (i / 72) * Math.PI * 2;
          const rawPt = el
            ? {
                x: center.x + el.rx * Math.cos(a) * ca - el.ry * Math.sin(a) * sa,
                y: center.y + el.rx * Math.cos(a) * sa + el.ry * Math.sin(a) * ca,
              }
            : { x: center.x + radiusPx * Math.cos(a), y: center.y + radiusPx * Math.sin(a) };
          const mapped = rawToRectified(rawPt, rect);
          if (!mapped) { allOk = false; break; }
          poly.push(mapped);
        }
        if (allOk && poly.length === 72) {
          shape(ctx, poly, { fill, color, width, dash });
          drewProjected = true;
        }
      }
      // Raw pixel geometry is only valid on the unrectified photo. On a rectified
      // canvas a failed inverse map must not fall back to raw coordinates.
      if (!drewProjected && wc.ellipse && !rect) {
        ctx.save();
        if (dash) ctx.setLineDash(dash);
        ctx.beginPath();
        ctx.ellipse(center.x, center.y, wc.ellipse.rx, wc.ellipse.ry, wc.ellipse.angleRad, 0, Math.PI * 2);
        ctx.fillStyle = fill; ctx.fill();
        ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
        ctx.restore();
        drewProjected = true;
      }
      if (!drewProjected && !rect) {
        circle(ctx, centerD, radiusPx, { fill, stroke: color, width, dash });
      }
      const ovalText = !cal?.homography && wc.ovalizationPct != null ? ` · oval ${fmt1(wc.ovalizationPct)}%` : "";
      const labelText = `${prefix} Ø ${fmt1(radiusPx * 2)} px` + (diamMm ? ` (${diamMm} mm)` : "") + ovalText;
      labels?.push({ x: labelCenter.x, y: labelCenter.y - labelR, text: labelText, color, dx: 0, dy: -10 });
    }
  }
  if (rimPts?.length) {
    rimPts.forEach((pt, i) => {
      const ptD = rect ? rawToRectified(pt, rect) : pt;
      if (!ptD) return;
      circle(ctx, ptD, (3.5 * L) / z, { fill: active ? color : `rgba(${fillRgb}, 0.7)`, stroke: "#ffffff", width: (1 * L) / z });
      if (active && selectedIdx === i) {
        circle(ctx, ptD, (8 * L) / z, { stroke: color, width: (1.2 * L) / z, dash: [(3 * L) / z, (3 * L) / z] });
      }
      if (active) labels?.push({ x: ptD.x, y: ptD.y, text: String(i + 1), color, dx: 7, dy: -7, size: 10 });
    });
  }
}
function drawWheelCircle(
  ctx: CanvasRenderingContext2D, o: DrawOptions, s: AppSnapshot, cal: Calibration | null,
  labels: Label[] | null, z = o.zoom, rect: RectifyTransform | null = null,
) {
  const activePts = s.editor.wheelCalPoints;
  const activeTarget = activePts !== null ? (s.editor.wheelCalTarget ?? "rear") : null;
  const diamMm = s.editor.wheelBsdMm && s.editor.wheelBsdMm > 0 && s.editor.wheelGHeightMm != null && s.editor.wheelGHeightMm >= 0
    ? wheelOuterDiameterMm(s.editor.wheelBsdMm, s.editor.wheelGHeightMm) : null;
  const showCommitted = s.editor.scaleSource === "wheel";
  const rearActive = activeTarget === "rear";
  const frontActive = activeTarget === "front";
  drawOneWheel(
    ctx, o, labels,
    rearActive ? fitWheelCircle(activePts!) : (showCommitted ? s.editor.wheelCircle : null),
    rearActive ? activePts : (showCommitted ? s.editor.wheelCircle?.points ?? null : null),
    s.editor.points.rear, cal,
    rearActive, "#2563eb", "37, 99, 235", "Rear", diamMm,
    rearActive ? s.editor.wheelCalSelected : null, z, rect,
  );
  drawOneWheel(
    ctx, o, labels,
    frontActive ? fitWheelCircle(activePts!) : (showCommitted ? s.editor.frontWheelCircle : null),
    frontActive ? activePts : (showCommitted ? s.editor.frontWheelCircle?.points ?? null : null),
    s.editor.points.front, cal,
    frontActive, "#0891b2", "8, 145, 178", "Front", diamMm,
    frontActive ? s.editor.wheelCalSelected : null, z, rect,
  );
}
function drawParallaxGrid(ctx: CanvasRenderingContext2D, o: DrawOptions, cal: Calibration, labels: Label[], rect: RectifyTransform | null) {
  const step = 100;
  const xMin = -300, xMax = 1400, yMin = -400, yMax = 900;
  const cols = (xMax - xMin) / step, rows = (yMax - yMin) / step;
  const rawGrid: (Point | null)[][] = [];
  const drawGrid: (Point | null)[][] = [];
  for (let r = 0; r <= rows; r++) {
    const rawRow: (Point | null)[] = [];
    const drawRow: (Point | null)[] = [];
    const Y = yMin + r * step;
    for (let c = 0; c <= cols; c++) {
      const X = xMin + c * step;
      const raw = Geom.worldToImage(X, Y, cal);
      rawRow.push(raw);
      drawRow.push(rect ? worldToRectified(X, Y, rect) : raw);
    }
    rawGrid.push(rawRow);
    drawGrid.push(drawRow);
  }
  const lw = (0.9 * o.L) / o.zoom;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const r00 = rawGrid[r][c], r10 = rawGrid[r][c + 1], r11 = rawGrid[r + 1][c + 1], r01 = rawGrid[r + 1][c];
      const p00 = drawGrid[r][c], p10 = drawGrid[r][c + 1], p11 = drawGrid[r + 1][c + 1], p01 = drawGrid[r + 1][c];
      if (!r00 || !r10 || !r11 || !r01 || !p00 || !p10 || !p11 || !p01) continue;
      const hx = (Math.hypot(r10.x - r00.x, r10.y - r00.y) + Math.hypot(r11.x - r01.x, r11.y - r01.y)) / 2;
      const hy = (Math.hypot(r01.x - r00.x, r01.y - r00.y) + Math.hypot(r11.x - r10.x, r11.y - r10.y)) / 2;
      const localPxPerMm = (hx + hy) / (2 * step);
      const devPct = ((localPxPerMm / cal.pxPerMm) - 1) * 100;
      const absDev = Math.abs(devPct);
      const fill = absDev >= 5 ? "rgba(239, 68, 68, 0.24)"
        : absDev >= 2 ? "rgba(245, 158, 11, 0.18)"
        : "rgba(34, 197, 94, 0.10)";
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(p00.x, p00.y);
      ctx.lineTo(p10.x, p10.y);
      ctx.lineTo(p11.x, p11.y);
      ctx.lineTo(p01.x, p01.y);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
      ctx.lineWidth = lw;
      ctx.stroke();
      ctx.restore();
      if (r === rows - 1 && c % 3 === 0) {
        const sign = devPct >= 0 ? "+" : "";
        const color = absDev >= 5 ? "#fca5a5" : absDev >= 2 ? "#fcd34d" : "#86efac";
        labels.push({ x: (p01.x + p11.x) / 2, y: (p01.y + p11.y) / 2, text: `${sign}${devPct.toFixed(1)}%`, color, dx: 0, dy: -8, size: 10 });
      }
    }
  }
}
function drawMarkers(ctx: CanvasRenderingContext2D, o: DrawOptions, labels: Label[] | null, s: AppSnapshot, z = o.zoom, rect: RectifyTransform | null = null) {
  const L = o.L;
  for (const key of KEYS) {
    const raw = s.editor.points[key];
    if (!raw) continue;
    const p = mapPt(raw, rect);
    const color = COLORS[key], arm = (7 * L) / z;
    line(ctx, { x: p.x - arm, y: p.y }, { x: p.x + arm, y: p.y }, { color, width: (1.5 * L) / z });
    line(ctx, { x: p.x, y: p.y - arm }, { x: p.x, y: p.y + arm }, { color, width: (1.5 * L) / z });
    if (s.editor.selected === key)
      circle(ctx, p, (10 * L) / z, { stroke: color, width: (1 * L) / z, dash: [(3 * L) / z, (3 * L) / z] });
    circle(ctx, p, (2.5 * L) / z, { fill: color });
    labels?.push({ x: p.x, y: p.y, text: LBL2[key], color, dx: 9, dy: -8 });
  }
}
function drawLoupe(
  ctx: CanvasRenderingContext2D, o: DrawOptions, s: AppSnapshot, store: AppStore,
  rect: RectifyTransform | null, warped: HTMLCanvasElement | null,
) {
  const runtime = store.runtime;
  if (!runtime.img || !runtime.pointer.inside || runtime.spaceDown || s.compare.active || s.editor.chartScene) return;
  const L = o.L, size = LOUPE_PX * L, x0 = o.w - size - 10 * L, y0 = 10 * L;
  const cx = x0 + size / 2, cy = y0 + size / 2, view = runtime.view;
  const imgPt = {
    x: (runtime.pointer.x - view.x) / view.zoom,
    y: (runtime.pointer.y - view.y) / view.zoom,
  };
  ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, size, size); ctx.clip();
  ctx.fillStyle = "#1b1d1f"; ctx.fillRect(x0, y0, size, size);
  const lz = o.zoom * LOUPE_ZOOM;
  ctx.translate(cx, cy); ctx.scale(lz, lz); ctx.translate(-imgPt.x, -imgPt.y);
  if (rect && warped) {
    ctx.drawImage(warped, 0, 0, warped.width, warped.height, 0, 0, rect.width, rect.height);
  } else {
    ctx.drawImage(runtime.img, 0, 0);
  }
  drawWheelCircle(ctx, o, s, s.measurements.cal, null, lz, rect);
  drawMarkers(ctx, o, null, s, lz, rect);
  ctx.restore();
  ctx.save();
  const ca = 8 * L;
  stroke(ctx, [
    [{ x: cx - ca, y: cy }, { x: cx + ca, y: cy }],
    [{ x: cx, y: cy - ca }, { x: cx, y: cy + ca }],
  ], { color: "rgba(255,255,255,0.9)", width: L });
  ctx.strokeStyle = "#888f95"; ctx.strokeRect(x0 + 0.5 * L, y0 + 0.5 * L, size - L, size - L);
  ctx.font = "600 " + 10 * L + "px " + FONT;
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.textAlign = "right"; ctx.textBaseline = "bottom";
  ctx.fillText(LOUPE_ZOOM + "×", x0 + size - 3 * L, y0 + size - 3 * L);
  ctx.restore();
}
function drawLegend(ctx: CanvasRenderingContext2D, o: DrawOptions, s: AppSnapshot) {
  const res = s.measurements.result, cal = s.measurements.cal, tq = s.measurements.tip, frame = s.measurements.frame;
  const dash = "\u2014", mm = (n: number | null, unit = " mm") => (n == null ? dash : fmt1(n) + unit);
  const rows = [
    "eSTA photo tool \u00b7 " + (s.editor.photoName || "untitled"),
    "eSTA " + (res ? fmt1(res.e) + "\u00b0" : dash) + "    diagonal " + (res ? fmt1(res.d) + " mm" : dash),
    "setback " + (res ? fmt1(res.q.setback) + " mm" : dash) + "    height " + (res ? fmt1(res.d) + " mm" : dash),
  ];
  if (tq) rows.push("tip setback " + (tq.setback < 0 ? fmt1(-tq.setback) + " mm ahead" : fmt1(tq.setback) + " mm") + "    tip height " + fmt1(tq.dist) + " mm");
  if (s.measurements.ht) rows.push("head tube stack " + fmt1(s.measurements.ht.stack) + " mm    reach " + fmt1(s.measurements.ht.reach) + " mm");
  if (s.measurements.bar) rows.push("bar clamp centre stack " + fmt1(s.measurements.bar.stack) + " mm    reach " + fmt1(s.measurements.bar.reach) + " mm");
  if (frame.frontCentreMm != null) rows.push("front centre " + mm(frame.frontCentreMm));
  if (frame.chainstayMm != null || frame.bbDropMm != null) rows.push("chainstay " + mm(frame.chainstayMm) + "    BB drop " + mm(frame.bbDropMm));
  if (frame.seatTubeLengthMm != null) rows.push("seat tube length " + mm(frame.seatTubeLengthMm));
  if (frame.forkRakeMm != null) rows.push("fork rake " + mm(frame.forkRakeMm) + " (perpendicular offset)");
  if (frame.forkLengthMm != null) rows.push("fork length " + mm(frame.forkLengthMm) + " (head-tube bottom to axle; crown proxy)");
  if (frame.headTubeLengthMm != null || frame.headTubeAngleDeg != null) rows.push("head tube " + mm(frame.headTubeLengthMm) + "    head angle " + mm(frame.headTubeAngleDeg, "\u00b0"));
  if (frame.effectiveSeatTubeAngleDeg != null) rows.push("effective seat angle " + mm(frame.effectiveSeatTubeAngleDeg, "\u00b0"));
  if (frame.effectiveTopTubeMm != null || frame.topTubeAngleDeg != null) rows.push("effective top tube " + mm(frame.effectiveTopTubeMm) + "    actual top-tube angle " + mm(frame.topTubeAngleDeg, "\u00b0"));
  rows.push("exported " + new Date().toLocaleString());
  let fs = Math.max(11, Math.round(o.h * 0.02)), lh = fs * 1.35, pad = fs * 0.6, maxw = 0;
  ctx.save();
  for (let tries = 0; tries < 3 && fs > 8; tries++) {
    ctx.font = "600 " + fs + "px " + FONT;
    maxw = 0;
    for (const row of rows) maxw = Math.max(maxw, ctx.measureText(row).width);
    if (maxw + pad * 2 <= o.w - fs * 2) break;
    fs = Math.max(8, Math.floor(fs * 0.8)); lh = fs * 1.35; pad = fs * 0.6;
  }
  ctx.font = "600 " + fs + "px " + FONT;
  maxw = 0;
  for (const row of rows) maxw = Math.max(maxw, ctx.measureText(row).width);
  const bw = Math.min(maxw + pad * 2, o.w - fs * 2), bh = rows.length * lh + pad;
  const bx = fs, by = Math.max(fs, o.h - bh - fs);
  ctx.fillStyle = "rgba(255,255,255,0.88)"; ctx.strokeStyle = "rgba(0,0,0,0.45)";
  ctx.lineWidth = Math.max(1, fs * 0.08);
  ctx.beginPath(); ctx.rect(bx, by, bw, bh); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#1c2126"; ctx.textAlign = "left"; ctx.textBaseline = "top";
  rows.forEach((row, i) => ctx.fillText(row, bx + pad, by + pad * 0.6 + i * lh));
  ctx.restore();
}
