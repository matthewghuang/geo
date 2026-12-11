// test/large-photo.test.js — robustness suite: very large photos + degenerate images.
// Playwright robustness harness. Run: npm run test:large
//
// Covers the untested paths:
//   1. ~42 MP photo (8000 px wide, upscaled from testdata/bike.jpg) loads, renders, accepts
//      4 clicks, and produces finite readouts.
//   2. PNG export hits the MAX_EXPORT_PX = 3e7 downscale branch in exports.ts:
//      exported IHDR must be <= 3.1e7 px^2 but >= 2e7 px^2 (proves the cap actually ran).
//   3. JSON export on the big image round-trips through typed geometry math.
//   4. Reload + import restores the big-image session bit-for-bit in the readouts.
//   5. Degenerate 8x8 image: no pageerrors, page stays interactive, demo self-check recovers.
//   6. Zero console errors and zero page errors throughout.
//
// Fixtures are generated into the gitignored testdata/ with ffmpeg (commands below);
// they are regenerated only when missing (delete testdata/bike_large.jpg / tiny.png to refresh).
'use strict';
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const G = require('../src/domain/geometry.ts');

const ROOT = path.resolve(__dirname, '..');
const ENTRY = path.join(ROOT, 'dist', 'index.html');
if (!fs.existsSync(ENTRY)) throw new Error('Build missing: run npm run build before large-photo verification.');
const PAGE_URL = pathToFileURL(ENTRY).href;
const TD = path.join(ROOT, 'testdata');
const BIKE = path.join(TD, 'bike.jpg');        // source photo (2816x1880, gitignored)
const BIG = path.join(TD, 'bike_large.jpg');   // generated: ~8000x5338 ≈ 42.7 MP
const TINY = path.join(TD, 'tiny.png');        // generated: degenerate 8x8
const DL = path.join(os.tmpdir(), 'esta-large-dl');   // scratch for downloads (removed at exit)
const MAX_EXPORT_PX = 3e7;

// landmark fractions of bike.jpg content (testdata/ATTRIBUTION.md) — the upscaled
// fixture is the same picture, so the same fractions land on the same features
const LM = { rear: [0.215, 0.615], front: [0.757, 0.622], bb: [0.437, 0.683], saddle: [0.295, 0.068] };

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('PASS ' + name); }
  else { failed++; console.log('FAIL ' + name + (detail !== undefined ? ' -- ' + detail : '')); }
}
function note(msg) { console.log('NOTE ' + msg); }
const consoleErrors = [], pageErrors = [], benign = [];
const BAD_WARN = /failed|missing|invalid|not a number/i;   // spec'd error words for #warn

// ---- phase wall-clock helpers -----------------------------------------------
const marks = {};
function mark(name) { marks[name] = Date.now(); }
function done(name) {
  const s = (Date.now() - marks[name]) / 1000;
  console.log('PHASE ' + name + ': ' + s.toFixed(2) + ' s');
  return s;
}

