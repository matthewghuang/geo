import type { ChartSceneV7, Point } from "../domain/types";
import { fmt1, FONT, stroke } from "./draw";
export function chartSegments(scene: ChartSceneV7): [Point | null, Point | null][] {
  const p = scene.points,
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
  const c = document.createElement("canvas");
  c.width = scene.imageSize.width;
  c.height = scene.imageSize.height;
  const ctx = c.getContext("2d"),
    p = scene.points,
    g = scene.geometry;
  if (!ctx) throw new Error("no 2d context");
  ctx.fillStyle = "#23262a";
  ctx.fillRect(0, 0, c.width, c.height);
  stroke(ctx, chartSegments(scene), { color: "#9aadb9", width: 4 });
  stroke(
    ctx,
    [
      [p.rear!, p.front!],
      [p.bb!, p.headtube!],
      [p.headtube!, { x: p.headtube!.x, y: p.bb!.y }],
    ],
    { color: "#536976", width: 1.5, dash: [8, 6] },
  );
  ctx.font = "16px " + FONT;
  ctx.fillStyle = "#dbe6ee";
  ctx.fillText("GEOMETRY CHART · mm · not a photo", 24, 30);
  ctx.fillText("Stack " + fmt1(g.stackMm!), p.headtube!.x + 14, (p.bb!.y + p.headtube!.y) / 2);
  ctx.fillText("Reach " + fmt1(scene.results.headtubeReachMm!), (p.bb!.x + p.headtube!.x) / 2 - 40, p.bb!.y + 28);
  ctx.fillText("Wheelbase " + fmt1(g.wheelbaseMm!), (p.rear!.x + p.front!.x) / 2 - 65, p.rear!.y + 40);
  return c;
}
