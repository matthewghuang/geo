import { build } from "../domain/chart-geometry";
import type { ChartSceneV7, GeometryField, Point } from "../domain/types";
const RAD = Math.PI / 180;
const GUIDE = build({
  stackMm: 560, reachMm: 385, wheelbaseMm: 1000, chainstayMm: 410, bbDropMm: 70,
  seatTubeAngleDeg: 74, seatTubeLengthMm: 520, headTubeAngleDeg: 73, headTubeLengthMm: 150,
  headsetTopStackMm: 10, headsetSpacerStackMm: 20, stemStackMm: 40, stemAngleDeg: -6,
  stemLengthMm: 100, saddleDiagonalMm: 700, saddleAngleDeg: 76,
});
const LABELS: Record<GeometryField, string> = {
  stackMm: "Stack", reachMm: "Reach", wheelbaseMm: "Wheelbase", chainstayMm: "Chainstay",
  bbDropMm: "BB drop", seatTubeAngleDeg: "Seat-tube angle", seatTubeLengthMm: "Seat-tube length",
  headTubeAngleDeg: "Head-tube angle", headTubeLengthMm: "Head-tube length",
  effectiveTopTubeMm: "Effective top tube", headsetTopStackMm: "Headset top stack",
  headsetSpacerStackMm: "Headset spacers", stemStackMm: "Stem stack", stemAngleDeg: "Stem angle",
  stemLengthMm: "Stem length", saddleDiagonalMm: "Saddle diagonal", saddleAngleDeg: "Saddle eSTA",
  barStackMm: "Handlebar stack", barReachMm: "Handlebar reach",
};
type Props = {
  scene: ChartSceneV7 | null;
  values: Partial<Record<GeometryField, string>>;
  mode: "frame" | "fit";
  activeField: GeometryField | null;
  onSelect: (field: GeometryField) => void;
};
export function ChartDiagram({ scene, values, mode, activeField, onSelect }: Props) {
  const source = scene ?? GUIDE;
  // Fit the geometry, not the labels: controls stay legible at any bike size.
  const points = [
    ...Object.values(source.points), source.frame.seatTop, source.frame.headBottom,
    source.frame.steererTop ?? null, source.frame.stemEnd ?? null,
  ].filter((p): p is Point => p !== null);
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const scale = Math.min(540 / Math.max(1, maxX - minX), 320 / Math.max(1, maxY - minY));
  const project = (p: Point): Point => ({
    x: 480 + (p.x - (minX + maxX) / 2) * scale, y: 330 + (p.y - (minY + maxY) / 2) * scale,
  });
  const bb = project(source.points.bb!), rear = project(source.points.rear!);
  const front = project(source.points.front!), head = project(source.points.headtube!);
  const seat = source.frame.seatTop && project(source.frame.seatTop);
  const lower = source.frame.headBottom && project(source.frame.headBottom);
  const headsetTop = source.frame.headsetTop && project(source.frame.headsetTop);
  const spacerTop = source.frame.spacerTop && project(source.frame.spacerTop);
  const stemClamp = source.frame.stemClamp && project(source.frame.stemClamp);
  const steererTop = source.frame.steererTop && project(source.frame.steererTop);
  const stemEnd = source.frame.stemEnd && project(source.frame.stemEnd);
  const saddle = source.points.saddle && project(source.points.saddle);
  const bar = source.points.bar && project(source.points.bar);
  const line = (a: Point, b: Point, className?: string) => <line className={className} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
  function control(field: GeometryField, x: number, y: number) {
    const raw = values[field]?.trim();
    const derived = field === "reachMm" && !raw && scene ? scene.results.headtubeReachMm
      : field === "barStackMm" && !raw && scene ? scene.results.barStackMm
      : field === "barReachMm" && !raw && scene ? scene.results.barReachMm : undefined;
    const value = derived != null ? `${derived.toFixed(1)} mm · derived` : raw ? `${raw}${field.endsWith("Deg") ? "°" : " mm"}` : "—";
    const wide = value.includes("derived");
    return (
      <g className={`chart-dimension${activeField === field ? " is-active" : ""}`} role="button"
        tabIndex={0} aria-label={`Edit ${LABELS[field]}`} data-field={field} onClick={() => onSelect(field)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onSelect(field);
          }
        }}>
        <rect className="chart-hit" x={x - (wide ? 84 : 68)} y={y - 21} width={wide ? 168 : 136} height="42" rx="6" />
        <text className="chart-dimension-label" x={x} y={y - 6} textAnchor="middle">{LABELS[field]}</text>
        <text className="chart-dimension-value" x={x} y={y + 13} textAnchor="middle">{value}</text>
      </g>
    );
  }
  function dimension(a: Point, b: Point, from: Point, to: Point) {
    return (
      <g className="chart-dimension-line">
        {line(a, from)}{line(b, to)}
        <line className="chart-measure-line" x1={from.x} y1={from.y} x2={to.x} y2={to.y} />
        <circle cx={from.x} cy={from.y} r="2.5" /><circle cx={to.x} cy={to.y} r="2.5" />
      </g>
    );
  }
  function angle(
    field: GeometryField, vertex: Point, startDeg: number, sweepDeg: number,
    radius: number, label: Point, drawRay = false,
  ) {
    const polar = (deg: number, r: number): Point => ({
      x: vertex.x + r * Math.cos(deg * RAD),
      y: vertex.y - r * Math.sin(deg * RAD),
    });
    const endDeg = startDeg + sweepDeg;
    const p1 = polar(startDeg, radius), p2 = polar(endDeg, radius);
    const mid = polar(startDeg + sweepDeg / 2, radius);
    const large = Math.abs(sweepDeg) > 180 ? 1 : 0, sweep = sweepDeg < 0 ? 1 : 0;
    const hasArc = Math.abs(sweepDeg) > 0.1;
    const arc = `M ${p1.x} ${p1.y} A ${radius} ${radius} 0 ${large} ${sweep} ${p2.x} ${p2.y}`;
    const wedge = `M ${vertex.x} ${vertex.y} L ${p1.x} ${p1.y} A ${radius} ${radius} 0 ${large} ${sweep} ${p2.x} ${p2.y} Z`;
    return (
      <g className={`chart-dimension-line chart-angle${activeField === field ? " is-active" : ""}`} data-angle={field}>
        {hasArc && <path className="chart-angle-wedge" d={wedge} />}
        {line(vertex, polar(startDeg, radius + 20), "chart-angle-ref")}
        {drawRay && line(vertex, polar(endDeg, radius + 20), "chart-angle-ref")}
        {hasArc && <path className="chart-measure-line" d={arc} />}
        <circle cx={p1.x} cy={p1.y} r="2" />{hasArc && <circle cx={p2.x} cy={p2.y} r="2" />}
        {line(mid, label)}
      </g>
    );
  }
  const leader = (a: Point | null | undefined, b: Point) => a && <g className="chart-dimension-line">{line(a, b)}</g>;
  const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const axleIntersect = (p: Point, deg: number): Point => {
    const rad = deg * RAD;
    return { x: p.x - (p.y - axleY) * Math.cos(rad) / Math.sin(rad), y: axleY };
  };
  const axleY = rear.y, wheelY = Math.max(bb.y, axleY) + 95, reachY = head.y - 60, stackX = 910;
  const headLenY = Math.max(235, head.y + 38);
  const headAngV = source.geometry.headTubeAngleDeg != null ? axleIntersect(head, source.geometry.headTubeAngleDeg) : null;
  const headAngPt = headAngV ? { x: headAngV.x - 132, y: axleY - 28 } : { x: front.x - 132, y: axleY - 28 };
  const fit = mode === "fit";
  return (
    <div className="chart-diagram-wrap">
      <svg className="chart-diagram" viewBox="0 0 1000 700" role="group"
        aria-label={scene ? "Bicycle frame geometry diagram" : "Illustrative bicycle frame geometry guide"}>
        <g className="chart-datum">
          {line({ x: 160, y: axleY }, { x: 800, y: axleY })}{line({ x: bb.x, y: 160 }, { x: bb.x, y: 540 })}
        </g>
        <g className="chart-frame">
          {line(rear, bb)}{seat && line(bb, seat)}{seat && line(seat, head)}
          {lower && line(bb, lower)}{lower && line(head, lower)}
        </g>
        <g className="chart-cockpit">
          {headsetTop && line(head, headsetTop, "chart-cockpit-headset")}
          {headsetTop && spacerTop && line(headsetTop, spacerTop, "chart-cockpit-spacer")}
          {spacerTop && steererTop && line(spacerTop, steererTop, "chart-cockpit-stem")}
          {stemClamp && stemEnd && line(stemClamp, stemEnd, "chart-cockpit-stem")}
        </g>
        <g className="chart-point">
          {[bb, rear, front, head, seat, lower].map((p, i) => p && <circle key={i} cx={p.x} cy={p.y} r={i === 0 ? 7 : 4} />)}
        </g>
        <g className="chart-point-name">
          <text x={rear.x} y={rear.y - 16} textAnchor="middle">Rear axle</text>
          <text x={front.x} y={front.y - 16} textAnchor="middle">Front axle</text>
          <text x={bb.x + 12} y={bb.y + 18} textAnchor="start">BB</text>
        </g>
        {!fit && <>
          {dimension(bb, head, { x: bb.x, y: reachY }, { x: head.x, y: reachY })}
          {dimension(bb, head, { x: stackX, y: bb.y }, { x: stackX, y: head.y })}
          {dimension(rear, front, { x: rear.x, y: wheelY }, { x: front.x, y: wheelY })}
          {dimension(rear, bb, { x: rear.x, y: rear.y + 44 }, { x: bb.x, y: bb.y + 44 })}
          <g className="chart-dimension-line">
            <line className="chart-measure-line" x1={bb.x + 64} y1={bb.y} x2={bb.x + 64} y2={axleY} />
            <circle cx={bb.x + 64} cy={bb.y} r="2.5" /><circle cx={bb.x + 64} cy={axleY} r="2.5" />
          </g>
          {leader({ x: bb.x + 64, y: (bb.y + axleY) / 2 }, { x: bb.x + 145, y: bb.y + 22 })}
          {leader(seat && midpoint(bb, seat), { x: 198, y: 265 })}
          {leader(lower && midpoint(head, lower), { x: 697, y: headLenY })}
          {source.geometry.seatTubeAngleDeg != null && (() => {
            const v = axleIntersect(bb, source.geometry.seatTubeAngleDeg);
            return <>
              {(!seat || bb.y < axleY) && <g className="chart-dimension-line">{line(bb, v, "chart-angle-ref")}</g>}
              {angle("seatTubeAngleDeg", v, 180, -source.geometry.seatTubeAngleDeg, 56, { x: 198, y: 365 }, !seat)}
            </>;
          })()}
          {headAngV && source.geometry.headTubeAngleDeg != null && <>
            <g className="chart-dimension-line">{line(lower ?? head, headAngV, "chart-angle-ref")}</g>
            {angle("headTubeAngleDeg", headAngV, 180, -source.geometry.headTubeAngleDeg, 56, { x: headAngPt.x + 68, y: headAngPt.y })}
          </>}
          {control("effectiveTopTubeMm", 420, 55)}{control("reachMm", (bb.x + head.x) / 2, reachY)}
          {control("stackMm", stackX, Math.min(bb.y - 35, Math.max((head.y + bb.y) / 2, 410)))}{control("wheelbaseMm", (rear.x + front.x) / 2, wheelY + 28)}
          {control("chainstayMm", (rear.x + bb.x) / 2, (rear.y + bb.y) / 2 + 44)}
          {control("bbDropMm", bb.x + 145, bb.y + 42)}
          {control("seatTubeLengthMm", 130, 265)}{control("seatTubeAngleDeg", 130, 365)}
          {control("headTubeLengthMm", 765, headLenY)}{control("headTubeAngleDeg", headAngPt.x, headAngPt.y)}
        </>}
        {fit && <>
          <g className="chart-fit">
            {saddle && line(bb, saddle)}
            {saddle && line({ x: saddle.x - 36, y: saddle.y }, { x: saddle.x + 36, y: saddle.y })}
            {bar && <circle cx={bar.x} cy={bar.y} r="7" />}
          </g>
          {saddle && dimension(bb, saddle, { x: bb.x - 65, y: bb.y }, { x: saddle.x - 65, y: saddle.y })}
          {leader(saddle && { x: (bb.x + saddle.x) / 2 - 65, y: (bb.y + saddle.y) / 2 }, { x: 203, y: 245 })}
          {bar && dimension(bb, bar, { x: bb.x, y: 100 }, { x: bar.x, y: 100 })}
          {bar && dimension(bb, bar, { x: 905, y: bb.y }, { x: 905, y: bar.y })}
          {saddle && source.geometry.saddleAngleDeg != null && (() => {
            const v = axleIntersect(bb, source.geometry.saddleAngleDeg);
            return <>
              {bb.y < axleY && <g className="chart-dimension-line">{line(bb, v, "chart-angle-ref")}</g>}
              {angle("saddleAngleDeg", v, 180, -source.geometry.saddleAngleDeg, 56, { x: 203, y: 365 })}
            </>;
          })()}
          {leader(stemClamp && stemEnd ? midpoint(stemClamp, stemEnd) : null, { x: 692, y: 70 })}
          {stemClamp && source.geometry.stemAngleDeg != null && source.geometry.headTubeAngleDeg != null &&
            angle("stemAngleDeg", stemClamp, 90 - source.geometry.headTubeAngleDeg, source.geometry.stemAngleDeg, 32, { x: 692, y: 145 })}
          {leader(spacerTop && steererTop ? midpoint(spacerTop, steererTop) : null, { x: 692, y: 255 })}
          {leader(headsetTop && spacerTop ? midpoint(headsetTop, spacerTop) : null, { x: 692, y: 315 })}
          {leader(headsetTop ? midpoint(head, headsetTop) : null, { x: 692, y: 375 })}
          {control("saddleDiagonalMm", 135, 245)}{control("saddleAngleDeg", 135, 365)}
          {control("barReachMm", bar ? (bb.x + bar.x) / 2 : 545, 100)}{control("stemLengthMm", 760, 70)}
          {control("stemAngleDeg", 760, 145)}{control("stemStackMm", 760, 255)}
          {control("headsetSpacerStackMm", 760, 315)}{control("headsetTopStackMm", 760, 375)}
          {control("barStackMm", 905, 455)}
        </>}
        <text className="chart-diagram-caption" x="500" y="675" textAnchor="middle">
          {fit ? "Headset and stem derive handlebar clamp position unless bar stack/reach are entered explicitly." : "Frame dimensions only · wheel, fork and component sizes are not inferred."}
        </text>
      </svg>
    </div>
  );
}