function num(txt) {
  const m = String(txt).replace(/\u2212/g, '-').match(/-?\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : NaN;
}
function ffprobeDims(file) {
  const out = execFileSync('ffprobe',
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height',
     '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim();
  const [w, h] = out.split(',').map(Number);
  return { w, h };
}
function ensureFixtures() {
  if (!fs.existsSync(BIKE)) {
    throw new Error('testdata/bike.jpg missing — see README Tests section to recreate it');
  }
  let big = fs.existsSync(BIG) ? ffprobeDims(BIG) : null;
  if (!big || big.w !== 8000) {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', BIKE, '-vf', 'scale=8000:-1', BIG],
      { stdio: 'pipe' });
    big = ffprobeDims(BIG);
  }
  if (!fs.existsSync(TINY)) {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=gray:s=8x8',
      '-frames:v', '1', TINY], { stdio: 'pipe' });
  }
  return big;
}
// Independent fit oracle: min(cssW/iw, cssH/ih)*0.98, clamped [0.05, 40], centered.
function fitView(cssW, cssH, iw, ih) {
  let zoom = Math.min(cssW / iw, cssH / ih) * 0.98;
  zoom = Math.min(40, Math.max(0.05, zoom));
  return { zoom, x: (cssW - iw * zoom) / 2, y: (cssH - ih * zoom) / 2 };
}
function pngInfo(buf) {
  const sigOk = buf.length > 24 &&
    buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return { sigOk, w: buf.length > 24 ? buf.readUInt32BE(16) : 0,
                 h: buf.length > 24 ? buf.readUInt32BE(20) : 0 };
}
async function clickXY(page, x, y, key) {
  await page.mouse.click(x, y);
  await page.click('#toolMenu [data-step="' + key + '"]');
}
async function canvasRect(page) {
  return page.evaluate(() => {
    const q = document.getElementById('canvas').getBoundingClientRect();
    return { x: q.left, y: q.top, w: q.width, h: q.height };
  });
}
async function readouts(page) {
  return page.evaluate(() => ({
    cal: document.getElementById('calOut').textContent,
    e: document.getElementById('outE').textContent,
    d: document.getElementById('outD').textContent,
    s: document.getElementById('outS').textContent,
    h: document.getElementById('outH').textContent,
    warn: document.getElementById('warn').textContent }));
}
async function loadPhoto(page, file, timeoutMs) {
  // §17: tab restore-on-load can keep #drop hidden from a PREVIOUSLY restored
  // photo while the new file is still decoding, so waiting on #drop alone could
  // pass early. Wait for the user-load counter (images.ts bumps it only when a
  // file-input photo finished loading) — strictly stronger, same intent.
  const seq0 = await page.evaluate(() => window.__estaPhotoSeq || 0);
  await page.setInputFiles('#fileInput', file);
  await page.waitForFunction((s) => (window.__estaPhotoSeq || 0) > s, seq0,
    { timeout: timeoutMs || 30000 });
  await page.waitForTimeout(300);
}
async function heapMB(page, cdp) {
  if (cdp) {   // CDP Performance metrics: reliable JSHeapUsedSize in headless chromium
    try {
      const m = await cdp.send('Performance.getMetrics');
      const h = (m.metrics || []).find(x => x.name === 'JSHeapUsedSize');
      if (h && isFinite(h.value)) return h.value / 1048576;
    } catch (e) { /* fall through */ }
  }
  return page.evaluate(() =>
    (window.performance && performance.memory && performance.memory.usedJSHeapSize) || 0) / 1048576;
}

