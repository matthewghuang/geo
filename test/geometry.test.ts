// Geometry numerical regression cases. Run: npm test.
import assert from 'node:assert';
import * as G from '../src/domain/geometry';
import * as M from '../src/domain/measurements';
import { cmpValues, compareModel } from '../src/domain/comparison';
import { buildScene, normalizePhotoScene } from '../src/domain/scenes';
import { buildRectifyTransform, homographyKey, rawToRectified, rectifiedToRaw, worldToRectified, warpRGBA } from '../src/domain/rectify';
import { readExifFocalLength35mm, focalLengthPxFrom35mm } from '../src/domain/exif';
import type { Point, Points, SceneCalibrationInput } from '../src/domain/types';

let passed = 0;
function ok(name: string, fn: () => void) { fn(); passed++; console.log('PASS ' + name); }
function approx(a: number, b: number, eps?: number) {
  eps = eps || 1e-9;
  assert.ok(Math.abs(a - b) < eps, a + ' !~= ' + b + ' (eps ' + eps + ')');
}
function rotate(p: Point, deg: number) {
  const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
}

const rear = { x: 100, y: 700 }, front = { x: 1100, y: 700 };
const bb = { x: 500, y: 700 }, saddle = { x: 360, y: 50 };
const cal = G.calibration(rear, front, 1000);
const E_STA = 77.84505830277777, DIAG = 664.9060083951716;
const photoPoints = (): Points => ({
  rear, front, bb, saddle, tip: null, headtube: { x: 800, y: 100 },
  bar: null, headbottom: { x: 850, y: 300 },
  seattop: { x: 350, y: 100 }, toprear: { x: 350, y: 100 },
  topfront: { x: 800, y: 100 },
  referenceStart: null, referenceEnd: null,
});
const photoScene = (points = photoPoints(), source: 'wheel' | 'diagonal' = 'wheel'): SceneCalibrationInput => ({
  points,
  calibration: source === 'diagonal'
    ? { source: 'diagonal', diagonalMm: 1000 }
    : { source: 'wheel', diagonalMm: null, wheelBsdMm: 622, wheelCircle: { center: points.rear ?? rear, radiusPx: 316.5 } },
});

ok('known-length reference sets the scale and corrects signed depth', () => {
  const start = { x: 20, y: 30 }, end = { x: 80, y: 110 };
  const scene = {
    points: { ...photoPoints(), referenceStart: start, referenceEnd: end },
    calibration: { source: 'reference' as const, diagonalMm: null, referenceLengthMm: 200, referenceOffsetMm: 0, referenceDistanceMm: null as number | null },
  };
  const scale = () => M.photoGeometryResults(scene).chainstayMm;
  approx(scale()!, 800);
  scene.calibration.referenceOffsetMm = 100;
  assert.equal(scale(), null);
  scene.calibration.referenceDistanceMm = 1000;
  approx(scale()!, 880);
  scene.calibration.referenceOffsetMm = -100;
  approx(scale()!, 720);

  const exported = buildScene({ ...scene, photoName: 'bike.jpg', rotationDeg: 0 });
  const imported = normalizePhotoScene(exported, { hasPhoto: false, allowNoPhoto: true, photoName: 'bike', rotationDeg: 0 });
  assert.ok(imported.ok);
  assert.deepEqual(imported.scene.points.referenceStart, start);
  assert.deepEqual(imported.scene.points.referenceEnd, end);
  approx(M.photoGeometryResults(imported.scene).chainstayMm!, 720);

  scene.calibration.referenceOffsetMm = -1000;
  assert.equal(scale(), null);
  scene.calibration.referenceOffsetMm = 0;
  scene.points.referenceEnd = start;
  assert.equal(scale(), null);
});

ok('derived photo dimensions use the axle datum and tube endpoints', () => {
  const points = photoPoints();
  points.bb = { x: 500, y: 770 };
  const expected = {
    chainstayMm: Math.hypot(400, 70),
    bbDropMm: 70,
    seatTubeLengthMm: Math.hypot(150, 670),
    headTubeAngleDeg: Math.atan2(200, 50) * 180 / Math.PI,
    forkRakeMm: (250 * 200 - 400 * 50) / Math.hypot(50, 200),
    forkLengthMm: Math.hypot(250, 400),
  };
  for (const facing of [1, -1]) {
    const transformed = Object.fromEntries(Object.entries(points).map(([key, p]) =>
      [key, p && rotate({ x: facing * p.x, y: p.y }, 7)])) as Points;
    for (const source of ['wheel', 'diagonal'] as const) {
      const scene = photoScene(transformed, source);
      const scale = source === 'diagonal'
        ? 1000 / Math.hypot(140, 720) : 1;
      const result = M.photoGeometryResults(scene);
      const exported = buildScene({ ...scene, photoName: 'bike.jpg', rotationDeg: 0 });
      assert.ok(exported.version === 6);
      for (const key of Object.keys(expected) as (keyof typeof expected)[]) {
        const value = expected[key] * (key === 'headTubeAngleDeg' ? 1 : scale);
        approx(result[key]!, value, 1e-8);
        assert.equal(exported.results[key], Math.round(value * 10) / 10);
      }
    }
  }
});
ok('BB rise and rearward fork rake remain signed', () => {
  const points = photoPoints();
  points.bb = { x: 500, y: 630 };
  points.headtube = { x: 950, y: 100 };
  points.headbottom = { x: 1000, y: 300 };
  const result = M.photoGeometryResults(photoScene(points));
  approx(result.bbDropMm!, -70);
  approx(result.forkRakeMm!, 0);
  points.headbottom.x = 1020;
  assert.ok(M.photoGeometryResults(photoScene(points)).forkRakeMm! < 0);
});
ok('fork and head measurements do not require BB or saddle markers', () => {
  const points = photoPoints();
  points.bb = points.saddle = null;
  const result = M.photoGeometryResults(photoScene(points));
  approx(result.forkLengthMm!, Math.hypot(250, 400));
  approx(result.forkRakeMm!, 30000 / Math.hypot(50, 200));
  approx(result.headTubeAngleDeg!, Math.atan2(200, 50) * 180 / Math.PI);
  assert.equal(result.chainstayMm, null);
  assert.equal(result.bbDropMm, null);
  assert.equal(result.seatTubeLengthMm, null);
});
ok('missing calibration and degenerate tube endpoints do not invent dimensions', () => {
  const points = photoPoints();
  points.seattop = points.bb;
  points.headtube = points.headbottom;
  const result = M.photoGeometryResults(photoScene(points));
  assert.equal(result.seatTubeLengthMm, null);
  assert.equal(result.headTubeAngleDeg, null);
  assert.equal(result.forkRakeMm, null);
  points.headbottom = points.front;
  assert.equal(M.photoGeometryResults(photoScene(points)).forkLengthMm, null);
  points.headbottom = null;
  const missing = M.photoGeometryResults(photoScene(points));
  assert.equal(missing.forkLengthMm, null);
  assert.equal(missing.forkRakeMm, null);
  points.front = null;
  assert.ok(Object.values(M.photoGeometryResults(photoScene(points))).every(v => v === null));
});

