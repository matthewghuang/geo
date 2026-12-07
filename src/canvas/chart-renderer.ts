import type { ChartSceneV7 } from "../domain/types";
const FONT = "'Roboto', system-ui, sans-serif";
const fmt1 = (v: number) => v.toFixed(1).replace("-", "−");
export function chartSegments(scene: ChartSceneV7) {
  var p = scene.points,
    f = scene.frame;
  return [
    [p.rear!, p.bb!],
    [p.bb!, f.seatTop],
    [f.seatTop, p.rear!],
    [f.seatTop, p.headtube!],
    [p.headtube!, f.headBottom],
    [f.headBottom, p.bb!],
    [f.headBottom, p.front!],
    [p.headtube!, f.steererTop ?? null],
    [f.stemClamp ?? null, f.stemEnd ?? null],
  ];
}

export function chartCanvas(scene: ChartSceneV7): HTMLCanvasElement {
  var c = document.createElement("canvas");
  c.width = scene.imageSize.width;
  c.height = scene.imageSize.height;
  const ctx = c.getContext("2d"),
    p = scene.points,
    g = scene.geometry;
  if (!ctx) throw new Error("no 2d context");
  ctx.fillStyle = "#23262a";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = "#9aadb9";
  ctx.lineWidth = 4;
  chartSegments(scene).forEach(function (seg) {
    if (!seg[0] || !seg[1]) return;
    ctx.beginPath();
    ctx.moveTo(seg[0].x, seg[0].y);
    ctx.lineTo(seg[1].x, seg[1].y);
    ctx.stroke();
  });
  ctx.strokeStyle = "#536976";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([8, 6]);
  ctx.beginPath();
  ctx.moveTo(p.rear!.x, p.rear!.y);
  ctx.lineTo(p.front!.x, p.front!.y);
  ctx.moveTo(p.bb!.x, p.bb!.y);
  ctx.lineTo(p.headtube!.x, p.bb!.y);
  ctx.lineTo(p.headtube!.x, p.headtube!.y);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.font = "16px " + FONT;
  ctx.fillStyle = "#dbe6ee";
  ctx.fillText("GEOMETRY CHART · mm · not a photo", 24, 30);
  ctx.fillText(
    "Stack " + fmt1(g.stackMm!),
    p.headtube!.x + 14,
    (p.bb!.y + p.headtube!.y) / 2,
  );
  ctx.fillText(
    "Reach " + fmt1(scene.results.headtubeReachMm!),
    (p.bb!.x + p.headtube!.x) / 2 - 40,
    p.bb!.y + 28,
  );
  ctx.fillText(
    "Wheelbase " + fmt1(g.wheelbaseMm!),
    (p.rear!.x + p.front!.x) / 2 - 65,
    p.rear!.y + 40,
  );
  return c;
}
