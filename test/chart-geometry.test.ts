import assert from 'node:assert/strict';
import * as Chart from '../src/domain/chart-geometry';
import * as Geom from '../src/domain/geometry';
import { cmpValues, compareDeltas } from '../src/domain/comparison';
import type { ChartSceneV7, Point } from '../src/domain/types';
function required(p: Point | null): Point { assert.ok(p); return p; }
const base = { stackMm: 560, reachMm: 385, wheelbaseMm: 1000, chainstayMm: 410, bbDropMm: 70 };
function build(extra: Record<string, unknown> = {}) { return Chart.build(Object.assign({}, base, extra)); }
function near(a: number | null, b: number) { assert.ok(a !== null); assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`); }
function cal(s: ChartSceneV7) { return Geom.calibration(required(s.points.rear), required(s.points.front), s.wheelbaseMm); }
function project(s: ChartSceneV7, point: Point | null) { return Geom.project(required(point), required(s.points.bb), cal(s)); }
let tests = 0;
function test(name: string, run: () => void) { run(); tests++; console.log('PASS ' + name); }
test('Chart dimensions reconstruct exact BB-relative geometry', () => {
  const s = build(); const c = cal(s); const ht = project(s, s.points.headtube);
  near(c.mmPerPx, 1); near(c.rollDeg, 0);
  near(ht.h, 385); near(ht.v, 560);
  near(Geom.distanceMm(required(s.points.rear), required(s.points.bb), c), 410);
  near(project(s, s.points.rear).v, 70);
  assert.ok(project(s, s.points.rear).h < 0 && project(s, s.points.front).h > 0);
  assert.equal(s.points.saddle, null); assert.equal(s.results.eSTA, null);
});
test('Tube angles create correct endpoints but not saddle eSTA', () => {
  const s = build({seatTubeAngleDeg: 74, seatTubeLengthMm: 520, headTubeAngleDeg: 73, headTubeLengthMm: 150});
  const seat = project(s, s.frame.seatTop), lower = project(s, s.frame.headBottom);
  near(Math.atan2(seat.v, -seat.h) * 180 / Math.PI, 74);
  near(Math.hypot(seat.h, seat.v), 520);
  near(Math.hypot(lower.h - 385, lower.v - 560), 150);
  assert.ok(lower.h > 385 && lower.v < 560);
  assert.equal(s.results.eSTA, null); assert.equal(s.points.saddle, null);
});
test('Missing reach derives from horizontal top tube at head tube top', () => {
  const s = build({reachMm: null, effectiveTopTubeMm: 550, seatTubeAngleDeg: 74});
  near(project(s, s.points.headtube).h, 550 - 560 / Math.tan(74 * Math.PI / 180));
  near(build({effectiveTopTubeMm: 550, seatTubeAngleDeg: 74}).results.headtubeReachMm, 385);
  const editedInputs = JSON.parse(JSON.stringify(s)).geometry;
  editedInputs.effectiveTopTubeMm = 570;
  const edited = Chart.build(editedInputs);
  near(project(edited, edited.points.headtube).h, 570 - 560 / Math.tan(74 * Math.PI / 180));
  assert.equal(edited.geometry.reachMm, null, 'derived reach must stay derived after saving and editing');
});
test('Signed BB drop handles raised and level BB', () => {
  [-30, 0, 70].forEach(drop => {
    const s = build({bbDropMm: drop}); near(project(s, s.points.rear).v, drop);
    near(Geom.distanceMm(required(s.points.rear), required(s.points.bb), cal(s)), 410);
  });
});
test('Explicit fit points retain independent saddle and bar measurements', () => {
  const s = build({seatTubeAngleDeg: 73, saddleDiagonalMm: 700, saddleAngleDeg: 76, barStackMm: 620, barReachMm: 475});
  near(Geom.eSTA(required(s.points.saddle), required(s.points.bb), cal(s)), 76);
  near(Geom.distanceMm(required(s.points.saddle), required(s.points.bb), cal(s)), 700);
  near(project(s, s.points.bar).h, 475); near(project(s, s.points.bar).v, 620);
  near(s.results.heightMm, 700);
});
test('Comparison keeps canonical frame inputs separate from saddle fit', () => {
  const current = build({
    seatTubeAngleDeg: 74, seatTubeLengthMm: 520, headTubeAngleDeg: 73,
    saddleDiagonalMm: 700, saddleAngleDeg: 76,
  });
  const candidate = build({
    seatTubeAngleDeg: 73.5, seatTubeLengthMm: 510, headTubeAngleDeg: 72.5,
    bbDropMm: -20, chainstayMm: 415,
  });
  const values = cmpValues(candidate, cal(candidate));
  near(values.seatTubeAngleDeg, 73.5); near(values.seatTubeLengthMm, 510);
  near(values.headTubeAngleDeg, 72.5); near(values.bbDropMm, -20);
  near(values.chainstayMm, 415);
  assert.equal(values.eSTA, null);
  const reference = cmpValues(current, cal(current));
  near(reference.eSTA, 76); near(reference.seatTubeAngleDeg, 74);
  const deltas = compareDeltas(values, reference);
  near(deltas.seatTubeAngleDeg, -0.5); near(deltas.seatTubeLengthMm, -10);
  near(deltas.headTubeAngleDeg, -0.5); near(deltas.bbDropMm, -90);
  near(deltas.chainstayMm, 5); assert.equal(deltas.eSTA, null);
  const anglesOnly = build({ seatTubeAngleDeg: 74, headTubeAngleDeg: 73 });
  const angles = cmpValues(anglesOnly, cal(anglesOnly));
  near(angles.seatTubeAngleDeg, 74); near(angles.headTubeAngleDeg, 73);
  assert.equal(angles.seatTubeLengthMm, null);
  const empty = build();
  const missing = cmpValues(empty, cal(empty));
  assert.equal(missing.seatTubeAngleDeg, null);
  assert.equal(missing.headTubeAngleDeg, null);
});
test('Geometry JSON roundtrip does not drift or mutate input', () => {
  const input = Object.freeze({...base, saddleDiagonalMm: 700, saddleAngleDeg: 95});
  const s = Chart.build(input);
  assert.deepEqual(Chart.build(JSON.parse(JSON.stringify(s)).geometry), s);
  assert.ok(project(s, s.points.saddle).h > 0);
});
test('Missing, incomplete and impossible measurements fail before building', () => {
  [ {stackMm: null}, {reachMm: null}, {stackMm: NaN}, {reachMm: '385'},
    {stackMm: Infinity}, {wheelbaseMm: -1}, {chainstayMm: 0},
    {bbDropMm: 410}, {bbDropMm: -410}, {wheelbaseMm: 100},
    {seatTubeAngleDeg: 90}, {headTubeAngleDeg: 0}, {saddleAngleDeg: 180, saddleDiagonalMm: 700},
    {seatTubeLengthMm: 520}, {headTubeLengthMm: 150}, {saddleDiagonalMm: 700},
    {barStackMm: 620}, {barReachMm: 475}, {stackMm: 1e100},
    {reachMm: null, effectiveTopTubeMm: 10, seatTubeAngleDeg: 74}
  ].forEach(extra => assert.throws(() => build(extra), Error));
});
console.log(`${tests} chart geometry tests passed`);