ok('photo geometry is invariant under rotated left-facing calibration', () => {
  const base = M.photoGeometryResults(photoScene());
  const transform = (p: Point | null): Point | null => p && rotate({ x: -p.x, y: p.y }, 3);
  const original = photoPoints();
  const transformed: Points = {
    rear: transform(original.rear), front: transform(original.front),
    bb: transform(original.bb), saddle: transform(original.saddle),
    tip: transform(original.tip), headtube: transform(original.headtube),
    bar: transform(original.bar), headbottom: transform(original.headbottom),
    seattop: transform(original.seattop), toprear: transform(original.toprear),
    topfront: transform(original.topfront),
    referenceStart: null, referenceEnd: null,
  };
  const rearLeft = transform(rear)!, frontLeft = transform(front)!;
  transformed.rear = rearLeft;
  transformed.front = frontLeft;
  const result = M.photoGeometryResults(photoScene(transformed));
  for (const key of Object.keys(base) as (keyof typeof base)[]) {
    if (base[key] != null) approx(result[key]!, base[key]! , 1e-6);
  }
});
ok('diagonal calibration scales front centre and tube lengths', () => {
  const result = M.photoGeometryResults(photoScene(photoPoints(), 'diagonal'));
  approx(result.frontCentreMm!, 600 * 1000 / DIAG, 1e-8);
  approx(result.headTubeLengthMm!, Math.hypot(50, 200) * 1000 / DIAG, 1e-8);
});
ok('effective seat angle uses seattop, not saddle', () => {
  const points = photoPoints();
  points.saddle = { x: 500, y: 100 };
  const result = M.photoGeometryResults(photoScene(points));
  approx(result.effectiveSeatTubeAngleDeg!, Math.atan2(600, 150) * 180 / Math.PI);
});
ok('optional geometry is null when markers are absent or degenerate', () => {
  const points = photoPoints();
  points.headtube = null;
  points.headbottom = null;
  points.seattop = bb;
  points.toprear = points.topfront = null;
  const result = M.photoGeometryResults(photoScene(points));
  assert.equal(result.headTubeLengthMm, null);
  assert.equal(result.headTubeAngleDeg, null);
  assert.equal(result.effectiveSeatTubeAngleDeg, null);
  assert.equal(result.effectiveTopTubeMm, null);
  assert.equal(result.topTubeAngleDeg, null);
  assert.ok(Object.values(result).every(v => v == null || Number.isFinite(v)));
});
ok('photo build/import persists new points and recomputes measurements', () => {
  const scene = photoScene();
  const built = buildScene({ ...scene, photoName: 'bike.jpg', rotationDeg: 0 });
  assert.deepEqual(built.points.seattop, scene.points.seattop);
  const imported = normalizePhotoScene(built, {
    hasPhoto: false, allowNoPhoto: true, photoName: 'bike',
    rotationDeg: 0,
  });
  assert.equal(imported.ok, true);
  if (imported.ok) {
    assert.deepEqual(imported.scene.points.topfront, scene.points.topfront);
    assert.equal(imported.scene.results.effectiveSeatTubeAngleDeg,
      Math.round(M.photoGeometryResults(scene).effectiveSeatTubeAngleDeg! * 10) / 10);
  }
});
ok('comparison derives frame geometry from photo markers, not saddle position', () => {
  const points = photoPoints();
  points.bb = { x: 500, y: 770 };
  points.saddle = { x: 500, y: 50 };
  const scene = buildScene({ ...photoScene(points), photoName: 'bike.jpg', rotationDeg: 0 });
  const values = cmpValues(scene, M.sceneCalibration(scene)!);
  approx(values.seatTubeAngleDeg!, Math.atan2(670, 150) * 180 / Math.PI);
  approx(values.eSTA!, 90);
  approx(values.seatTubeLengthMm!, Math.hypot(150, 670));
  approx(values.bbDropMm!, 70);
  approx(values.chainstayMm!, Math.hypot(400, 70));
  approx(values.headTubeAngleDeg!, Math.atan2(200, 50) * 180 / Math.PI);
  approx(values.headtubeReachMm!, 300);
  approx(values.headtubeStackMm!, 670);
  scene.points.seattop = scene.points.headbottom = null;
  const missing = cmpValues(scene, M.sceneCalibration(scene)!);
  assert.equal(missing.seatTubeAngleDeg, null);
  assert.equal(missing.seatTubeLengthMm, null);
  assert.equal(missing.headTubeAngleDeg, null);
  approx(missing.eSTA!, 90);
});
ok('old photo import fills new point markers with null', () => {
  const built = buildScene({ ...photoScene(), photoName: 'bike.jpg', rotationDeg: 0 });
  const old = {
    ...built,
    version: 5,
    points: {
      ...built.points,
      headbottom: undefined,
      seattop: undefined,
      toprear: undefined,
      topfront: undefined,
    },
  };
  const imported = normalizePhotoScene(old, {
    hasPhoto: false, allowNoPhoto: true, photoName: 'bike',
    rotationDeg: 0,
  });
  assert.equal(imported.ok, true);
  if (imported.ok) {
    assert.equal(imported.scene.points.headbottom, null);
    assert.equal(imported.scene.points.seattop, null);
    assert.equal(imported.scene.results.effectiveSeatTubeAngleDeg, null);
  }
});

