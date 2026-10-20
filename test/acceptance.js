// test/acceptance.js — Task 12 browser acceptance harness (node + playwright).
// Loads the real app from file:// (classic scripts — file:// correctness is part of the test).
// Run: node test/acceptance.js   (exit 0 = all pass, nonzero = any fail)
'use strict';
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const G = require('../geometry.js');

const ROOT = path.resolve(__dirname, '..');
const PAGE_URL = 'file://' + path.join(ROOT, 'index.html');
const PHOTO = path.join(ROOT, 'testdata', 'bike.jpg');
const SHOT = '/tmp/esta-acceptance.png';
const DEMO_PNG = '/tmp/esta-demo-export.png';
const DEMO_JSON = '/tmp/esta-demo-export.json';
const PROBE_JSON = '/tmp/esta-probe.json';

// photo geometry (ffprobe-verified) and vision-derived landmarks (testdata/ATTRIBUTION.md)
const IMG_W = 2816, IMG_H = 1880;
const LM = {
  rear:   { x: 0.215 * IMG_W, y: 0.615 * IMG_H },
  front:  { x: 0.757 * IMG_W, y: 0.622 * IMG_H },
  bb:     { x: 0.437 * IMG_W, y: 0.683 * IMG_H },
  saddle: { x: 0.295 * IMG_W, y: 0.068 * IMG_H }
};

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('PASS ' + name); }
  else { failed++; console.log('FAIL ' + name + (detail !== undefined ? ' -- ' + detail : '')); }
}
const consoleErrors = [], pageErrors = [], benign = [];
const BAD_WARN = /check points|saddle forward of BB\?|failed|missing|invalid|not a number/i;

function num(txt) {
  const m = String(txt).replace(/\u2212/g, '-').match(/-?\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : NaN;
}
async function clickXY(page, x, y) {           // place a marker; no move between down/up
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.up();
}
async function exportJSONTo(page, dest) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnJson')]);
  await dl.saveAs(dest);
  return JSON.parse(fs.readFileSync(dest, 'utf8'));
}
async function setSlider(page, v) {            // programmatic set + input event (app listens on host)
  await page.evaluate((val) => {
    const s = document.getElementById('thetaSlider');
    s.value = String(val);
    s.dispatchEvent(new Event('input', { bubbles: true }));
  }, v);
}
async function canvasHash(page) {              // sampled djb2 of live canvas pixels
  return page.evaluate(() => {
    const c = document.getElementById('canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let h = 5381;
    for (let i = 0; i < d.length; i += 997) h = ((h * 33) + d[i]) >>> 0;
    return h;
  });
}
async function loadPhoto(page, file) {
  await page.setInputFiles('#fileInput', file || PHOTO);
  await page.waitForFunction(() => {
    const d = document.getElementById('drop');
    return !d || d.style.display === 'none';
  }, { timeout: 20000 });
  await page.waitForTimeout(300);
}
// Least-squares solve of image=(screen-t)/z  <=>  screen = z*image + t, from probe clicks.
function solveTransform(samples) {
  // unknowns u=[z,tx,ty]; normal equations 3x3 (A^T A) u = A^T b
  const A = [[0,0,0],[0,0,0],[0,0,0]], b = [0,0,0];
  for (const s of samples) {
    const rows = [[s.imgx, 1, 0], [s.imgy, 0, 1]], rhs = [s.sx, s.sy];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) A[i][j] += rows[0][i]*rows[0][j] + rows[1][i]*rows[1][j];
      b[i] += rows[0][i]*rhs[0] + rows[1][i]*rhs[1];
    }
  }
  // gaussian elimination w/ partial pivoting
  const M = A.map((r, i) => r.concat([b[i]]));
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < 3; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k < 4; k++) M[r][k] -= f * M[c][k];
    }
  }
  const [z, tx, ty] = [M[0][3]/M[0][0], M[1][3]/M[1][1], M[2][3]/M[2][2]];
  let maxResidImgPx = 0;
  for (const s of samples) {
    maxResidImgPx = Math.max(maxResidImgPx,
      Math.abs((s.sx - tx) / z - s.imgx), Math.abs((s.sy - ty) / z - s.imgy));
  }
  return { z, tx, ty, maxResidImgPx };
}

