import type { Point } from "../domain/types";
export interface Label {
  x: number; y: number; text: string;
  color?: string; outline?: string; size?: number; dx?: number; dy?: number;
}
export interface StrokeStyle {
  color: string; width: number;
  dash?: number[]; offset?: number; alpha?: number;
}
export interface CircleStyle { fill?: string; stroke?: string; width?: number; dash?: number[] }
export const FONT = "'Roboto', system-ui, sans-serif";
export const fmt1 = (value: number) => value.toFixed(1).replace("-", "−");
export const fmtTheta = (value: number) => value.toFixed(2).replace(/\.?0+$/, "").replace("-", "−");
export function stroke(ctx: CanvasRenderingContext2D, segments: readonly (readonly [Point | null, Point | null])[], s: StrokeStyle): void {
  ctx.save();
  ctx.strokeStyle = s.color; ctx.lineWidth = s.width;
  if (s.dash) ctx.setLineDash(s.dash);
  if (s.offset) ctx.lineDashOffset = s.offset;
  if (s.alpha != null) ctx.globalAlpha = s.alpha;
  ctx.beginPath();
  for (const [a, b] of segments) {
    if (!a || !b) continue;
    ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
  }
  ctx.stroke(); ctx.restore();
}
export const line = (ctx: CanvasRenderingContext2D, a: Point | null, b: Point | null, s: StrokeStyle) =>
  stroke(ctx, [[a, b]], s);
export function circle(ctx: CanvasRenderingContext2D, p: Point, r: number, s: CircleStyle): void {
  ctx.save();
  if (s.dash) ctx.setLineDash(s.dash);
  ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  if (s.fill) { ctx.fillStyle = s.fill; ctx.fill(); }
  if (s.stroke) { ctx.strokeStyle = s.stroke; ctx.lineWidth = s.width ?? 1; ctx.stroke(); }
  ctx.restore();
}
export function shape(ctx: CanvasRenderingContext2D, points: readonly Point[], s: Required<Pick<CircleStyle, "fill">> & StrokeStyle): void {
  ctx.save(); ctx.beginPath();
  points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath(); ctx.fillStyle = s.fill; ctx.fill();
  ctx.strokeStyle = s.color; ctx.lineWidth = s.width;
  if (s.dash) ctx.setLineDash(s.dash);
  ctx.stroke(); ctx.restore();
}
export function paintLabels(ctx: CanvasRenderingContext2D, labels: readonly Label[], tx: number, ty: number, zoom: number, L: number, outline: string): void {
  ctx.save();
  ctx.lineJoin = "round"; ctx.textAlign = "left"; ctx.textBaseline = "middle";
  for (const label of labels) {
    const x = label.x * zoom + tx + (label.dx || 0) * L;
    const y = label.y * zoom + ty + (label.dy || 0) * L;
    ctx.font = `600 ${((label.size || 12) * L).toFixed(1)}px ${FONT}`;
    ctx.strokeStyle = label.outline || outline; ctx.lineWidth = 3 * L;
    ctx.strokeText(label.text, x, y);
    ctx.fillStyle = label.color || "#ffffff"; ctx.fillText(label.text, x, y);
  }
  ctx.restore();
}
export interface Fan {
  from: number; to: number; rayR: number; rayW: number; extW: number; extFrom?: number; extTo?: number; labelR: number; labelFrom?: number; labelTo?: number;
  ticks?: { r: number; width: number; short?: number; long?: number }; arc?: { r: number; color?: string; width?: number; dash?: number[]; step?: number };
}
export function fan(ctx: CanvasRenderingContext2D, labels: Label[], origin: Point, at: (angle: number, r: number) => Point, o: Fan): void {
  ctx.save(); ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(70,80,90,0.5)"; ctx.lineWidth = o.rayW; ctx.beginPath();
  for (let a = o.from; a <= o.to; a++) {
    if (a % 5 === 0) continue;
    const p = at(a, o.rayR);
    ctx.moveTo(origin.x, origin.y); ctx.lineTo(p.x, p.y);
  }
  ctx.stroke();
  ctx.strokeStyle = "rgba(55,65,75,0.7)"; ctx.lineWidth = o.extW; ctx.beginPath();
  for (let a = o.extFrom ?? o.from; a <= (o.extTo ?? o.to); a += 5) {
    const p = at(a, o.rayR * 1.1);
    ctx.moveTo(origin.x, origin.y); ctx.lineTo(p.x, p.y);
  }
  ctx.stroke();
  if (o.ticks) {
    const { r, width, short = 4, long = 7 } = o.ticks;
    ctx.strokeStyle = "rgba(90,100,110,0.95)"; ctx.lineWidth = width; ctx.beginPath();
    for (let a = o.from; a <= o.to; a++) {
      const e = a % 5 === 0 ? long : short, p1 = at(a, r - e), p2 = at(a, r + e);
      ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
    }
    ctx.stroke();
  }
  if (o.arc) {
    const { r, color = "rgba(207,112,24,0.85)", width = 1.5, dash = [6, 5], step = 0.5 } = o.arc;
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.beginPath();
    for (let a = o.from; a <= o.to; a += step) {
      const p = at(a, r);
      if (a === o.from) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
    }
    ctx.stroke(); ctx.setLineDash([]);
  }
  ctx.restore();
  for (let a = o.labelFrom ?? o.from; a <= (o.labelTo ?? o.to); a += 5) {
    const p = at(a, o.labelR);
    labels.push({ x: p.x, y: p.y, text: a + "°", color: "#f4f6f7", outline: "#2b3238", size: 11 });
  }
}