ok('scale: 1000 px over 1000 mm', () => {
  approx(cal.mmPerPx, 1); approx(cal.pxPerMm, 1);
});
ok('project: setback 140 / height 650', () => {
  const q = G.project(saddle, bb, cal);
  approx(q.setback, 140); approx(q.height, 650);
});
ok('eSTA = atan2(650, 140)', () => {
  approx(G.eSTA(saddle, bb, cal), E_STA, 1e-9);
});
ok('diagonal distance', () => {
  approx(G.distanceMm(saddle, bb, cal), DIAG, 1e-9);
});
ok('roll invariance (rotate scene 3 deg)', () => {
  const r2 = G.calibration(rotate(rear, 3), rotate(front, 3), 1000);
  approx(G.eSTA(rotate(saddle, 3), rotate(bb, 3), r2), E_STA, 1e-6);
  approx(G.distanceMm(rotate(saddle, 3), rotate(bb, 3), r2), DIAG, 1e-6);
});
ok('theta=90 lands directly above BB', () => {
  const p = G.pointAtAngle(bb, cal, 90, 100);
  approx(p.x, 500, 1e-9); approx(p.y, 600, 1e-9);
});
ok('theta=0 lands directly rearward', () => {
  const p = G.pointAtAngle(bb, cal, 0, 100);
  approx(p.x, 400, 1e-9); approx(p.y, 700, 1e-9);
});
ok('arc components round-trip', () => {
  const c = G.arcComponents(DIAG, E_STA);
  approx(c.setback, 140, 1e-6); approx(c.height, 650, 1e-6);
});
ok('scale change: same angle, doubled distance', () => {
  const cal2 = G.calibration(rear, front, 2000);
  approx(G.eSTA(saddle, bb, cal2), E_STA, 1e-9);
  approx(G.distanceMm(saddle, bb, cal2), DIAG * 2, 1e-6);
});
ok('degenerate axle points throw', () => {
  assert.throws(() => G.calibration(rear, { x: 100.5, y: 700 }, 1000));
});
ok('wheel diameter calibration uses BSD + 11mm (5.5mm G height * 2)', () => {
  assert.equal(M.wheelOuterDiameterMm(622), 633);
  assert.equal(M.wheelOuterDiameterMm(584), 595);
  assert.equal(M.wheelOuterDiameterMm(559), 570);
  const scene: SceneCalibrationInput = {
    ...photoScene(),
    calibration: {
      source: 'wheel',
      diagonalMm: null,
      wheelBsdMm: 622,
      wheelCircle: { center: { x: 100, y: 700 }, radiusPx: 316.5 },
    },
  };
  const wheelCal = M.sceneCalibration(scene)!;
  approx(wheelCal.mmPerPx, 1, 1e-9);
  approx(wheelCal.pxPerMm, 1, 1e-9);
  const cc = M.crossCheckData(scene)!;
  assert.equal(cc.label, 'wheelbase');
  approx(cc.reads, 1000, 1e-6);

  // Missing circle or invalid BSD returns null
  assert.equal(M.sceneCalibration({ ...scene, calibration: { ...scene.calibration, wheelCircle: null } }), null);
  assert.equal(M.sceneCalibration({ ...scene, calibration: { ...scene.calibration, wheelBsdMm: 0 } }), null);
});
ok('wheel calibration round-trips through buildScene and normalizePhotoScene', () => {
  const scene: SceneCalibrationInput = {
    ...photoScene(),
    calibration: {
      source: 'wheel',
      diagonalMm: null,
      wheelBsdMm: 584,
      wheelGHeightMm: 7,
      wheelCircle: { center: { x: 1100, y: 700 }, radiusPx: 297.5 },
    },
  };
  const built = buildScene({ ...scene, photoName: 'bike.jpg', rotationDeg: 0 });
  assert.equal(built.calibration.source, 'wheel');
  assert.equal(built.calibration.wheelBsdMm, 584);
  assert.equal(built.calibration.wheelGHeightMm, 7);
  assert.deepEqual(built.calibration.wheelCircle, { center: { x: 1100, y: 700 }, radiusPx: 297.5 });
  const imported = normalizePhotoScene(built, {
    hasPhoto: false, allowNoPhoto: true, photoName: 'bike',
    rotationDeg: 0,
  });
  assert.equal(imported.ok, true);
  if (imported.ok) {
    assert.equal(imported.scene.calibration.source, 'wheel');
    assert.equal(imported.scene.calibration.wheelBsdMm, 584);
    assert.equal(imported.scene.calibration.wheelGHeightMm, 7);
    assert.deepEqual(imported.scene.calibration.wheelCircle, { center: { x: 1100, y: 700 }, radiusPx: 297.5 });
  }
});
ok('wheel diameter calibration supports custom and zero G height', () => {
  assert.equal(M.wheelOuterDiameterMm(622, 7.5), 637);
  assert.equal(M.wheelOuterDiameterMm(622, 0), 622);
  const scene: SceneCalibrationInput = {
    ...photoScene(),
    calibration: {
      source: 'wheel',
      diagonalMm: null,
      wheelBsdMm: 622,
      wheelGHeightMm: 7.5,
      wheelCircle: { center: { x: 100, y: 700 }, radiusPx: 318.5 },
    },
  };
  const wheelCal = M.sceneCalibration(scene)!;
  approx(wheelCal.mmPerPx, 1, 1e-9);
  const zeroCal = M.sceneCalibration({
    ...scene,
    calibration: { ...scene.calibration, wheelGHeightMm: 0, wheelCircle: { center: { x: 100, y: 700 }, radiusPx: 311 } },
  })!;
  approx(zeroCal.mmPerPx, 1, 1e-9);
  // Negative G height is invalid
  assert.equal(M.sceneCalibration({ ...scene, calibration: { ...scene.calibration, wheelGHeightMm: -1 } }), null);
});
ok('fitWheelCircle fits N circumference points and measures ovalization', () => {
  assert.equal(M.fitWheelCircle([]), null);
  assert.equal(M.fitWheelCircle([{ x: 0, y: 0 }, { x: 10, y: 0 }]), null);
  // Collinear points cannot define a circle
  assert.equal(M.fitWheelCircle([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }]), null);

  // 3 points on a circle of radius 200 centered at (500, 400)
  const three = [
    { x: 700, y: 400 },
    { x: 500, y: 200 },
    { x: 300, y: 400 },
  ];
  const fit3 = M.fitWheelCircle(three)!;
  approx(fit3.center.x, 500, 1e-6);
  approx(fit3.center.y, 400, 1e-6);
  approx(fit3.radiusPx, 200, 1e-6);
  assert.equal(fit3.ovalizationPct, null);

  // 6 points on a true circle -> ~0% ovalization
  const circle6 = [0, 60, 120, 180, 240, 300].map((deg) => ({
    x: 500 + 250 * Math.cos(deg * Math.PI / 180),
    y: 400 + 250 * Math.sin(deg * Math.PI / 180),
  }));
  const fit6 = M.fitWheelCircle(circle6)!;
  approx(fit6.center.x, 500, 1e-6);
  approx(fit6.center.y, 400, 1e-6);
  approx(fit6.radiusPx, 250, 1e-6);
  approx(fit6.ovalizationPct!, 0, 1e-6);

  // 8 points on an ovalized ellipse (a=200, b=190 -> ~5.1% ovalized)
  const ellipse8 = [0, 45, 90, 135, 180, 225, 270, 315].map((deg) => ({
    x: 500 + 200 * Math.cos(deg * Math.PI / 180),
    y: 400 + 190 * Math.sin(deg * Math.PI / 180),
  }));
  const fitEllipse = M.fitWheelCircle(ellipse8)!;
  approx(fitEllipse.center.x, 500, 1e-6);
  approx(fitEllipse.center.y, 400, 1e-6);
  assert.ok(fitEllipse.ovalizationPct! > 4.5 && fitEllipse.ovalizationPct! < 5.5);

  // Partial 180-deg top arc of a tilted-rim ellipse (rx=200, ry=170) recovers true center and major axis
  const topArc = [0, 36, 72, 108, 144, 180].map((deg) => ({
    x: 500 + 200 * Math.cos(deg * Math.PI / 180),
    y: 400 - 170 * Math.sin(deg * Math.PI / 180),
  }));
  const fitArc = M.fitWheelCircle(topArc)!;
  approx(fitArc.center.x, 500, 1e-4);
  approx(fitArc.center.y, 400, 1e-4);
  approx(fitArc.radiusPx, 200, 1e-4);
  assert.ok(fitArc.ellipse, 'expected fitted ellipse parameters');
  approx(fitArc.ellipse!.rx, 200, 1e-4);
  approx(fitArc.ellipse!.ry, 170, 1e-4);
});
ok('wheelOvalizationWarning flags moderate and strong fisheye distortion', () => {
  assert.equal(M.wheelOvalizationWarning(null), null);
  assert.equal(M.wheelOvalizationWarning(1.2), null);
  const mod = M.wheelOvalizationWarning(3.0)!;
  assert.equal(mod.level, 'moderate');
  assert.match(mod.message, /fisheye/i);
  const high = M.wheelOvalizationWarning(6.2)!;
  assert.equal(high.level, 'high');
  assert.match(high.message, /fisheye/i);
});
ok('wheelCalibrationWarning uses homography RMS instead of 2D ovalization when 2D homography is active', () => {
  const fakeCal = (rmsPx: number) => ({
    ...cal,
    homography: { invH: [1, 0, 0, 0, 1, 0, 0, 0, 1], h3: [0, 0, 0] as [number, number, number], W: 1000, cx: 0, cy: 0, forward: { x: 1, y: 0 }, up: { x: 0, y: -1 }, yawDeg: 18, pitchDeg: 0, rmsPx },
  });
  // High 2D ovalization (6.5%) from perspective should NOT warn when 2D homography fits cleanly
  assert.equal(M.wheelCalibrationWarning(fakeCal(0.4), 6.5), null);
  const modRms = M.wheelCalibrationWarning(fakeCal(3.5), 1.0)!;
  assert.equal(modRms.level, 'moderate');
  assert.match(modRms.message, /RMS/i);
  const highRms = M.wheelCalibrationWarning(fakeCal(6.5), 1.0)!;
  assert.equal(highRms.level, 'high');
  assert.match(highRms.message, /RMS/i);
  // Without homography, falls back to ovalization warning
  assert.equal(M.wheelCalibrationWarning(cal, 6.2)?.level, 'high');
});
ok('dual-wheel calibration corrects perspective parallax in measurements', () => {
  const f = 1000, z0 = 2000, sinPsi = 0.2, cosPsi = Math.sqrt(1 - sinPsi * sinPsi);
  const proj = (X: number, Y: number) => {
    const z = z0 - X * sinPsi;
    return { x: 200 + (f * X * cosPsi) / z, y: 700 - (f * Y) / z };
  };
  const diamMm = M.wheelOuterDiameterMm(622); // 633 mm
  const rRearPx = (diamMm / 2) * (f / z0);
  const rFrontPx = (diamMm / 2) * (f / (z0 - 1000 * sinPsi));
  const pts = photoPoints();
  pts.rear = proj(0, 0);
  pts.front = proj(1000, 0);
  pts.bb = proj(400, -70);
  pts.saddle = proj(260, 580); // 140 mm behind BB, 650 mm above BB
  const scene: SceneCalibrationInput = {
    points: pts,
    imageSize: { width: 400, height: 1400 },
    calibration: {
      source: 'wheel',
      diagonalMm: null,
      wheelBsdMm: 622,
      wheelCircle: { center: pts.rear, radiusPx: rRearPx },
      frontWheelCircle: { center: pts.front, radiusPx: rFrontPx },
    },
  };
  const calDual = M.sceneCalibration(scene)!;
  assert.ok(calDual.parallax, 'expected parallax calibration');
  assert.ok(calDual.parallax!.parallaxPct > 10 && calDual.parallax!.parallaxPct < 11);
  const q = G.project(pts.saddle, pts.bb, calDual);
  approx(q.height, 650, 0.1);
  approx(q.setback, 140 * cosPsi, 0.1);

  // Round-trip frontWheelCircle through buildScene / normalizePhotoScene
  const built = buildScene({ ...scene, photoName: 'bike.jpg', rotationDeg: 0 });
  assert.ok(built.calibration.frontWheelCircle);
  approx(built.calibration.frontWheelCircle!.radiusPx, rFrontPx, 1e-6);
  const imported = normalizePhotoScene(built, {
    hasPhoto: false, allowNoPhoto: true, photoName: 'bike',
    rotationDeg: 0,
  });
  assert.equal(imported.ok, true);
  if (imported.ok) {
    assert.ok(imported.scene.calibration.frontWheelCircle);
    approx(imported.scene.calibration.frontWheelCircle!.radiusPx, rFrontPx, 1e-6);
  }
});
ok('1D parallax anchors horizontal projection at image center to avoid first-order scale bias', () => {
  // Camera aimed at bike midpoint (X = 500, Y = 0) in a 1200x1000 image
  const f = 1000, z0 = 2000, sinPsi = 0.2, cosPsi = Math.sqrt(1 - sinPsi * sinPsi);
  const proj = (X: number, Y: number) => {
    const z = z0 - (X - 500) * sinPsi;
    return { x: 600 + (f * (X - 500) * cosPsi) / z, y: 500 - (f * Y) / z };
  };
  const diamMm = M.wheelOuterDiameterMm(622);
  const rRearPx = (diamMm / 2) * (f / (z0 + 500 * sinPsi));
  const rFrontPx = (diamMm / 2) * (f / (z0 - 500 * sinPsi));
  const pts = photoPoints();
  pts.rear = proj(0, 0);
  pts.front = proj(1000, 0);
  pts.bb = proj(400, -70);
  pts.saddle = proj(260, 580);
  const scene: SceneCalibrationInput = {
    points: pts,
    imageSize: { width: 1200, height: 1000 },
    calibration: {
      source: 'wheel',
      diagonalMm: null,
      wheelBsdMm: 622,
      wheelCircle: { center: pts.rear, radiusPx: rRearPx },
      frontWheelCircle: { center: pts.front, radiusPx: rFrontPx },
    },
  };
  const cal = M.sceneCalibration(scene)!;
  assert.ok(cal.parallax);
  const q = G.project(pts.saddle, pts.bb, cal);
  approx(q.height, 650, 0.1);
  // No first-order sRear/sPrincipal bias (only second-order cosPsi foreshortening remains in 1D)
  approx(q.setback, 140 * cosPsi, 0.1);
  // Without imageSize, midpoint fallback also avoids rear-axle first-order bias
  const calNoSize = M.sceneCalibration({ ...scene, imageSize: undefined })!;
  const qNoSize = G.project(pts.saddle, pts.bb, calNoSize);
  approx(qNoSize.setback, 140 * cosPsi, 1.0);
  // worldToImage still maps (0,0) to rear center and round-trips with project
  const origin1d = G.worldToImage(0, 0, cal)!;
  approx(origin1d.x, pts.rear.x, 1e-4);
  approx(origin1d.y, pts.rear.y, 1e-4);
  const p1d = G.worldToImage(350, 420, cal)!;
  const q1d = G.project(p1d, origin1d, cal);
  approx(q1d.h, 350, 1e-4);
  approx(q1d.height, 420, 1e-4);
});
ok('dual-wheel 5+ point calibration fits 2D homography correcting yaw and pitch', () => {
  const f = 1200, z0 = 2400;
  const yaw = 18 * Math.PI / 180, pitch = 12 * Math.PI / 180;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  // R = Rx(pitch) * Ry(yaw)
  const proj = (X: number, Y: number, Z = 0) => {
    const x1 = (X - 500) * cy - Z * sy;
    const y1 = Y;
    const z1 = -(X - 500) * sy - Z * cy;
    const x2 = x1;
    const y2 = y1 * cp - z1 * sp;
    const z2 = y1 * sp + z1 * cp + z0;
    return { x: 600 + (f * x2) / z2, y: 500 - (f * y2) / z2 };
  };
  const diamMm = M.wheelOuterDiameterMm(622); // 633 mm
  const R = diamMm / 2;
  const angles = [0, 45, 90, 135, 180, 225, 270, 315];
  const rearRim = angles.map((deg) => proj(R * Math.cos(deg * Math.PI / 180), R * Math.sin(deg * Math.PI / 180)));
  const frontRim = angles.map((deg) => proj(1000 + R * Math.cos(deg * Math.PI / 180), R * Math.sin(deg * Math.PI / 180)));
  const rearFit = M.fitWheelCircle(rearRim)!;
  const frontFit = M.fitWheelCircle(frontRim)!;
  const pts = photoPoints();
  pts.rear = proj(0, 0, 75);
  pts.front = proj(1000, 0, 55);
  pts.bb = proj(400, -70, 75);
  pts.saddle = proj(260, 580); // true setback = 140 mm, true height = 650 mm
  const scene: SceneCalibrationInput = {
    points: pts,
    calibration: {
      source: 'wheel',
      diagonalMm: null,
      wheelBsdMm: 622,
      wheelCircle: rearFit,
      frontWheelCircle: frontFit,
    },
  };
  const calH = M.sceneCalibration(scene)!;
  assert.ok(calH.homography, 'expected 2D homography calibration');
  assert.ok(calH.homography!.rmsPx < 0.2, `expected low RMS, got ${calH.homography!.rmsPx}`);
  const q = M.currentResults(scene, calH)!.q;
  approx(q.height, 650, 1.5);
  approx(q.setback, 140, 1.5);
});
ok('2D homography rejects narrow-arc rim clicks (< 150 deg spread) and falls back to 1D parallax', () => {
  const R = 316.5;
  // 5 points clustered within an 80-degree arc on the top of each wheel
  const narrow = [50, 70, 90, 110, 130];
  const rearFit = M.fitWheelCircle(narrow.map((d) => ({ x: 100 + R * Math.cos(d * Math.PI / 180), y: 700 - R * Math.sin(d * Math.PI / 180) })))!;
  const frontFit = M.fitWheelCircle(narrow.map((d) => ({ x: 1100 + R * 1.05 * Math.cos(d * Math.PI / 180), y: 700 - R * 1.05 * Math.sin(d * Math.PI / 180) })))!;
  const cal = M.sceneCalibration({
    points: photoPoints(),
    calibration: { source: 'wheel', diagonalMm: null, wheelBsdMm: 622, wheelCircle: rearFit, frontWheelCircle: frontFit },
  })!;
  assert.equal(cal.homography, undefined, 'narrow arc should not fit 2D homography');
  assert.ok(cal.parallax, 'should fall back to 1D parallax');
});
ok('readExifFocalLength35mm extracts 35mm focal length from JPEG EXIF (LE & BE)', () => {
  const buildJpegExif = (focal35: number, littleEndian: boolean) => {
    // SOI(2) + APP1(2) + len(2) + "Exif\0\0"(6) + TIFF(8 + IFD0(18) + ExifIFD(18) = 44)
    const buf = new ArrayBuffer(2 + 2 + 2 + 6 + 44);
    const v = new DataView(buf);
    v.setUint16(0, 0xffd8, false);
    v.setUint16(2, 0xffe1, false);
    v.setUint16(4, 2 + 6 + 44, false);
    v.setUint32(6, 0x45786966, false); // "Exif"
    v.setUint16(10, 0x0000, false);
    const t = 12;
    v.setUint16(t, littleEndian ? 0x4949 : 0x4d4d, false);
    v.setUint16(t + 2, 42, littleEndian);
    v.setUint32(t + 4, 8, littleEndian);
    // IFD0 at t + 8: 1 entry (ExifIFD pointer = 0x8769 -> offset 26)
    v.setUint16(t + 8, 1, littleEndian);
    v.setUint16(t + 10, 0x8769, littleEndian);
    v.setUint16(t + 12, 4, littleEndian);
    v.setUint32(t + 14, 1, littleEndian);
    v.setUint32(t + 18, 26, littleEndian);
    v.setUint32(t + 22, 0, littleEndian);
    // ExifIFD at t + 26: 1 entry (FocalLengthIn35mmFilm = 0xA405)
    v.setUint16(t + 26, 1, littleEndian);
    v.setUint16(t + 28, 0xa405, littleEndian);
    v.setUint16(t + 30, 3, littleEndian);
    v.setUint32(t + 32, 1, littleEndian);
    v.setUint16(t + 36, focal35, littleEndian);
    v.setUint32(t + 40, 0, littleEndian);
    return buf;
  };
  assert.equal(readExifFocalLength35mm(buildJpegExif(26, true)), 26);
  assert.equal(readExifFocalLength35mm(buildJpegExif(50, false)), 50);
  assert.equal(readExifFocalLength35mm(new ArrayBuffer(16)), null);
  approx(focalLengthPxFrom35mm(Math.hypot(36, 24), { width: 1200, height: 900 }), 1500, 1e-6);
});
ok('worldToImage round-trips with project for homography and 1D parallax', () => {
  // 1D parallax round-trip
  const pts = photoPoints();
  const scene1d: SceneCalibrationInput = {
    points: pts,
    calibration: {
      source: 'wheel',
      diagonalMm: null,
      wheelBsdMm: 622,
      wheelCircle: { center: pts.rear!, radiusPx: 300 },
      frontWheelCircle: { center: pts.front!, radiusPx: 330 },
    },
  };
  const cal1d = M.sceneCalibration(scene1d)!;
  const origin1d = G.worldToImage(0, 0, cal1d)!;
  const p1d = G.worldToImage(400, 500, cal1d)!;
  const q1d = G.project(p1d, origin1d, cal1d);
  approx(q1d.h, 400, 1e-4);
  approx(q1d.height, 500, 1e-4);

  // 2D homography round-trip
  const f = 1200, z0 = 2400, yaw = 15 * Math.PI / 180, pitch = 10 * Math.PI / 180;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const proj = (X: number, Y: number, Z = 0) => {
    const x1 = (X - 500) * cy - Z * sy, y1 = Y, z1 = -(X - 500) * sy - Z * cy;
    const y2 = y1 * cp - z1 * sp, z2 = y1 * sp + z1 * cp + z0;
    return { x: 600 + (f * x1) / z2, y: 500 - (f * y2) / z2 };
  };
  const R = M.wheelOuterDiameterMm(622) / 2;
  const angs = [0, 45, 90, 135, 180, 225, 270, 315];
  const rearFit = M.fitWheelCircle(angs.map((d) => proj(R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180))))!;
  const frontFit = M.fitWheelCircle(angs.map((d) => proj(1000 + R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180))))!;
  const cal2d = M.sceneCalibration({
    points: { ...pts, rear: proj(0, 0, 75), front: proj(1000, 0, 55) },
    calibration: { source: 'wheel', diagonalMm: null, wheelBsdMm: 622, wheelCircle: rearFit, frontWheelCircle: frontFit },
  })!;
  const origin2d = G.worldToImage(0, 0, cal2d)!;
  const p2d = G.worldToImage(350, 600, cal2d)!;
  const q2d = G.project(p2d, origin2d, cal2d);
  approx(q2d.h, 350, 1e-4);
  approx(q2d.height, 600, 1e-4);
});
ok('wheelAxleCheck reports offset between placed axle markers and rim centers', () => {
  const pts = photoPoints();
  // rear is at (100, 700), front is at (1100, 700), scale = 1 px/mm
  const scene: SceneCalibrationInput = {
    points: pts,
    calibration: {
      source: 'wheel',
      diagonalMm: null,
      wheelBsdMm: 622,
      wheelCircle: { center: { x: 102, y: 700 }, radiusPx: 316.5 },
      frontWheelCircle: { center: { x: 1100, y: 710 }, radiusPx: 316.5 },
    },
  };
  const calW = M.sceneCalibration(scene)!;
  const check = M.wheelAxleCheck(scene, calW)!;
  approx(check.rear!.px, 2, 1e-6);
  approx(check.rear!.mm!, 2, 1e-6);
  approx(check.front!.px, 10, 1e-6);
  approx(check.front!.mm!, 10, 1e-6);
  assert.equal(check.warn, true);

  // Small offsets (< 5 mm) do not warn
  const okCheck = M.wheelAxleCheck({
    ...scene,
    calibration: { ...scene.calibration, frontWheelCircle: { center: { x: 1101, y: 701 }, radiusPx: 316.5 } },
  }, calW)!;
  assert.equal(okCheck.warn, false);
});
ok('wheelAxleCheck accounts for out-of-plane rear (75mm) and front (55mm) hub offsets', () => {
  assert.equal(M.FRONT_AXLE_OFFSET_MM, 55);
  const f = 1200, z0 = 2400, yaw = 18 * Math.PI / 180, pitch = 12 * Math.PI / 180;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  // Project 3D bike point (X, Y, Z_toward_camera)
  const proj3d = (X: number, Y: number, Z = 0) => {
    const x1 = (X - 500) * cy - Z * sy;
    const y1 = Y;
    const z1 = -(X - 500) * sy - Z * cy;
    const y2 = y1 * cp - z1 * sp;
    const z2 = y1 * sp + z1 * cp + z0;
    return { x: 600 + (f * x1) / z2, y: 500 - (f * y2) / z2 };
  };
  const R = M.wheelOuterDiameterMm(622) / 2;
  const angs = [0, 45, 90, 135, 180, 225, 270, 315];
  const rearFit = M.fitWheelCircle(angs.map((d) => proj3d(R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180), 0)))!;
  const frontFit = M.fitWheelCircle(angs.map((d) => proj3d(1000 + R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180), 0)))!;
  const pts = photoPoints();
  pts.rear = proj3d(0, 0, M.REAR_AXLE_OFFSET_MM);
  pts.front = proj3d(1000, 0, M.FRONT_AXLE_OFFSET_MM);
  const scene: SceneCalibrationInput = {
    points: pts,
    calibration: { source: 'wheel', diagonalMm: null, wheelBsdMm: 622, wheelCircle: rearFit, frontWheelCircle: frontFit },
  };
  const calH = M.sceneCalibration(scene)!;
  const check = M.wheelAxleCheck(scene, calH)!;
  assert.ok(check.rear!.mm! < 3, `expected rear hub offset < 3 mm, got ${check.rear!.mm}`);
  assert.ok(check.front!.mm! < 3, `expected front hub offset < 3 mm, got ${check.front!.mm}`);
  assert.equal(check.warn, false);
});
ok('2D homography measures frame geometry from the centerline BB and reports both saddle heights', () => {
  const f = 1200, z0 = 2400, yaw = 18 * Math.PI / 180, pitch = 12 * Math.PI / 180;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const proj3d = (X: number, Y: number, Z = 0) => {
    const x1 = (X - 500) * cy - Z * sy;
    const y1 = Y;
    const z1 = -(X - 500) * sy - Z * cy;
    const y2 = y1 * cp - z1 * sp;
    const z2 = y1 * sp + z1 * cp + z0;
    return { x: 600 + (f * x1) / z2, y: 500 - (f * y2) / z2 };
  };
  const R = M.wheelOuterDiameterMm(622) / 2;
  const angs = [0, 45, 90, 135, 180, 225, 270, 315];
  const rearFit = M.fitWheelCircle(angs.map((d) => proj3d(R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180), 0)))!;
  const frontFit = M.fitWheelCircle(angs.map((d) => proj3d(1000 + R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180), 0)))!;
  const pts = photoPoints();
  pts.rear = proj3d(0, 0, M.REAR_AXLE_OFFSET_MM);
  pts.front = proj3d(1000, 0, M.FRONT_AXLE_OFFSET_MM);
  pts.bb = proj3d(400, -70, 75);
  pts.saddle = proj3d(260, 580, 0); // setback = 140, height = 650
  pts.headtube = proj3d(820, 530, 0); // reach = 420, stack = 600
  const scene: SceneCalibrationInput = {
    points: pts,
    imageSize: { width: 1200, height: 1000 },
    calibration: { source: 'wheel', diagonalMm: null, wheelBsdMm: 622, wheelCircle: rearFit, frontWheelCircle: frontFit },
  };
  const res = M.currentResults(scene)!;
  approx(res.q.setback, 140, 1.5);
  approx(res.q.height, 650, 1.5);
  approx(res.d, Math.hypot(140, 650), 1.5);
  approx(res.spindleDistanceMm!, Math.hypot(140, 650, 75), 1.5);
  approx(res.e, Math.atan2(650, 140) * 180 / Math.PI, 0.2);
  const ht = M.stackReachResults(scene, 'headtube')!;
  approx(ht.reach, 420, 1.5);
  approx(ht.stack, 600, 1.5);
  const geo = M.photoGeometryResults(scene);
  approx(geo.bbDropMm!, 70, 1.5);
  approx(geo.chainstayMm!, Math.hypot(400, 70), 1.5);
  approx(geo.frontCentreMm!, Math.hypot(600, 70), 1.5);
  const cc = M.crossCheckData(scene)!;
  approx(cc.reads, 1000, 1.5);
});
ok('pointAtAngle and ghostData align with saddle and tip under 2D homography and 1D parallax', () => {
  const f = 1200, z0 = 2400, yaw = 18 * Math.PI / 180, pitch = 12 * Math.PI / 180;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const proj3d = (X: number, Y: number, Z = 0) => {
    const x1 = (X - 500) * cy - Z * sy;
    const y1 = Y;
    const z1 = -(X - 500) * sy - Z * cy;
    const y2 = y1 * cp - z1 * sp;
    const z2 = y1 * sp + z1 * cp + z0;
    return { x: 600 + (f * x1) / z2, y: 500 - (f * y2) / z2 };
  };
  const R = M.wheelOuterDiameterMm(622) / 2;
  const angs = [0, 45, 90, 135, 180, 225, 270, 315];
  const rearFit = M.fitWheelCircle(angs.map((d) => proj3d(R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180), 0)))!;
  const frontFit = M.fitWheelCircle(angs.map((d) => proj3d(1000 + R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180), 0)))!;
  const pts = photoPoints();
  pts.rear = proj3d(0, 0, M.REAR_AXLE_OFFSET_MM);
  pts.front = proj3d(1000, 0, M.FRONT_AXLE_OFFSET_MM);
  pts.bb = proj3d(400, -70, 75);
  pts.saddle = proj3d(260, 580, 0);
  pts.tip = proj3d(380, 590, 0);
  const scene: SceneCalibrationInput = {
    points: pts,
    imageSize: { width: 1200, height: 1000 },
    calibration: { source: 'wheel', diagonalMm: null, wheelBsdMm: 622, wheelCircle: rearFit, frontWheelCircle: frontFit },
  };
  const res = M.currentResults(scene)!;
  const hit = G.pointAtAngle(M.centerlineBB(pts.bb, res.cal)!, res.cal, res.e, res.d);
  approx(hit.x, pts.saddle.x, 0.2);
  approx(hit.y, pts.saddle.y, 0.2);
  const ghost = M.ghostData(scene, res.e)!;
  approx(ghost.g80.x, pts.saddle.x, 0.2);
  approx(ghost.g80.y, pts.saddle.y, 0.2);
  approx(ghost.gtip.x, pts.tip.x, 0.2);
  approx(ghost.gtip.y, pts.tip.y, 0.2);
  approx(ghost.d80, 0, 0.2);
  approx(ghost.dTip, 0, 0.2);

  // 1D parallax check
  const scene1d: SceneCalibrationInput = {
    points: { ...photoPoints(), tip: { x: 480, y: 60 } },
    imageSize: { width: 1200, height: 1000 },
    calibration: {
      source: 'wheel', diagonalMm: null, wheelBsdMm: 622,
      wheelCircle: { center: photoPoints().rear!, radiusPx: 290 },
      frontWheelCircle: { center: photoPoints().front!, radiusPx: 340 },
    },
  };
  const res1d = M.currentResults(scene1d)!;
  const ghost1d = M.ghostData(scene1d, res1d.e)!;
  approx(ghost1d.g80.x, scene1d.points.saddle!.x, 0.2);
  approx(ghost1d.g80.y, scene1d.points.saddle!.y, 0.2);
  approx(ghost1d.d80, 0, 0.2);
  approx(ghost1d.dTip, 0, 0.2);
});
ok('visible axle clicks constrain the centerline fit despite rim click noise', () => {
  const imgW = 4000, imgH = 3000, f = (26 / Math.hypot(36, 24)) * Math.hypot(imgW, imgH), z0 = 2600;
  const proj3d = (X: number, Y: number, Z = 0) => {
    const z = z0 - Z;
    return { x: imgW / 2 + (f * (X - 500)) / z, y: imgH / 2 - (f * (Y - 250)) / z };
  };
  let seed = 12345;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed / 4294967296) * 2 - 1; };
  const R = M.wheelOuterDiameterMm(622) / 2;
  const angs = [-20, 35, 90, 145, 200];
  const rearRim = angs.map((d) => { const p = proj3d(R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180)); return { x: p.x + rand() * 3, y: p.y + rand() * 3 }; });
  const frontRim = angs.map((d) => { const p = proj3d(1000 + R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180)); return { x: p.x + rand() * 3, y: p.y + rand() * 3 }; });
  const rearWc = M.fitWheelCircle(rearRim)!;
  const frontWc = M.fitWheelCircle(frontRim)!;
  const trueR75 = proj3d(0, 0, M.REAR_AXLE_OFFSET_MM);
  const trueF52 = proj3d(1000, 0, M.FRONT_AXLE_OFFSET_MM);
  const basePts = { ...photoPoints(), rear: trueR75, front: trueF52 };
  const baseCal = M.sceneCalibration({
    points: basePts, imageSize: { width: imgW, height: imgH },
    calibration: { source: 'wheel', diagonalMm: null, wheelBsdMm: 622, wheelCircle: rearWc, frontWheelCircle: frontWc },
  })!;
  const baseEstR = M.estimatedAxlePoint('rear', rearWc, baseCal);
  const baseEstF = M.estimatedAxlePoint('front', frontWc, baseCal);
  // Stable under 3px rim click noise on a 4000x3000 straight-on photo (no 30px cu/cv drift)
  assert.ok(Math.hypot(baseEstR.x - trueR75.x, baseEstR.y - trueR75.y) < 10, `rear axle drift too large: ${Math.hypot(baseEstR.x - trueR75.x, baseEstR.y - trueR75.y)}`);
  assert.ok(Math.hypot(baseEstF.x - trueF52.x, baseEstF.y - trueF52.y) < 10, `front axle drift too large: ${Math.hypot(baseEstF.x - trueF52.x, baseEstF.y - trueF52.y)}`);

  // A small click adjustment must change the centerline solution, not just the visible marker.
  const movedCal = M.sceneCalibration({
    points: { ...basePts, rear: { x: trueR75.x + 4, y: trueR75.y + 3 } },
    imageSize: { width: imgW, height: imgH },
    calibration: { source: 'wheel', diagonalMm: null, wheelBsdMm: 622, wheelCircle: rearWc, frontWheelCircle: frontWc },
  })!;
  const baseCenter = G.worldToImage(0, 0, baseCal)!;
  const movedCenter = G.worldToImage(0, 0, movedCal)!;
  assert.ok(G.len(G.sub(baseCenter, movedCenter)) > 0.1, 'axle clicks did not affect the centerline fit');
  assert.ok(G.len(G.sub(movedCenter, proj3d(0, 0))) < 10, 'fit drifted from the rear wheel center');

  // 5-point noisy partial-arc circle fit must not jump via unconstrained 5-pt ellipse interpolation
  const arcAngles = [170, 135, 95, 50, 10];
  for (let trial = 0; trial < 20; trial++) {
    const p5 = arcAngles.map((d) => ({
      x: 500 + 300 * Math.cos(d * Math.PI / 180) + rand() * 3,
      y: 500 - 300 * Math.sin(d * Math.PI / 180) + rand() * 3,
    }));
    const fit5 = M.fitWheelCircle(p5)!;
    assert.ok(Math.hypot(fit5.center.x - 500, fit5.center.y - 500) < 12, `5-pt rim center jumped: ${Math.hypot(fit5.center.x - 500, fit5.center.y - 500)}`);
  }
});
ok('2D homography focal prior scales with image resolution to prevent axles dropping too low on high-res photos', () => {
  const imgW = 4000, imgH = 3000, f35 = 26;
  const f = (f35 / Math.hypot(36, 24)) * Math.hypot(imgW, imgH), z0 = 2500;
  const yaw = 3 * Math.PI / 180, pitch = -8 * Math.PI / 180;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const proj3d = (X: number, Y: number, Z = 0) => {
    const x1 = (X - 500) * cy - Z * sy, y1 = Y, z1 = -(X - 500) * sy - Z * cy;
    const y2 = y1 * cp - z1 * sp, z2 = y1 * sp + z1 * cp + z0;
    return { x: imgW / 2 + (f * x1) / z2, y: imgH / 2 - (f * y2) / z2 };
  };
  let seed = 77;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed / 4294967296) * 2 - 1; };
  const R = M.wheelOuterDiameterMm(622) / 2;
  const top6 = [-20, 25, 70, 115, 160, 200];
  const rearRim = top6.map((d) => { const p = proj3d(R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180), 0); return { x: p.x + rand() * 3, y: p.y + rand() * 3 }; });
  const frontRim = top6.map((d) => { const p = proj3d(1000 + R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180), 0); return { x: p.x + rand() * 3, y: p.y + rand() * 3 }; });
  const rearWc = M.fitWheelCircle(rearRim)!, frontWc = M.fitWheelCircle(frontRim)!;
  const trueR = proj3d(0, 0, M.REAR_AXLE_OFFSET_MM), trueF = proj3d(1000, 0, M.FRONT_AXLE_OFFSET_MM);
  for (const passExif of [false, true]) {
    const cal = M.sceneCalibration({
      points: { ...photoPoints(), rear: trueR, front: trueF },
      imageSize: { width: imgW, height: imgH },
      calibration: {
        source: 'wheel', diagonalMm: null, wheelBsdMm: 622,
        ...(passExif ? { focalLength35mm: f35 } : {}),
        wheelCircle: rearWc, frontWheelCircle: frontWc,
      },
    })!;
    const estR = M.estimatedAxlePoint('rear', rearWc, cal);
    const estF = M.estimatedAxlePoint('front', frontWc, cal);
    const errRyMm = Math.abs(estR.y - trueR.y) / cal.pxPerMm;
    const errFyMm = Math.abs(estF.y - trueF.y) / cal.pxPerMm;
    assert.ok(errRyMm < 5, `rear vertical error too large (exif=${passExif}): ${errRyMm.toFixed(1)} mm`);
    assert.ok(errFyMm < 5, `front vertical error too large (exif=${passExif}): ${errFyMm.toFixed(1)} mm`);
  }
});
ok('2D homography is crop-invariant and does not drop axles when bike is in lower third of photo', () => {
  // Camera aimed at bike from waist height (yaw=0.7°, pitch=-1.7°), cropped so bike sits in lower third (yAxle=85% H)
  const imgW = 3000, imgH = 4000, f35 = 24;
  const f = (f35 / Math.hypot(36, 24)) * Math.hypot(imgW, imgH), z0 = 2200;
  const yaw = 0.7 * Math.PI / 180, pitch = -1.7 * Math.PI / 180;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const proj3d = (X: number, Y: number, Z = 0, cropDy = 0) => {
    const x1 = (X - 500) * cy - Z * sy, y1 = Y, z1 = -(X - 500) * sy - Z * cy;
    const y2 = y1 * cp - z1 * sp, z2 = y1 * sp + z1 * cp + z0;
    return { x: imgW / 2 + (f * x1) / z2, y: imgH / 2 + cropDy - (f * y2) / z2 };
  };
  const R = M.wheelOuterDiameterMm(622) / 2;
  const angs = [0, 60, 120, 180, 240, 300];
  const makeScene = (cropDy: number): SceneCalibrationInput => {
    const rearFit = M.fitWheelCircle(angs.map((d) => proj3d(R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180), 0, cropDy)))!;
    const frontFit = M.fitWheelCircle(angs.map((d) => proj3d(1000 + R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180), 0, cropDy)))!;
    const pts = photoPoints();
    pts.rear = proj3d(0, 0, M.REAR_AXLE_OFFSET_MM, cropDy);
    pts.front = proj3d(1000, 0, M.FRONT_AXLE_OFFSET_MM, cropDy);
    pts.bb = proj3d(400, -70, 75, cropDy);
    pts.saddle = proj3d(260, 580, 0, cropDy);
    return {
      points: pts, imageSize: { width: imgW, height: imgH },
      calibration: { source: 'wheel', diagonalMm: null, wheelBsdMm: 622, focalLength35mm: f35, wheelCircle: rearFit, frontWheelCircle: frontFit },
    };
  };
  const centered = makeScene(0);
  const lowerThird = makeScene(1400); // shifts bike to y = 85% H
  const calC = M.sceneCalibration(centered)!;
  const calL = M.sceneCalibration(lowerThird)!;
  const estC = M.estimatedAxlePoint('rear', centered.calibration.wheelCircle!, calC);
  const estL = M.estimatedAxlePoint('rear', lowerThird.calibration.wheelCircle!, calL);
  // Shifting/cropping the frame vertically must leave axle drop and measurements invariant
  const dropC = (estC.y - centered.calibration.wheelCircle!.center.y) / calC.pxPerMm;
  const dropL = (estL.y - lowerThird.calibration.wheelCircle!.center.y) / calL.pxPerMm;
  approx(dropL, dropC, 0.5);
  assert.ok(Math.abs(dropL) < 5, `expected small drop at 1.7° pitch, got ${dropL.toFixed(1)} mm`);
  const resL = M.currentResults(lowerThird)!;
  approx(resL.q.height, 650, 1.5);
  approx(resL.q.setback, 140, 1.5);
});
ok('buildRectifyTransform returns null without 2D homography', () => {
  assert.strictEqual(buildRectifyTransform(cal, { width: 1600, height: 1000 }), null);
  assert.strictEqual(buildRectifyTransform(null, { width: 1600, height: 1000 }), null);
});

