import type { Point } from "../domain/types";

export interface HeadTubeGuide {
  center: Point;
  angle: number;
  half: number;
  picking: boolean;
  top: Point | null;
}

export type GuideHit = "top" | "bottom" | "line" | null;

export function guidePoint(guide: HeadTubeGuide, offset: number): Point {
  return {
    x: guide.center.x + Math.cos(guide.angle) * offset,
    y: guide.center.y + Math.sin(guide.angle) * offset,
  };
}

export function projectOnGuide(guide: HeadTubeGuide, point: Point): Point {
  const offset = (point.x - guide.center.x) * Math.cos(guide.angle) + (point.y - guide.center.y) * Math.sin(guide.angle);
  return guidePoint(guide, offset);
}

export function hitGuide(guide: HeadTubeGuide, point: Point, tolerance: number): GuideHit {
  const near = (p: Point) => Math.hypot(point.x - p.x, point.y - p.y) <= tolerance;
  if (near(guidePoint(guide, -guide.half))) return "top";
  if (near(guidePoint(guide, guide.half))) return "bottom";
  const projected = projectOnGuide(guide, point);
  return near(projected) && Math.hypot(projected.x - guide.center.x, projected.y - guide.center.y) <= guide.half ? "line" : null;
}