(async () => {
  let browser;
  try { browser = await chromium.launch({ headless: true }); }
  catch (err) {
    // cached-browser revision mismatch fallback: use any cached chromium binary directly
    const base = path.join(process.env.HOME || '/root', '.cache/ms-playwright');
    const cands = [];
    for (const d of (fs.existsSync(base) ? fs.readdirSync(base) : [])) {
      for (const rel of ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux64/chrome']) {
        const p = path.join(base, d, rel);
        if (fs.existsSync(p)) cands.push(p);
      }
    }
    if (!cands.length) throw err;
    console.log('NOTE playwright bundled launch failed (' + err.message.split('\n')[0] +
      '); using cached binary ' + cands[0]);
    browser = await chromium.launch({ headless: true, executablePath: cands[0] });
  }
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/favicon/i.test(t)) benign.push(t); else consoleErrors.push(t);
  });
  page.on('pageerror', e => pageErrors.push(String((e && e.stack) || e)));

  await page.goto(PAGE_URL, { waitUntil: 'load' });
  await page.waitForTimeout(500);   // let md-* components upgrade

  // ---- (b) Material components upgraded + shadowRoots
  const comps = await page.evaluate(() =>
    ['md-filled-button','md-outlined-button','md-text-button','md-filter-chip','md-slider','md-switch','md-outlined-text-field']
      .map(n => ({ n, defined: !!customElements.get(n),
                   shadow: !!(document.querySelector(n) && document.querySelector(n).shadowRoot) })));
  for (const c of comps) check('b. ' + c.n + ' defined + shadowRoot', c.defined && c.shadow, JSON.stringify(c));

  // ---- (c) DEMO
  await page.click('#btnDemo');
  await page.waitForTimeout(200);
  const checkOut = await page.textContent('#checkOut');
  check('c. demo checkOut has two PASS, no FAIL',
    (checkOut.match(/PASS/g) || []).length >= 2 && !/FAIL/.test(checkOut), checkOut);
  const e0 = num(await page.textContent('#outE'));
  const d0 = num(await page.textContent('#outD'));
  const s0 = num(await page.textContent('#outS'));
  const h0 = num(await page.textContent('#outH'));
  check('c. #outE ~ 77.85 (tol .1)', Math.abs(e0 - 77.845) < 0.1, 'got ' + e0);
  check('c. #outD ~ 664.9 (tol .1)', Math.abs(d0 - 664.9) < 0.1, 'got ' + d0);
  check('c. #outS ~ 140.0 (tol .1)', Math.abs(s0 - 140.0) < 0.1, 'got ' + s0);
  check('c. #outH ~ 650.0 (tol .1)', Math.abs(h0 - 650.0) < 0.1, 'got ' + h0);

  // ---- (d) PROTRACTOR
  const arcBefore = await page.textContent('#arcOut');
  await setSlider(page, 70);
  await page.waitForTimeout(120);
  let arcAfter = await page.textContent('#arcOut');
  let sliderOk = arcAfter !== arcBefore && /70/.test(arcAfter);
  if (!sliderOk) {   // fallback: focus + arrow key (real input path)
    try {
      await page.focus('#thetaSlider');
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(120);
      arcAfter = await page.textContent('#arcOut');
      sliderOk = arcAfter !== arcBefore;
      console.log('NOTE programmatic slider set did not take; used focus+Arrow fallback. arcOut=' + arcAfter);
    } catch (e2) { console.log('NOTE slider fallback failed: ' + e2.message); }
  }
  check('d. slider 70 changes #arcOut', arcAfter !== arcBefore, 'before="' + arcBefore + '" after="' + arcAfter + '"');
  check('d. #arcOut contains 70', /70/.test(arcAfter), arcAfter);
  await page.click('#presets md-filter-chip[data-theta="80"]');
  await page.waitForTimeout(120);
  const pre = await page.evaluate(() => ({
    slider: String(document.getElementById('thetaSlider').value),
    sel: document.querySelector('#presets md-filter-chip[data-theta="80"]').selected }));
  check('d. preset 80 -> slider 80 + chip selected',
    parseFloat(pre.slider) === 80 && pre.sel === true, JSON.stringify(pre));
  const h1 = await canvasHash(page);
  await page.click('#btnProtractor');          // demo left it ON -> click turns OFF
  await page.waitForTimeout(150);
  const h2 = await canvasHash(page);
  const swOff = await page.evaluate(() => document.getElementById('btnProtractor').selected);
  check('d. switch click toggles overlay (canvas pixels change)', h1 !== h2, h1 + ' vs ' + h2);
  check('d. switch.selected now false', swOff === false, 'selected=' + swOff);
  await page.click('#btnProtractor');          // back ON
  await page.waitForTimeout(150);

  // ---- (e) WHEELBASE scaling
  await page.evaluate(() => {
    const f = document.getElementById('wheelbaseInput');
    f.value = '950';
    f.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForTimeout(120);
  const d9 = num(await page.textContent('#outD')), s9 = num(await page.textContent('#outS')), h9 = num(await page.textContent('#outH'));
  check('e. diagonal scales x0.95 (tol .2mm)', Math.abs(d9 - 664.9060083951716 * 0.95) < 0.2, 'got ' + d9 + ' want ~631.66');
  check('e. setback scales x0.95 (tol .2mm)', Math.abs(s9 - 140 * 0.95) < 0.2, 'got ' + s9 + ' want ~133.0');
  check('e. height scales x0.95 (tol .2mm)', Math.abs(h9 - 650 * 0.95) < 0.2, 'got ' + h9 + ' want ~617.5');
  check('e. #calOut contains 950', /950/.test(await page.textContent('#calOut')), await page.textContent('#calOut'));
  await page.evaluate(() => {
    const f = document.getElementById('wheelbaseInput');
    f.value = '1000';
    f.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForTimeout(120);
  const dBack = num(await page.textContent('#outD'));
  check('e. wheelbase restored to 1000 (#outD ~664.9)', Math.abs(dBack - 664.9) < 0.1, 'got ' + dBack);

  // ---- (f) EXPORT JSON (demo scene, wheelbase 1000)
  const js = await exportJSONTo(page, DEMO_JSON);
  check('f. json version===1 && tool ok', js.version === 1 && js.tool === 'esta-photo-tool',
    JSON.stringify({ version: js.version, tool: js.tool }));
  check('f. four point objects with numeric x/y',
    ['rear','front','bb','saddle'].every(k => js.points && js.points[k] &&
      Number.isFinite(js.points[k].x) && Number.isFinite(js.points[k].y)),
    JSON.stringify(js.points));
  const r = js.results || {};
  check('f. results ~ demo values',
    Math.abs(r.eSTA - 77.8) <= 0.1 && Math.abs(r.diagonalMm - 664.9) <= 0.1 &&
    Math.abs(r.setbackMm - 140.0) <= 0.1 && Math.abs(r.heightMm - 650.0) <= 0.1,
    JSON.stringify(r));

  // ---- (g) EXPORT PNG
  {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnPng')]);
    await dl.saveAs(DEMO_PNG);
    const png = fs.readFileSync(DEMO_PNG);
    check('g. exported PNG > 20 kB', png.length > 20480, png.length + ' bytes');
    check('g. PNG signature', png.slice(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])),
      png.slice(0, 8).toString('hex'));
    console.log('g. demo PNG saved: ' + DEMO_PNG + ' (' + png.length + ' bytes)');
  }

  // ---- (h) IMPORT ROUND-TRIP
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await page.click('#btnDemo');
  await page.waitForTimeout(200);
  const fc = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 3000 }).catch(() => null),
    page.click('#btnImport')
  ]).then(a => a[0]);
  check('h. #btnImport triggers hidden file input', !!fc, fc ? '' : 'no filechooser event in 3s');
  if (fc) await fc.setFiles(DEMO_JSON);
  else await page.setInputFiles('#importInput', DEMO_JSON);
  await page.waitForTimeout(250);
  const imp = await page.evaluate(() => ({
    e: document.getElementById('outE').textContent,
    d: document.getElementById('outD').textContent,
    s: document.getElementById('outS').textContent,
    h: document.getElementById('outH').textContent,
    warn: document.getElementById('warn').textContent }));
  check('h. imported readouts match json results (tol .05)',
    Math.abs(num(imp.e) - r.eSTA) < 0.05 && Math.abs(num(imp.d) - r.diagonalMm) < 0.05 &&
    Math.abs(num(imp.s) - r.setbackMm) < 0.05 && Math.abs(num(imp.h) - r.heightMm) < 0.05,
    JSON.stringify(imp) + ' vs ' + JSON.stringify(r));
  check('h. #warn has no error text', !BAD_WARN.test(imp.warn), 'warn="' + imp.warn + '"');

  // ---- (i) REAL PHOTO: empirical transform + 4 clicks + end-to-end math proof
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await loadPhoto(page);
  const dpr = await page.evaluate(() => window.devicePixelRatio);
  const blank = await page.evaluate(() => {
    const c = document.getElementById('canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let min = 255, max = 0;
    for (let i = 0; i < d.length; i += 1604) { const v = d[i]; if (v < min) min = v; if (v > max) max = v; }
    return { min, max, w: c.width, h: c.height };
  });
  check('i. canvas non-blank after photo load', blank.max - blank.min > 10, JSON.stringify(blank));
  const rect = await page.evaluate(() => {
    const q = document.getElementById('canvas').getBoundingClientRect();
    return { x: q.left, y: q.top, w: q.width, h: q.height };
  });
  // probe clicks: A (rear step auto-active), B (auto-advance to front) -> read back via JSON export
  // NOTE: solve in CANVAS-LOCAL coords (the app's screenToImage is clientX - rect.left)
  const A = { x: rect.x + rect.w * 0.25, y: rect.y + rect.h * 0.80 };
  const B = { x: rect.x + rect.w * 0.75, y: rect.y + rect.h * 0.20 };
  await clickXY(page, A.x, A.y);
  await clickXY(page, B.x, B.y);
  const probe = await exportJSONTo(page, PROBE_JSON);
  check('i. probe clicks registered both points',
    !!probe.points.rear && !!probe.points.front, JSON.stringify(probe.points));
  const T = solveTransform([
    { imgx: probe.points.rear.x, imgy: probe.points.rear.y, sx: A.x - rect.x, sy: A.y - rect.y },
    { imgx: probe.points.front.x, imgy: probe.points.front.y, sx: B.x - rect.x, sy: B.y - rect.y }]);
  check('i. solved transform residual < 1.5 image px', T.maxResidImgPx < 1.5,
    'residual=' + T.maxResidImgPx.toFixed(3) + ' px');
  const zExp = Math.min(rect.w / IMG_W, rect.h / IMG_H) * 0.98;
  const txExp = (rect.w - IMG_W * zExp) / 2, tyExp = (rect.h - IMG_H * zExp) / 2;
  console.log('i. dpr=' + dpr + ' canvasCSS=' + rect.w.toFixed(1) + 'x' + rect.h.toFixed(1));
  console.log('i. solved  z=' + T.z.toFixed(6) + ' tx=' + T.tx.toFixed(2) + ' ty=' + T.ty.toFixed(2));
  console.log('i. expected z=' + zExp.toFixed(6) + ' tx=' + txExp.toFixed(2) + ' ty=' + tyExp.toFixed(2) +
    '  (fit = min(w/iw,h/ih)*0.98, centered)');
  check('i. solved z within 1% of expected fit', Math.abs(T.z / zExp - 1) < 0.01,
    T.z + ' vs ' + zExp);
  check('i. solved t within 1% of canvas size of expected',
    Math.abs(T.tx - txExp) < 0.01 * rect.w && Math.abs(T.ty - tyExp) < 0.01 * rect.h,
    'tx ' + T.tx.toFixed(1) + '/' + txExp.toFixed(1) + ' ty ' + T.ty.toFixed(1) + '/' + tyExp.toFixed(1));
  // reload clean, re-load photo, place the 4 real points via the solved transform
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await loadPhoto(page);
  const rect2 = await page.evaluate(() => {
    const q = document.getElementById('canvas').getBoundingClientRect();
    return { x: q.left, y: q.top, w: q.width, h: q.height };
  });
  check('i. canvas rect stable across reload',
    Math.abs(rect2.x - rect.x) < 1 && Math.abs(rect2.y - rect.y) < 1 &&
    Math.abs(rect2.w - rect.w) < 1 && Math.abs(rect2.h - rect.h) < 1,
    JSON.stringify(rect) + ' vs ' + JSON.stringify(rect2));
  const intended = {};
  for (const k of ['rear', 'front', 'bb', 'saddle']) {
    intended[k] = { x: LM[k].x * T.z + T.tx + rect2.x, y: LM[k].y * T.z + T.ty + rect2.y };  // -> client coords
    await clickXY(page, intended[k].x, intended[k].y);
    await page.waitForTimeout(80);
  }
  await page.waitForTimeout(250);
  const live = await page.evaluate(() => ({
    cal: document.getElementById('calOut').textContent,
    e: document.getElementById('outE').textContent,
    d: document.getElementById('outD').textContent,
    s: document.getElementById('outS').textContent,
    h: document.getElementById('outH').textContent,
    warn: document.getElementById('warn').textContent }));
  check('i. #calOut non-empty', live.cal && live.cal !== '\u2014', live.cal);
  check('i. four readouts finite', [live.e, live.d, live.s, live.h].every(v => Number.isFinite(num(v))), JSON.stringify(live));
  check('i. #warn free of errors', !BAD_WARN.test(live.warn), 'warn="' + live.warn + '"');
  const real = await exportJSONTo(page, DEMO_JSON.replace('esta-demo', 'esta-real'));
  const pOK = ['rear','front','bb','saddle'].every(k =>
    real.points[k] && Number.isFinite(real.points[k].x) && Number.isFinite(real.points[k].y));
  check('i. exported json: all four points non-null', pOK, JSON.stringify(real.points));
  const dev = ['rear','front','bb','saddle'].map(k =>
    k + ' dx=' + (real.points[k].x - LM[k].x).toFixed(1) + ' dy=' + (real.points[k].y - LM[k].y).toFixed(1));
  console.log('i. click accuracy vs vision targets (image px): ' + dev.join(' | '));
  check('i. points within ~12 image px of intended',
    ['rear','front','bb','saddle'].every(k =>
      Math.hypot(real.points[k].x - LM[k].x, real.points[k].y - LM[k].y) < 12), dev.join(' | '));
  const calR = G.calibration(real.points.rear, real.points.front, real.wheelbaseMm);
  const eRecomputed = G.eSTA(real.points.saddle, real.points.bb, calR);
  check('i. displayed eSTA == Node-recomputed from exported points (tol .1deg)',
    Math.abs(num(live.e) - eRecomputed) < 0.1, 'display=' + live.e + ' recomputed=' + eRecomputed.toFixed(4));
  check('i. json results.eSTA consistent (tol .15, r1-rounded)',
    Math.abs(real.results.eSTA - eRecomputed) < 0.15, 'json=' + real.results.eSTA + ' recomputed=' + eRecomputed.toFixed(4));
  console.log('i. real-photo eSTA=' + eRecomputed.toFixed(3) + ' deg, diagonal=' +
    G.distanceMm(real.points.saddle, real.points.bb, calR).toFixed(1) + ' mm (wheelbase ' + real.wheelbaseMm + ' mm)');

  // ---- (i2) REAL-PHOTO IMPORT ROUND-TRIP: reload, load photo, import the real JSON
  const REAL_JSON = DEMO_JSON.replace('esta-demo', 'esta-real');
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await loadPhoto(page);
  await page.setInputFiles('#importInput', REAL_JSON);
  await page.waitForTimeout(300);
  const imp2 = await page.evaluate(() => ({
    e: document.getElementById('outE').textContent,
    d: document.getElementById('outD').textContent,
    s: document.getElementById('outS').textContent,
    h: document.getElementById('outH').textContent,
    warn: document.getElementById('warn').textContent }));
  check('i. real import: readouts match exported results (tol .05)',
    Math.abs(num(imp2.e) - real.results.eSTA) < 0.05 &&
    Math.abs(num(imp2.d) - real.results.diagonalMm) < 0.05 &&
    Math.abs(num(imp2.s) - real.results.setbackMm) < 0.05 &&
    Math.abs(num(imp2.h) - real.results.heightMm) < 0.05,
    JSON.stringify(imp2) + ' vs ' + JSON.stringify(real.results));
  check('i. real import: warn clean + no photoName mismatch',
    !BAD_WARN.test(imp2.warn) && !/but the loaded photo is/.test(imp2.warn) && /Imported/.test(imp2.warn),
    'warn="' + imp2.warn + '"');

  // ---- (k) ORIENTATION INVARIANCE: left-facing photo measures the same
  // bike_left.jpg is the same scene mirrored back to the Commons source's
  // original orientation (front wheel on the LEFT). Mirroring preserves all
  // distances and angle magnitudes, so height/setback/diagonal/eSTA must
  // match the right-facing run; roll must fold to ~0 (not ~180).
  const LEFT_PHOTO = path.join(ROOT, 'testdata', 'bike_left.jpg');
  const LM_LEFT = {};
  for (const k of ['rear', 'front', 'bb', 'saddle']) {
    LM_LEFT[k] = { x: IMG_W - LM[k].x, y: LM[k].y };   // mirrored landmarks
  }
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await loadPhoto(page, LEFT_PHOTO);
  const rectK = await page.evaluate(() => {
    const q = document.getElementById('canvas').getBoundingClientRect();
    return { x: q.left, y: q.top, w: q.width, h: q.height };
  });
  // empirical transform, same probe-click method as (i)
  const AK = { x: rectK.x + rectK.w * 0.25, y: rectK.y + rectK.h * 0.80 };
  const BK = { x: rectK.x + rectK.w * 0.75, y: rectK.y + rectK.h * 0.20 };
  await clickXY(page, AK.x, AK.y);
  await clickXY(page, BK.x, BK.y);
  const probeK = await exportJSONTo(page, '/tmp/esta-probe-left.json');
  check('k. probe clicks registered both points',
    !!probeK.points.rear && !!probeK.points.front, JSON.stringify(probeK.points));
  const TK = solveTransform([
    { imgx: probeK.points.rear.x, imgy: probeK.points.rear.y, sx: AK.x - rectK.x, sy: AK.y - rectK.y },
    { imgx: probeK.points.front.x, imgy: probeK.points.front.y, sx: BK.x - rectK.x, sy: BK.y - rectK.y }]);
  check('k. solved transform residual < 1.5 image px', TK.maxResidImgPx < 1.5,
    'residual=' + TK.maxResidImgPx.toFixed(3) + ' px');
  // clean reload, then click rear->front->bb->saddle at the mirrored targets
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await loadPhoto(page, LEFT_PHOTO);
  for (const k of ['rear', 'front', 'bb', 'saddle']) {
    await clickXY(page, LM_LEFT[k].x * TK.z + TK.tx + rectK.x, LM_LEFT[k].y * TK.z + TK.ty + rectK.y);
    await page.waitForTimeout(80);
  }
  await page.waitForTimeout(250);
  const liveK = await page.evaluate(() => ({
    cal: document.getElementById('calOut').textContent,
    e: document.getElementById('outE').textContent,
    d: document.getElementById('outD').textContent,
    s: document.getElementById('outS').textContent,
    h: document.getElementById('outH').textContent,
    warn: document.getElementById('warn').textContent }));
  check('k. left-facing: no "check points" / "saddle forward of BB?" in #warn',
    !/check points|saddle forward of BB\?/.test(liveK.warn), 'warn="' + liveK.warn + '"');
  check('k. left-facing: height and setback positive',
    num(liveK.h) > 0 && num(liveK.s) > 0, 'h=' + liveK.h + ' s=' + liveK.s);
  check('k. eSTA matches right-facing within 0.15deg',
    Math.abs(num(liveK.e) - real.results.eSTA) < 0.15, 'left=' + liveK.e + ' right=' + real.results.eSTA);
  check('k. diagonal matches right-facing within 2mm',
    Math.abs(num(liveK.d) - real.results.diagonalMm) < 2, 'left=' + liveK.d + ' right=' + real.results.diagonalMm);
  check('k. setback matches right-facing within 2mm',
    Math.abs(num(liveK.s) - real.results.setbackMm) < 2, 'left=' + liveK.s + ' right=' + real.results.setbackMm);
  check('k. height matches right-facing within 2mm',
    Math.abs(num(liveK.h) - real.results.heightMm) < 2, 'left=' + liveK.h + ' right=' + real.results.heightMm);
  const rollK = num((liveK.cal.match(/roll\s*[\d.\u2212-]+\u00b0/) || [''])[0]);
  check('k. left-facing roll folded to ~0 (not ~180), magnitude ~ right-facing roll',
    Math.abs(rollK) <= 1.0 && Math.abs(Math.abs(rollK) - Math.abs(real.results.rollDeg)) <= 0.5,
    'left roll=' + rollK + ' right roll=' + real.results.rollDeg + ' calOut="' + liveK.cal + '"');
  console.log('k. left-facing readouts: eSTA=' + liveK.e + ' diag=' + liveK.d + ' setback=' +
    liveK.s + ' height=' + liveK.h + ' | calOut="' + liveK.cal + '"');

  // ---- (a) console/page errors over the WHOLE run; (j) summary
  check('a. zero console errors', consoleErrors.length === 0, consoleErrors.join(' || '));
  check('a. zero pageerror events', pageErrors.length === 0, pageErrors.join(' || '));
  if (benign.length) console.log('a. benign (ignored) console: ' + benign.join(' || '));

  await page.screenshot({ path: SHOT, fullPage: true });
  console.log('screenshot: ' + SHOT);
  console.log('\nACCEPTANCE: ' + passed + ' passed, ' + failed + ' failed');
  await browser.close();
  process.exit(failed > 0 ? 1 : 0);
})().catch(err => {
  console.error('HARNESS ERROR: ' + ((err && err.stack) || err));
  console.log('\nACCEPTANCE: ' + passed + ' passed, ' + failed + ' failed (harness aborted)');
  process.exit(2);
});