ok('2D rectification un-ovalizes both wheels, auto-levels axles, and round-trips coordinates', () => {
  const imgW = 1600, imgH = 1000, f = 1400, z0 = 2600;
  const yaw = 18 * Math.PI / 180, pitch = 12 * Math.PI / 180, roll = 7 * Math.PI / 180;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const proj = (X: number, Y: number, Z = 0): Point => {
    const x1 = (X - 500) * cy - Z * sy, y1 = Y, z1 = -(X - 500) * sy - Z * cy;
    const y2 = y1 * cp - z1 * sp, z2 = y1 * sp + z1 * cp + z0;
    const u = (f * x1) / z2, v = -(f * y2) / z2;
    return { x: imgW / 2 + u * cr - v * sr, y: imgH / 2 + u * sr + v * cr };
  };
  const diamMm = M.wheelOuterDiameterMm(622), R = diamMm / 2;
  const angs = [0, 60, 120, 180, 240, 300];
  const rearPts = angs.map((d) => proj(R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180)));
  const frontPts = angs.map((d) => proj(1000 + R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180)));
  const rearWc = M.fitWheelCircle(rearPts)!, frontWc = M.fitWheelCircle(frontPts)!;
  const pts = photoPoints();
  pts.rear = proj(0, 0, 75); pts.front = proj(1000, 0, 55); pts.bb = proj(400, -70, 75); pts.saddle = proj(260, 580);
  const cal2d = M.sceneCalibration({
    points: pts, imageSize: { width: imgW, height: imgH },
    calibration: { source: 'wheel', diagonalMm: null, wheelBsdMm: 622, wheelCircle: rearWc, frontWheelCircle: frontWc },
  })!;
  assert.ok(cal2d.homography, 'expected 2D homography');
  const rect = buildRectifyTransform(cal2d, { width: imgW, height: imgH })!;
  assert.ok(rect && rect.width > 100 && rect.height > 100);
  assert.strictEqual(rect.dir, 1);
  // Axles are auto-leveled horizontally
  const rRear = rawToRectified(proj(0, 0), rect)!;
  const rFront = rawToRectified(proj(1000, 0), rect)!;
  approx(rRear.y, rFront.y, 1.0);
  assert.ok(rFront.x > rRear.x, 'right-facing bike stays right-facing');
  // Both wheels become exact circles of identical radius R * rect.scale
  const expectedR = R * rect.scale;
  for (const pt of rearPts) {
    const rp = rawToRectified(pt, rect)!;
    approx(Math.hypot(rp.x - rRear.x, rp.y - rRear.y), expectedR, 1.5);
  }
  for (const pt of frontPts) {
    const rp = rawToRectified(pt, rect)!;
    approx(Math.hypot(rp.x - rFront.x, rp.y - rFront.y), expectedR, 1.5);
  }
  // Round-trip raw -> rect -> raw and consistency with worldToRectified
  for (const raw of [pts.rear, pts.front, pts.bb, pts.saddle]) {
    const rp = rawToRectified(raw, rect)!;
    const back = rectifiedToRaw(rp, rect)!;
    approx(back.x, raw.x, 1e-6);
    approx(back.y, raw.y, 1e-6);
    const w = G.unprojectPoint(raw, cal2d, 0)!;
    const fromW = worldToRectified(w.x, w.y, rect);
    approx(fromW.x, rp.x, 1e-6);
    approx(fromW.y, rp.y, 1e-6);
  }
});