(async () => {
  // ---- fixtures (gitignored; generated here via ffmpeg) ----------------------
  mark('fixtures');
  const bigDims = ensureFixtures();
  done('fixtures');
  check('fixture: 8000 px-wide ~42 MP JPEG generated',
    bigDims.w === 8000 && bigDims.w * bigDims.h > 4e7,
    bigDims.w + 'x' + bigDims.h + ' = ' + (bigDims.w * bigDims.h / 1e6).toFixed(1) + ' MP');
  check('fixture: degenerate 8x8 PNG generated', fs.existsSync(TINY) &&
    ffprobeDims(TINY).w === 8 && ffprobeDims(TINY).h === 8);
  fs.mkdirSync(DL, { recursive: true });

  // ---- browser --------------------------------------------------------------
  // PLAYWRIGHT_CHROMIUM_EXECUTABLE overrides the bundled browser (CI/local Chrome).
  let exe = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || null;
  if (exe && !fs.existsSync(exe)) throw new Error('PLAYWRIGHT_CHROMIUM_EXECUTABLE not found: ' + exe);
  if (!exe) {
    const base = path.join(process.env.HOME || '/root', '.cache/ms-playwright');
    for (const d of (fs.existsSync(base) ? fs.readdirSync(base) : [])) {
      for (const rel of ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux64/chrome']) {
        const p = path.join(base, d, rel);
        if (fs.existsSync(p)) exe = p;
      }
    }
  }
  if (!exe) {
    const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    if (fs.existsSync(chrome)) exe = chrome;
  }
  if (!exe) throw new Error('no chromium binary found; set PLAYWRIGHT_CHROMIUM_EXECUTABLE');
  const browser = await chromium.launch({ headless: true, executablePath: exe,
                                          args: ['--enable-precise-memory-info'] });
  const context = await browser.newContext({ acceptDownloads: true, offline: true });
  const networkAttempts = [];
  context.on('request', request => { if (/^https?:/i.test(request.url())) networkAttempts.push(request.url()); });
  context.on('page', p => p.on('websocket', socket => networkAttempts.push(socket.url())));
  const page = await context.newPage();
  // JS heap via CDP Performance metrics (performance.memory is flaky in headless builds)
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable').catch(() => {});
  // listeners BEFORE navigation (spec 6)
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/favicon/i.test(t)) benign.push(t); else consoleErrors.push(t);
  });
  page.on('pageerror', e => pageErrors.push(String((e && e.stack) || e)));

  let heapPeak = 0;
  async function sampleHeap(label) {
    const mb = await heapMB(page, cdp);
    if (isFinite(mb) && mb > heapPeak) heapPeak = mb;
    note('JS heap ' + label + ': ' + (isFinite(mb) ? mb.toFixed(1) + ' MB' : 'unavailable'));
    return mb;
  }

  try {
    // ================= 1. BIG IMAGE (~42.7 MP) =================
    mark('big-load');
    await page.goto(PAGE_URL, { waitUntil: 'load' });
    await page.waitForSelector('#btnDemo');
    await page.getByRole('button', { name: 'Demo' }).waitFor();
    await loadPhoto(page, BIG, 60000);
    done('big-load');
    await sampleHeap('after 42 MP load');

    const blank = await page.evaluate(() => {
      const c = document.getElementById('canvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let samples = 0, nonBg = 0;
      for (let i = 0; i < d.length; i += 1324) {   // every 331st pixel
        samples++;
        if (Math.abs(d[i] - 35) > 12 || Math.abs(d[i + 1] - 38) > 12 || Math.abs(d[i + 2] - 42) > 12) nonBg++;
      }
      return { samples, nonBg, w: c.width, h: c.height };
    });
    check('big-image: canvas non-blank (photo rendered)', blank.nonBg > blank.samples * 0.1,
      JSON.stringify(blank));

    mark('big-points');
    const rect = await canvasRect(page);
    const iw = bigDims.w, ih = bigDims.h;
    const v = fitView(rect.w, rect.h, iw, ih);
    note('canvas CSS ' + rect.w.toFixed(1) + 'x' + rect.h.toFixed(1) +
      ', fit zoom ' + v.zoom.toFixed(5) + ' (image shown at ' +
      (iw * v.zoom).toFixed(0) + 'x' + (ih * v.zoom).toFixed(0) + ' px)');
    for (const k of ['rear', 'front', 'bb', 'saddle']) {
      const [fx, fy] = LM[k];
      await clickXY(page, rect.x + v.x + fx * iw * v.zoom, rect.y + v.y + fy * ih * v.zoom, k);
      await page.waitForTimeout(80);
    }
    await page.waitForTimeout(250);
    // Photo calibration no longer accepts a wheelbase; scale from the saddle diagonal
    // (mm readouts; eSTA itself is scale-independent).
    await page.click('#btnScaleDiagonal');
    await page.fill('#diagonalInput', '650');
    await page.waitForTimeout(200);
    done('big-points');
    await sampleHeap('after 42 MP point placement');

    const live = await readouts(page);
    const vals = { e: num(live.e), d: num(live.d), s: num(live.s), h: num(live.h) };
    check('big-image: four readouts finite',
      [vals.e, vals.d, vals.s, vals.h].every(Number.isFinite), JSON.stringify(live));
    check('big-image: #calOut populated', !!live.cal && live.cal !== '\u2014', live.cal);
    check('big-image: #warn has no error words', !BAD_WARN.test(live.warn), 'warn="' + live.warn + '"');
    if (live.warn) note('#warn on big image: "' + live.warn + '"');

    // ================= 2. EXPORT CAP (MAX_EXPORT_PX branch) =================
    mark('png-export');
    let pngBuf = null, pngErr = null;
    try {
      const [dl] = await Promise.all([
        page.waitForEvent('download', { timeout: 60000 }),
        page.click('#btnPng')
      ]);
      const eventMs = Date.now() - marks['png-export'];
      await dl.saveAs(path.join(DL, 'big-esta.png'));
      pngBuf = fs.readFileSync(path.join(DL, 'big-esta.png'));
      const totalMs = done('png-export');
      note('PNG export wall-clock: ' + (eventMs / 1000).toFixed(2) + ' s to download event, ' +
        (totalMs).toFixed(2) + ' s incl. saveAs');
      check('png-export: completes within 60 s', totalMs <= 60, totalMs.toFixed(2) + ' s');
    } catch (err) { pngErr = err; }
    await sampleHeap('after PNG export');

    if (pngErr) {
      check('png-export: download captured', false, String(pngErr && pngErr.message || pngErr));
    } else {
      const info = pngInfo(pngBuf);
      const mp = info.w * info.h;
      note('exported PNG: ' + info.w + 'x' + info.h + ' = ' + (mp / 1e6).toFixed(2) +
        ' MP, ' + pngBuf.length + ' bytes');
      check('png-export: valid PNG signature', info.sigOk, pngBuf.slice(0, 8).toString('hex'));
      check('png-export: within 30 MP cap (w*h <= 3.1e7)', mp <= 3.1e7,
        info.w + 'x' + info.h + ' = ' + mp);
      check('png-export: cap branch ran, not a tiny fallback (w*h >= 2e7)', mp >= 2e7,
        info.w + 'x' + info.h + ' = ' + mp);
      check('png-export: file > 100 kB', pngBuf.length > 100000, pngBuf.length + ' bytes');
    }

    // ================= 3. JSON EXPORT ON THE BIG IMAGE =================
    mark('json-export');
    let j = null;
    try {
      const [dl] = await Promise.all([
        page.waitForEvent('download', { timeout: 15000 }),
        page.click('#btnJson')
      ]);
      await dl.saveAs(path.join(DL, 'big-esta.json'));
      j = JSON.parse(fs.readFileSync(path.join(DL, 'big-esta.json'), 'utf8'));
    } catch (err) {
      check('json-export: download captured + parses', false, String(err && err.message || err));
    }
    done('json-export');
    if (j) {
      check('json-export: version===6 && tool===esta-photo-tool + v6 JSON contract',
        j.version === 6 && j.tool === 'esta-photo-tool' &&
        Number.isFinite(j.imageRotationDeg) && j.imageRotationDeg === 0 &&   // §15.4 (v6): unrotated photo
        typeof j.photoName === 'string' &&
        !!j.calibration && (j.calibration.source === 'wheel' || j.calibration.source === 'diagonal') &&
        (j.calibration.diagonalMm === null || Number.isFinite(j.calibration.diagonalMm)) &&
        ['rear', 'front', 'bb', 'saddle'].every(k => j.points && j.points[k] &&
          Number.isFinite(j.points[k].x) && Number.isFinite(j.points[k].y)) &&
        'tip' in j.points && (j.points.tip === null ||
          (Number.isFinite(j.points.tip.x) && Number.isFinite(j.points.tip.y))) &&
        'headtube' in j.points && (j.points.headtube === null ||
          (Number.isFinite(j.points.headtube.x) && Number.isFinite(j.points.headtube.y))) &&
        'bar' in j.points && (j.points.bar === null ||
          (Number.isFinite(j.points.bar.x) && Number.isFinite(j.points.bar.y))) &&
        j.results && ['eSTA', 'diagonalMm', 'setbackMm', 'heightMm', 'rollDeg']
          .every(k => Number.isFinite(j.results[k])) &&
        'tipSetbackMm' in j.results && 'tipHeightMm' in j.results &&
        (j.results.tipSetbackMm === null || Number.isFinite(j.results.tipSetbackMm)) &&
        (j.results.tipHeightMm === null || Number.isFinite(j.results.tipHeightMm)) &&
        ['headtubeStackMm', 'headtubeReachMm', 'barStackMm', 'barReachMm']   // §13.4 (v5)
          .every(k => k in j.results && (j.results[k] === null || Number.isFinite(j.results[k]))) &&
        !('photo' in j) && !('photoData' in j) && !('image' in j) && !('dataUrl' in j),
        JSON.stringify({ version: j.version, tool: j.tool, photoName: j.photoName,
          imageRotationDeg: j.imageRotationDeg,
          calibration: j.calibration }));
      check('json-export: four numeric points',
        ['rear', 'front', 'bb', 'saddle'].every(k => j.points && j.points[k] &&
          Number.isFinite(j.points[k].x) && Number.isFinite(j.points[k].y)),
        JSON.stringify(j.points));
      let recomputed = null;
      try {
        const cal = G.calibration(j.points.rear, j.points.front, 1000);
        recomputed = G.eSTA(j.points.saddle, j.points.bb, cal);
      } catch (e2) { /* reported below */ }
      check('json-export: results.eSTA matches Node geometry recompute (tol .15)',
        recomputed !== null && Math.abs(recomputed - j.results.eSTA) < 0.15,
        'node=' + (recomputed === null ? 'threw' : recomputed.toFixed(4)) +
        ' json=' + j.results.eSTA);
    }

    // ================= 4. RELOAD + IMPORT ROUND-TRIP =================
    mark('reload-import');
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(500);
    await loadPhoto(page, BIG, 60000);
    await page.setInputFiles('#importInput', path.join(DL, 'big-esta.json'));
    await page.waitForTimeout(300);
    done('reload-import');
    if (j && j.results) {
      const imp = await readouts(page);
      const r = j.results;
      check('round-trip: #outE matches JSON eSTA (tol .05)', Math.abs(num(imp.e) - r.eSTA) < 0.05,
        'readout=' + imp.e + ' json=' + r.eSTA);
      check('round-trip: #outD matches JSON diagonalMm (tol .05)',
        Math.abs(num(imp.d) - r.diagonalMm) < 0.05, 'readout=' + imp.d + ' json=' + r.diagonalMm);
      check('round-trip: #outS matches JSON setbackMm (tol .05)',
        Math.abs(num(imp.s) - r.setbackMm) < 0.05, 'readout=' + imp.s + ' json=' + r.setbackMm);
      check('round-trip: #outH matches JSON heightMm (tol .05) — height = diagonal convention',
        Math.abs(num(imp.h) - r.heightMm) < 0.05 && r.heightMm === r.diagonalMm &&
        imp.h === imp.d,
        'readout=' + imp.h + ' json=' + r.heightMm + ' diag=' + r.diagonalMm);
      check('round-trip: #warn has no error words', !BAD_WARN.test(imp.warn), 'warn="' + imp.warn + '"');
    }

    // ================= 5. TINY / DEGENERATE 8x8 IMAGE =================
    mark('tiny');
    const peBefore = pageErrors.length, ceBefore = consoleErrors.length;
    await loadPhoto(page, TINY, 15000);
    const trect = await canvasRect(page);
    for (const [k, fx, fy] of [['rear', 0.15, 0.25], ['front', 0.55, 0.30],
      ['bb', 0.35, 0.65], ['saddle', 0.25, 0.85]]) {
      await clickXY(page, trect.x + trect.w * fx, trect.y + trect.h * fy, k);
      await page.waitForTimeout(80);
    }
    await page.waitForTimeout(250);
    const tinyLive = await readouts(page);
    note('tiny-image #warn (warnings tolerated): "' + tinyLive.warn + '"');
    check('tiny-image: zero pageerrors during load + 4 clicks', pageErrors.length === peBefore,
      pageErrors.slice(peBefore).join(' | '));
    check('tiny-image: zero console errors during load + 4 clicks', consoleErrors.length === ceBefore,
      consoleErrors.slice(ceBefore).join(' | '));
    check('tiny-image: page still interactive (canvas exists and #drop hidden)',
      await page.evaluate(() => {
        const d = document.getElementById('drop');
        return !!document.getElementById('canvas') && (!d || d.style.display === 'none');
      }));
    await page.click('#btnDemo');
    await page.waitForTimeout(300);
    const co = await page.textContent('#checkOut');
    check('tiny-image: demo self-check reports two PASS after recovery',
      (co.match(/PASS/g) || []).length >= 2 && !/FAIL/.test(co), co);
    done('tiny');

    // ================= 6. GLOBAL CONSOLE / PAGE ERROR AUDIT =================
    check('console: zero error messages across the whole run', consoleErrors.length === 0,
      consoleErrors.join(' | '));
    check('page: zero pageerror events across the whole run', pageErrors.length === 0,
      pageErrors.join(' | '));
    check('network: zero runtime HTTP(S)/WebSocket attempts while offline',
      networkAttempts.length === 0, networkAttempts.join(' | '));
    if (benign.length) note('benign console messages (favicon-class): ' + benign.join(' | '));
  } finally {
    await browser.close().catch(() => {});
    fs.rmSync(DL, { recursive: true, force: true });
  }
  if (heapPeak > 0) note('peak JS heap (42 MP case): ' + heapPeak.toFixed(1) + ' MB');
  else note('performance.memory unavailable; peak JS heap not measured');
  console.log('LARGE-PHOTO: ' + passed + ' passed, ' + failed + ' failed');
  process.exitCode = failed ? 1 : 0;
})().catch(err => {
  console.log('FAIL suite aborted -- ' + ((err && err.stack) || err));
  fs.rmSync(DL, { recursive: true, force: true });
  console.log('LARGE-PHOTO: ' + passed + ' passed, ' + (failed + 1) + ' failed');
  process.exitCode = 1;
});
