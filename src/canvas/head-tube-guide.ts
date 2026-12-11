import type { Calibration, Point } from "../domain/types";
import { calibration, len, project, sub } from "../domain/geometry";
import { rectifiedToRaw, type RectifyTransform } from "../domain/rectify";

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

export function guideAngleDeg(
  guide: HeadTubeGuide, cal: Calibration | null, rear: Point | null, front: Point | null, rect: RectifyTransform | null,
): number | null {
  // Angle needs the axle direction, but not a known scale.
  const datum = cal ?? (rear && front && len(sub(front, rear)) >= 1 ? calibration(rear, front, 1) : null);
  if (!datum) return null;
  const a = guidePoint(guide, -guide.half), b = guidePoint(guide, guide.half);
  const top = rect ? rectifiedToRaw(a, rect) : a;
  const bottom = rect ? rectifiedToRaw(b, rect) : b;
  if (!top || !bottom) return null;
  const axis = project(bottom, top, datum);
  // The unscaled axle datum points down for a left-facing photo.
  const up = !cal && datum.up.y > 0 ? -axis.height : axis.height;
  return Math.hypot(axis.h, up) > 0 ? Math.atan2(-up, axis.h) * 180 / Math.PI : null;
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