ok('2D rectification preserves left-facing bike orientation without mirroring', () => {
  const imgW = 1600, imgH = 1000, f = 1400, z0 = 2600;
  const yaw = -15 * Math.PI / 180, pitch = 10 * Math.PI / 180;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const projLeft = (X: number, Y: number, Z = 0): Point => {
    const x1 = -(X - 500) * cy - Z * sy, y1 = Y, z1 = (X - 500) * sy - Z * cy;
    const y2 = y1 * cp - z1 * sp, z2 = y1 * sp + z1 * cp + z0;
    return { x: imgW / 2 + (f * x1) / z2, y: imgH / 2 - (f * y2) / z2 };
  };
  const R = M.wheelOuterDiameterMm(622) / 2;
  const angs = [0, 60, 120, 180, 240, 300];
  const rearWc = M.fitWheelCircle(angs.map((d) => projLeft(R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180))))!;
  const frontWc = M.fitWheelCircle(angs.map((d) => projLeft(1000 + R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180))))!;
  const pts = photoPoints();
  pts.rear = projLeft(0, 0, 75); pts.front = projLeft(1000, 0, 55);
  const cal2d = M.sceneCalibration({
    points: pts, imageSize: { width: imgW, height: imgH },
    calibration: { source: 'wheel', diagonalMm: null, wheelBsdMm: 622, wheelCircle: rearWc, frontWheelCircle: frontWc },
  })!;
  const rect = buildRectifyTransform(cal2d, { width: imgW, height: imgH })!;
  assert.strictEqual(rect.dir, -1);
  const rRear = rawToRectified(projLeft(0, 0), rect)!;
  const rFront = rawToRectified(projLeft(1000, 0), rect)!;
  assert.ok(rFront.x < rRear.x, 'left-facing bike stays left-facing');
  approx(rRear.y, rFront.y, 1.0);
});

