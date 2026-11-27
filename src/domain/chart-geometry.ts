import type {
  ChartSceneV7,
  GeometryField,
  GeometryInputs,
  Point,
} from "./types";
const RAD = Math.PI / 180;
const FIELDS: Record<GeometryField, string> = {
  stackMm: "Stack",
  reachMm: "Reach",
  wheelbaseMm: "Wheelbase",
  chainstayMm: "Chainstay length",
  bbDropMm: "BB drop",
  seatTubeAngleDeg: "Seat-tube angle",
  seatTubeLengthMm: "Seat-tube length",
  headTubeAngleDeg: "Head-tube angle",
  headTubeLengthMm: "Head-tube length",
  effectiveTopTubeMm: "Effective top tube",
  saddleDiagonalMm: "Saddle diagonal",
  saddleAngleDeg: "Saddle eSTA",
  barStackMm: "Handlebar stack",
  barReachMm: "Handlebar reach",
};

export const fields: readonly GeometryField[] = Object.keys(
  FIELDS,
) as GeometryField[];
export function build(input: unknown): ChartSceneV7 {
  if (!input || typeof input !== "object")
    throw new Error("Enter geometry measurements.");
  const source = input as Record<string, unknown>;
  const g = {} as GeometryInputs;
  for (const k of fields) {
    const v = source[k];
    if (v == null) {
      g[k] = null;
      continue;
    }
    if (typeof v !== "number" || !Number.isFinite(v))
      throw new Error(FIELDS[k] + " must be a finite number.");
    g[k] = v;
  }
  for (const k of [
    "stackMm",
    "wheelbaseMm",
    "chainstayMm",
    "bbDropMm",
  ] as const) {
    if (g[k] == null) throw new Error(FIELDS[k] + " is required.");
  }
  for (const k of fields) {
    const v = g[k];
    if (v == null || k === "bbDropMm" || k === "barReachMm") continue;
    const max =
      k === "saddleAngleDeg" ? 180 : /AngleDeg$/.test(k) ? 90 : Infinity;
    if (!(v > 0 && v < max))
      throw new Error(
        FIELDS[k] +
          " must be greater than 0" +
          (max < Infinity ? " and less than " + max + "°." : "."),
      );
  }
  let reach = g.reachMm;
  if (reach == null) {
    if (g.effectiveTopTubeMm == null || g.seatTubeAngleDeg == null)
      throw new Error(
        "Enter reach, or both effective top tube and seat-tube angle.",
      );
    reach =
      g.effectiveTopTubeMm - g.stackMm! / Math.tan(g.seatTubeAngleDeg * RAD);
    if (!(reach > 0))
      throw new Error(
        "Top tube, stack and seat-tube angle imply a non-positive reach.",
      );
  }
  for (const [length, angle] of [
    ["seatTubeLengthMm", "seatTubeAngleDeg"],
    ["headTubeLengthMm", "headTubeAngleDeg"],
  ] as const) {
    if (g[length] != null && g[angle] == null)
      throw new Error(FIELDS[angle] + " is required when entering its length.");
  }
  for (const [a, b] of [
    ["saddleDiagonalMm", "saddleAngleDeg"],
    ["barStackMm", "barReachMm"],
  ] as const) {
    if ((g[a] == null) !== (g[b] == null))
      throw new Error(
        "Enter both " +
          FIELDS[a].toLowerCase() +
          " and " +
          FIELDS[b].toLowerCase() +
          ", or leave both blank.",
      );
  }
  if (!(Math.abs(g.bbDropMm!) < g.chainstayMm!))
    throw new Error("Chainstay length must exceed the absolute BB drop.");
  var rearX = -Math.sqrt(
    (g.chainstayMm! - g.bbDropMm!) * (g.chainstayMm! + g.bbDropMm!),
  );
  if (!(g.wheelbaseMm! + rearX > 0))
    throw new Error("Wheelbase must put the front axle ahead of the BB.");
  const points: ChartSceneV7["points"] = {
    rear: { x: rearX, y: -g.bbDropMm! },
    front: { x: rearX + g.wheelbaseMm!, y: -g.bbDropMm! },
    bb: { x: 0, y: 0 },
    headtube: { x: reach, y: -g.stackMm! },
    saddle:
      g.saddleDiagonalMm! == null
        ? null
        : {
            x: -g.saddleDiagonalMm! * Math.cos(g.saddleAngleDeg! * RAD),
            y: -g.saddleDiagonalMm! * Math.sin(g.saddleAngleDeg! * RAD),
          },
    tip: null,
    bar: g.barStackMm! == null ? null : { x: g.barReachMm!, y: -g.barStackMm! },
    headbottom: null,
    seattop: null,
    toprear: null,
    topfront: null,
  };
  const frame: ChartSceneV7["frame"] = {
    seatTop:
      g.seatTubeLengthMm! == null
        ? null
        : {
            x: -g.seatTubeLengthMm! * Math.cos(g.seatTubeAngleDeg! * RAD),
            y: -g.seatTubeLengthMm! * Math.sin(g.seatTubeAngleDeg! * RAD),
          },
    headBottom:
      g.headTubeLengthMm! == null
        ? null
        : {
            x:
              reach + g.headTubeLengthMm! * Math.cos(g.headTubeAngleDeg! * RAD),
            y:
              -g.stackMm! +
              g.headTubeLengthMm! * Math.sin(g.headTubeAngleDeg! * RAD),
          },
  };
  const all = [
    ...Object.values(points),
    frame.seatTop,
    frame.headBottom,
  ].filter((p): p is Point => p !== null);
  var minX = 0,
    maxX = 0,
    minY = 0,
    maxY = 0;
  all.forEach(function (p) {
    if (!isFinite(p.x) || !isFinite(p.y))
      throw new Error("Measurements exceed the supported geometry range.");
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  });
  // Bound the transient schematic allocation; real bike charts are far below this.
  var width = Math.ceil(maxX - minX + 200),
    height = Math.ceil(maxY - minY + 200);
  if (width > 10000 || height > 10000 || width * height > 3e7)
    throw new Error(
      "Measurements are too large for a bike schematic; check mm units.",
    );
  all.forEach(function (p) {
    p.x += 100 - minX;
    p.y += 100 - minY;
  });
  return {
    version: 7,
    tool: "esta-photo-tool",
    source: "geometry-chart",
    geometry: g,
    photoName: "",
    imageRotationDeg: 0,
    wheelbaseMm: g.wheelbaseMm!,
    calibration: { source: "wheelbase", diagonalMm: null },
    points: points,
    frame: frame,
    imageSize: { width: width, height: height },
    results: {
      eSTA: g.saddleAngleDeg!,
      diagonalMm: g.saddleDiagonalMm!,
      setbackMm:
        g.saddleDiagonalMm! == null
          ? null
          : g.saddleDiagonalMm! * Math.cos(g.saddleAngleDeg! * RAD),
      heightMm: g.saddleDiagonalMm!,
      rollDeg: 0,
      tipSetbackMm: null,
      tipHeightMm: null,
      headtubeStackMm: g.stackMm!,
      headtubeReachMm: reach,
      barStackMm: g.barStackMm!,
      barReachMm: g.barReachMm!,
    },
  };
}