ok('warpRGBA un-ovalizes painted perspective rim pixels into round equal-sized circles', () => {
  const sw = 400, sh = 260, f = 360, z0 = 2600;
  const yaw = 18 * Math.PI / 180, pitch = 14 * Math.PI / 180;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const proj = (X: number, Y: number, Z = 0): Point => {
    const x1 = (X - 500) * cy - Z * sy, y1 = Y, z1 = -(X - 500) * sy - Z * cy;
    const y2 = y1 * cp - z1 * sp, z2 = y1 * sp + z1 * cp + z0;
    return { x: sw / 2 + (f * x1) / z2, y: sh / 2 - (f * y2) / z2 };
  };
  const R = M.wheelOuterDiameterMm(622) / 2;
  const angs = [0, 60, 120, 180, 240, 300];
  const rearWc = M.fitWheelCircle(angs.map((d) => proj(R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180))))!;
  const frontWc = M.fitWheelCircle(angs.map((d) => proj(1000 + R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180))))!;
  const pts = photoPoints(); pts.rear = proj(0, 0, 75); pts.front = proj(1000, 0, 55);
  const cal2d = M.sceneCalibration({
    points: pts, imageSize: { width: sw, height: sh },
    calibration: { source: 'wheel', diagonalMm: null, wheelBsdMm: 622, wheelCircle: rearWc, frontWheelCircle: frontWc },
  })!;
  const rect = buildRectifyTransform(cal2d, { width: sw, height: sh })!;
  const src = new Uint8ClampedArray(sw * sh * 4);
  for (let i = 3; i < src.length; i += 4) src[i] = 255;
  for (let deg = 0; deg < 360; deg += 1) {
    const p = proj(R * Math.cos(deg * Math.PI / 180), R * Math.sin(deg * Math.PI / 180));
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const ix = Math.round(p.x) + dx, iy = Math.round(p.y) + dy;
        if (ix >= 0 && ix < sw && iy >= 0 && iy < sh) {
          src[(iy * sw + ix) * 4] = 255;
        }
      }
    }
  }
  const dst = new Uint8ClampedArray(rect.width * rect.height * 4);
  warpRGBA(src, sw, sh, dst, rect.width, rect.height, rect, { width: sw, height: sh });
  const expectedR = R * rect.scale;
  let count = 0, minR = Infinity, maxR = 0;
  for (let y = 0; y < rect.height; y++) {
    for (let x = 0; x < rect.width; x++) {
      const idx = (y * rect.width + x) * 4;
      if (dst[idx] > 180 && dst[idx + 3] > 200) {
        const r = Math.hypot(x - rect.ox, y - rect.oy);
        if (r < minR) minR = r;
        if (r > maxR) maxR = r;
        count++;
      }
    }
  }
  assert.ok(count > 100, `expected painted rim pixels in warped image, got ${count}`);
  approx((minR + maxR) / 2, expectedR, 2.0);
  assert.ok(maxR - minR < 6, `warped rim should be round and narrow, got radial spread ${(maxR - minR).toFixed(2)} px`);
});

ok('scene serialization preserves flattenImage flag', () => {
  const scene = buildScene({
    points: photoPoints(), imageSize: { width: 1600, height: 1000 },
    calibration: { source: 'wheel', diagonalMm: null, wheelBsdMm: 622, flattenImage: true },
    photoName: 'bike', rotationDeg: 0,
  });
  assert.strictEqual(scene.version, 6);
  assert.strictEqual(scene.calibration.flattenImage, true);
  const norm = normalizePhotoScene(scene, { hasPhoto: true, photoName: 'bike', rotationDeg: 0, width: 1600, height: 1000 });
  assert.strictEqual(norm.ok, true);
  if (norm.ok) assert.strictEqual(norm.scene.calibration.flattenImage, true);
});
ok('wheel calibration cross-checks saddle diagonal when provided and ignores legacy wheelbase source', () => {
  const scene: SceneCalibrationInput = {
    ...photoScene(),
    calibration: {
      source: 'wheel',
      diagonalMm: DIAG,
      wheelBsdMm: 622,
      wheelCircle: { center: rear, radiusPx: 316.5 },
    },
  };
  const cc = M.crossCheckData(scene)!;
  assert.equal(cc.label, 'diagonal');
  approx(cc.reads, DIAG, 1e-6);
  approx(cc.delta!, 0, 1e-6);
  // Legacy wheelbase source normalizes to wheel (or diagonal when diagonalMm is set)
  const legacyWheel = normalizePhotoScene(
    { version: 6, tool: 'esta-photo-tool', photoName: 'legacy', imageRotationDeg: 0, points: photoPoints(), calibration: { source: 'wheelbase', diagonalMm: null } },
    { hasPhoto: true, photoName: 'legacy', rotationDeg: 0 },
  );
  assert.equal(legacyWheel.ok, true);
  if (legacyWheel.ok) {
    assert.equal(legacyWheel.scene.calibration.source, 'wheel');
    assert.match(legacyWheel.notice, /Wheelbase calibration is no longer supported/);
  }
  const legacyDiag = normalizePhotoScene(
    { version: 6, tool: 'esta-photo-tool', photoName: 'legacy', imageRotationDeg: 0, points: photoPoints(), calibration: { source: 'wheelbase', diagonalMm: 650 } },
    { hasPhoto: true, photoName: 'legacy', rotationDeg: 0 },
  );
  assert.equal(legacyDiag.ok, true);
  if (legacyDiag.ok) assert.equal(legacyDiag.scene.calibration.source, 'diagonal');
});

ok('Compare eSTA and saddle setback use the centerline BB under 2D homography', () => {
  const f = 1200, z0 = 2400, yaw = 18 * Math.PI / 180, pitch = 12 * Math.PI / 180;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const proj3d = (X: number, Y: number, Z = 0) => {
    const x1 = (X - 500) * cy - Z * sy, y1 = Y, z1 = -(X - 500) * sy - Z * cy;
    const y2 = y1 * cp - z1 * sp, z2 = y1 * sp + z1 * cp + z0;
    return { x: 600 + (f * x1) / z2, y: 500 - (f * y2) / z2 };
  };
  const R = M.wheelOuterDiameterMm(622) / 2;
  const angs = [0, 45, 90, 135, 180, 225, 270, 315];
  const rearFit = M.fitWheelCircle(angs.map((d) => proj3d(R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180), 0)))!;
  const frontFit = M.fitWheelCircle(angs.map((d) => proj3d(1000 + R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180), 0)))!;
  const pts = photoPoints();
  pts.rear = proj3d(0, 0, M.REAR_AXLE_OFFSET_MM);
  pts.front = proj3d(1000, 0, M.FRONT_AXLE_OFFSET_MM);
  pts.bb = proj3d(400, -70, 75);
  pts.saddle = proj3d(260, 580, 0);
  const scene = buildScene({
    points: pts, imageSize: { width: 1200, height: 1000 },
    calibration: { source: 'wheel', diagonalMm: null, wheelBsdMm: 622, wheelCircle: rearFit, frontWheelCircle: frontFit },
    photoName: 'tilted', rotationDeg: 0,
  });
  const res = M.currentResults(scene)!;
  approx(scene.results.spindleHeightMm!, Math.hypot(140, 650, 75), 1.5);
  const model = compareModel(
    [{ id: 'b1', name: 'Tilted', createdAt: 0, updatedAt: 0, scene, photo: null }],
    { included: null, reference: null, overlay: false, opacity: 0.5, alignMode: 'axle' },
  );
  const bike = model.bikes[0];
  approx(bike.values!.setbackMm!, 140, 1.5);
  approx(bike.values!.eSTA!, res.e, 1e-9);
  approx(bike.eSTA!, bike.values!.eSTA!, 1e-9);
});

ok('unprojectPoint returns null past the homography vanishing line and project avoids sign-flipped finite results', () => {
  const f = 800, z0 = 2000, pitch = 25 * Math.PI / 180;
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const proj = (X: number, Y: number, Z = 0) => {
    const y2 = Y * cp + Z * sp, z2 = Y * sp - Z * cp + z0;
    return { x: 600 + (f * (X - 500)) / z2, y: 500 - (f * y2) / z2 };
  };
  const R = M.wheelOuterDiameterMm(622) / 2;
  const angs = [0, 60, 120, 180, 240, 300];
  const rearFit = M.fitWheelCircle(angs.map((d) => proj(R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180))))!;
  const frontFit = M.fitWheelCircle(angs.map((d) => proj(1000 + R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180))))!;
  const pts = photoPoints();
  pts.rear = proj(0, 0, 75); pts.front = proj(1000, 0, 55); pts.bb = proj(400, -70, 75);
  const input: SceneCalibrationInput = {
    points: pts, imageSize: { width: 1200, height: 1000 },
    calibration: { source: 'wheel', diagonalMm: null, wheelBsdMm: 622, wheelCircle: rearFit, frontWheelCircle: frontFit },
  };
  const calH = M.sceneCalibration(input)!;
  assert.ok(calH.homography);
  // Point far past the vanishing line (w < 0)
  const behind = { x: 600, y: -1e6 };
  assert.strictEqual(G.unprojectPoint(behind, calH, 0), null);
  const q = G.project(behind, pts.bb, calH);
  assert.ok(!Number.isFinite(q.height) && !Number.isFinite(q.setback));
  pts.saddle = behind;
  assert.equal(M.currentResults(input, calH), null);
  const scene = buildScene({ ...input, photoName: 'beyond-horizon', rotationDeg: 0 });
  const model = compareModel(
    [{ id: 'b1', name: 'Bike', createdAt: 0, updatedAt: 0, scene, photo: null }],
    { included: null, reference: null, overlay: false, opacity: 0.5, alignMode: 'axle' },
  );
  assert.equal(model.bikes[0].pts?.saddle, null);
  assert.ok(Number.isFinite(model.PX));
});

ok('normalizePhotoScene does not coerce null/empty ovalizationPct or empty wheelGHeightMm to 0 and bounds focalLength35mm', () => {
  const raw = {
    version: 6, tool: 'esta-photo-tool', photoName: 'null-fields', imageRotationDeg: 0,
    points: photoPoints(),
    calibration: {
      source: 'wheel', diagonalMm: null, wheelBsdMm: 622,
      wheelGHeightMm: '',
      focalLength35mm: 5000,
      wheelCircle: { center: { x: 100, y: 700 }, radiusPx: 316.5, ovalizationPct: null },
    },
  };
  const norm = normalizePhotoScene(raw, { hasPhoto: false, allowNoPhoto: true, photoName: 'null-fields', rotationDeg: 0 });
  assert.equal(norm.ok, true);
  if (norm.ok) {
    assert.strictEqual(norm.scene.calibration.wheelGHeightMm, undefined);
    assert.strictEqual(norm.scene.calibration.focalLength35mm, undefined);
    assert.strictEqual(norm.scene.calibration.wheelCircle?.ovalizationPct, undefined);
  }
  const built = buildScene({
    points: photoPoints(),
    calibration: { source: 'wheel', diagonalMm: null, wheelBsdMm: 622, focalLength35mm: 5000 },
    photoName: 'bad-f35', rotationDeg: 0,
  });
  assert.strictEqual(built.calibration.focalLength35mm, undefined);
});

ok('homographyKey includes pxPerMm', () => {
  const h = {
    invH: [1, 0, 0, 0, 1, 0, 0, 0, 1], h3: [0, 0, 0] as [number, number, number],
    W: 1000, cx: 500, cy: 400, forward: { x: 1, y: 0 }, up: { x: 0, y: -1 },
    yawDeg: 0, pitchDeg: 0, rmsPx: 0,
  };
  assert.notEqual(
    homographyKey(h, { width: 1000, height: 800 }, 1.0),
    homographyKey(h, { width: 1000, height: 800 }, 1.5),
  );
});

console.log('\n' + passed + ' tests passed');
