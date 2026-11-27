// test/acceptance.js — Task 12 browser acceptance harness (node + playwright).
// Loads the real app from file:// (classic scripts — file:// correctness is part of the test).
// Run: npm run test:acceptance (exit 0 = all pass, nonzero = failure).
'use strict';
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const G = require('../src/domain/geometry.ts');

const ROOT = path.resolve(__dirname, '..');
const ENTRY = path.join(ROOT, 'dist', 'index.html');
if (!fs.existsSync(ENTRY)) throw new Error('Build missing: run npm run build before browser acceptance.');
const PAGE_URL = pathToFileURL(ENTRY).href;
const PHOTO = path.join(ROOT, 'testdata', 'bike.jpg');
// Round-10 level-import fixtures (plan §16) — REQUIRED testdata, hard-required
// like the photos above (missing => immediate failure, no skip): two exports
// of the SAME PXL_20261020_172714014 photo (4080x3072), one leveled
// (imageRotationDeg -2.66), one not (0), identical results block.
const LEVEL_UNROT = path.join(ROOT, 'testdata', 'levelbug-unrotated.json');
const LEVEL_ROT = path.join(ROOT, 'testdata', 'levelbug-rotated.json');
const LB_UNROT = JSON.parse(fs.readFileSync(LEVEL_UNROT, 'utf8'));
const LB_ROT = JSON.parse(fs.readFileSync(LEVEL_ROT, 'utf8'));
const SHOT = '/tmp/esta-acceptance.png';
const DEMO_PNG = '/tmp/esta-demo-export.png';
const DEMO_JSON = '/tmp/esta-demo-export.json';
const PROBE_JSON = '/tmp/esta-probe.json';
const BLANK_JSON = '/tmp/esta-blank-points.json';   // all-null points: clears markers w/o touching the view
const N_DEMO_JSON = '/tmp/esta-demo-export-n.json';  // fresh demo export used by section (n)
const MISMATCH_JSON = '/tmp/esta-demo-mismatch.json'; // same demo JSON, photoName rewritten (Task 9)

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
// §17.5: wait until a USER photo load completed. #drop alone is no longer a
// sufficient signal: with tab restore-on-load, #drop may already be hidden by
// a previously-restored photo before the newly chosen file finishes decoding,
// so the old drop-hidden wait could pass early and let the next clicks/imports
// run against the restored photo. __estaPhotoSeq counts only loadPhotoFile
// completions (canvas/images.ts), never tab restores.
async function waitPhotoLoaded(page, seq0, timeout) {
  await page.waitForFunction((s) => (window.__estaPhotoSeq || 0) > s, seq0,
    { timeout: timeout || 20000 });
  await page.waitForTimeout(300);
}
async function loadPhoto(page, file) {
  const seq0 = await page.evaluate(() => window.__estaPhotoSeq || 0);
  await page.setInputFiles('#fileInput', file || PHOTO);
  await waitPhotoLoaded(page, seq0);
}
// ---- §17.5 z-section helpers (round 11: multi-bike tabs + local persistence)
async function readTabStrip(page) {
  await page.waitForFunction(() => {
    const tabs = Array.from(document.querySelectorAll('#bikeTabs md-primary-tab'));
    return tabs.length > 0 && tabs.filter(tab => tab.active).length === 1;
  });
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('#bikeTabs md-primary-tab')).map((t) => ({
      id: t.getAttribute('data-tab-id'),
      label: (t.querySelector('.tab-lbl') || {}).textContent || '',
      active: !!t.active })));
}
const zIdOf = (list, name) => ((list.find((t) => t.label.split(' - ')[0] === name) || {}).id) || null;
async function readOut(page) {
  return page.evaluate(() => ({
    e: document.getElementById('outE').textContent,
    d: document.getElementById('outD').textContent,
    s: document.getElementById('outS').textContent,
    tipS: document.getElementById('outTipS').textContent,
    tipH: document.getElementById('outTipH').textContent,
    warn: document.getElementById('warn').textContent,
    drop: document.getElementById('drop').style.display,
    notice: document.getElementById('tabNotice').hidden ? ''
      : document.getElementById('tabNotice').textContent }));
}
// Direct read OUT of the IndexedDB object store — proof the primary store is
// really used on this origin (not a silent localStorage-only fallback).
async function idbTabRecords(page) {
  return page.evaluate(() => new Promise((resolve) => {
    try {
      const rq = indexedDB.open('esta-photo-tool', 1);
      rq.onupgradeneeded = () => {
        const db = rq.result;
        if (!db.objectStoreNames.contains('tabs')) db.createObjectStore('tabs', { keyPath: 'id' });
      };
      rq.onerror = () => resolve({ error: String((rq.error && rq.error.name) || rq.error) });
      rq.onsuccess = () => {
        const db = rq.result;
        if (!db.objectStoreNames.contains('tabs')) { db.close(); resolve({ error: 'no tabs store' }); return; }
        const g = db.transaction('tabs', 'readonly').objectStore('tabs').getAll();
        g.onsuccess = () => {
          db.close();
          resolve({ records: (g.result || []).map((r) => ({
            id: r.id, name: r.name,
            hasPhoto: !!(r.photo && r.photo.blob),
            blobType: r.photo && r.photo.blob && r.photo.blob.type,
            blobSize: (r.photo && r.photo.blob && r.photo.blob.size) || 0,
            hasScene: !!(r.scene && r.scene.points),
            eSTA: r.scene && r.scene.results ? r.scene.results.eSTA : null })) });
        };
        g.onerror = () => { db.close(); resolve({ error: 'getAll failed' }); };
      };
    } catch (e) { resolve({ error: String((e && e.message) || e) }); }
  }));
}
// Wipe every tabs key from localStorage + the IDB database via the app's
// test hook (which ALSO suppresses the pagehide flush that would otherwise
// re-write everything during the following reload), then reload -> the app's
// documented first-ever-load state (exactly one empty "Bike 1").
async function clearTabs(page) {
  await page.evaluate(() => window.__estaStorageWipe());
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
}
// Synthetic in-page canvas -> base64 PNG -> /tmp file (file base name = the
// tab's default name once the photo loads).
async function makeSynthPhoto(page, file, w, h, color) {
  const dataUrl = await page.evaluate(([W, H, C]) => {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const x = c.getContext('2d');
    x.fillStyle = C; x.fillRect(0, 0, W, H);
    x.strokeStyle = '#ffffff'; x.lineWidth = 6; x.strokeRect(3, 3, W - 6, H - 6);
    x.fillStyle = '#ffffff'; x.font = '20px sans-serif';
    x.fillText(W + 'x' + H, 20, 40);
    return c.toDataURL('image/png');
  }, [w, h, color]);
  fs.writeFileSync(file, Buffer.from(String(dataUrl).split(',')[1], 'base64'));
}
// worst per-point px deviation of exported points against a fixture
function zPtDev(pts, want, keys) {
  let worst = 0;
  for (const k of keys) {
    if (!pts[k] || !want[k]) return Infinity;
    worst = Math.max(worst, Math.hypot(pts[k].x - want[k].x, pts[k].y - want[k].y));
  }
  return worst;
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

async function getRect(page) {
  return page.evaluate(() => {
    const q = document.getElementById('canvas').getBoundingClientRect();
    return { x: q.left, y: q.top, w: q.width, h: q.height };
  });
}
// Probe-click solve of the CURRENT view transform without disturbing existing markers:
// import an all-null-points JSON (points cleared, view untouched), activate the rear
// step, place two probes, export, solve. Rear/front end up overwritten; the caller
// re-restores state (e.g. via #btnDemo) or no longer needs them.
async function solveViewTransform(page, rect, probeJson, label) {
  await page.setInputFiles('#importInput', BLANK_JSON);
  await page.waitForTimeout(150);
  await page.click('#btnRear');
  const A = { x: rect.x + rect.w * 0.25, y: rect.y + rect.h * 0.80 };
  const B = { x: rect.x + rect.w * 0.75, y: rect.y + rect.h * 0.20 };
  await clickXY(page, A.x, A.y);
  await clickXY(page, B.x, B.y);
  const ex = await exportJSONTo(page, probeJson);
  const T = solveTransform([
    { imgx: ex.points.rear.x, imgy: ex.points.rear.y, sx: A.x - rect.x, sy: A.y - rect.y },
    { imgx: ex.points.front.x, imgy: ex.points.front.y, sx: B.x - rect.x, sy: B.y - rect.y }]);
  console.log('m. solved ' + label + ': z=' + T.z.toFixed(6) + ' tx=' + T.tx.toFixed(2) +
    ' ty=' + T.ty.toFixed(2) + ' resid=' + T.maxResidImgPx.toFixed(4) + ' img px');
  return T;
}

async function chartDraftWorkflows(page) {
  await clearTabs(page);
  const firstId = (await readTabStrip(page))[0].id;
  await page.click('#btnNewBike');
  const secondId = (await readTabStrip(page)).find(tab => tab.active).id;
  await page.click('#btnChooseManual');
  await page.fill('#chartName', 'Unfinished A');
  await page.fill('#chartForm [name="stackMm"]', '560.25');
  await page.fill('#chartForm [name="bbDropMm"]', '-7');
  await page.click('#bikeTabs [data-tab-id="' + firstId + '"]');
  await page.click('#btnChooseManual');
  await page.fill('#chartName', 'Unfinished B');
  await page.fill('#chartForm [name="stackMm"]', '640');
  await page.click('#bikeTabs [data-tab-id="' + secondId + '"]');
  check('draft. switching bikes restores incomplete manual fields, name and blanks without committing a scene',
    await page.isVisible('#chartForm') &&
    await page.inputValue('#chartName') === 'Unfinished A' &&
    await page.inputValue('#chartForm [name="stackMm"]') === '560.25' &&
    await page.inputValue('#chartForm [name="bbDropMm"]') === '-7' &&
    await page.inputValue('#chartForm [name="reachMm"]') === '' &&
    await page.evaluate(ids => ids.every(id => localStorage.getItem('esta.tabs.scene.' + id) === null),
      [firstId, secondId]));
  await page.click('#bikeTabs [data-tab-id="' + firstId + '"]');
  check('draft. each bike retains its own unsaved manual entry',
    await page.inputValue('#chartName') === 'Unfinished B' &&
    await page.inputValue('#chartForm [name="stackMm"]') === '640');
  await page.click('#btnCompare');
  await page.click('#bikeTabs [data-tab-id="' + firstId + '"]');
  check('draft. visiting Compare preserves manual progress',
    await page.isVisible('#chartForm') &&
    await page.inputValue('#chartName') === 'Unfinished B' &&
    await page.inputValue('#chartForm [name="stackMm"]') === '640');
  await page.click('#btnNewBike');
  check('draft. a new bike starts empty rather than inheriting another draft',
    await page.isVisible('#bikeSourceChooser'));
  await page.click('#bikeTabs [data-tab-id="' + firstId + '"]');
  check('draft. creating another bike preserves the outgoing manual draft',
    await page.isVisible('#chartForm') &&
    await page.inputValue('#chartForm [name="stackMm"]') === '640');
  await page.click('#btnCancelChart');
  await page.click('#bikeTabs [data-tab-id="' + secondId + '"]');
  await page.click('#bikeTabs [data-tab-id="' + firstId + '"]');
  check('draft. explicit Cancel discards only that bike draft',
    await page.isVisible('#bikeSourceChooser'));
  await page.click('#bikeTabs [data-tab-id="' + secondId + '"]');
  check('draft. canceling a different bike does not erase this draft',
    await page.inputValue('#chartName') === 'Unfinished A' &&
    await page.inputValue('#chartForm [name="stackMm"]') === '560.25');
  for (const [name, value] of Object.entries({
    name: 'Saved A', stackMm: '560', reachMm: '385', wheelbaseMm: '1000',
    chainstayMm: '410', bbDropMm: '70',
  })) await page.fill('#chartForm [name="' + name + '"]', value);
  await page.click('#btnSaveChart');
  await page.waitForSelector('#chartForm[hidden]', { state: 'attached' });
  await page.click('#btnEditChart');
  await page.fill('#chartName', 'Unsaved edit');
  await page.fill('#chartForm [name="stackMm"]', '580');
  await page.fill('#chartForm [name="saddleDiagonalMm"]', '700');
  await page.click('#btnSaveChart');
  await page.click('#bikeTabs [data-tab-id="' + firstId + '"]');
  await page.click('#bikeTabs [data-tab-id="' + secondId + '"]');
  check('draft. invalid saved-bike edits and validation feedback survive switching without altering saved geometry',
    await page.isVisible('#chartForm') &&
    await page.inputValue('#chartName') === 'Unsaved edit' &&
    await page.inputValue('#chartForm [name="stackMm"]') === '580' &&
    (await page.textContent('#chartError')).trim() !== '' &&
    await page.evaluate(id => {
      const saved = JSON.parse(localStorage.getItem('esta.tabs.scene.' + id));
      return saved.geometry.stackMm === 560 && saved.geometry.saddleDiagonalMm === null &&
        saved.name === 'Saved A';
    }, secondId));
  await page.click('#btnCancelChart');
  await page.click('#bikeTabs [data-tab-id="' + firstId + '"]');
  await page.click('#bikeTabs [data-tab-id="' + secondId + '"]');
  await page.click('#btnEditChart');
  check('draft. Cancel discards unsaved edits and reopening uses the last saved geometry',
    await page.inputValue('#chartName') === 'Saved A' &&
    await page.inputValue('#chartForm [name="stackMm"]') === '560' &&
    await page.inputValue('#chartForm [name="saddleDiagonalMm"]') === '');
  await page.fill('#chartForm [name="stackMm"]', '580');
  await page.click('#btnSaveChart');
  await page.click('#bikeTabs [data-tab-id="' + firstId + '"]');
  await page.click('#bikeTabs [data-tab-id="' + secondId + '"]');
  check('draft. successful Save commits the edit and removes the unsaved form',
    !await page.isVisible('#chartForm') &&
    await page.evaluate(id => JSON.parse(localStorage.getItem('esta.tabs.scene.' + id)).geometry.stackMm === 580,
      secondId));
}

async function chartAndMigrationWorkflows(page) {
  await clearTabs(page);
  await page.click('#btnNewBike');
  const emptyTabs = await readTabStrip(page);
  const chartId = emptyTabs.find(t => t.active).id;
  await page.click('#btnChooseManual');
  await page.click('#btnCancelChart');
  check('react. manual Cancel returns to same empty bike chooser',
    await page.isVisible('#bikeSourceChooser') &&
    (await readTabStrip(page)).length === emptyTabs.length &&
    (await readTabStrip(page)).find(t => t.active).id === chartId);
  await page.click('#btnChooseManual');
  await page.fill('[name="stackMm"]', '560');
  await page.click('#btnSaveChart');
  check('chart. partial invalid input leaves empty bike unchanged',
    await page.isVisible('#chartError') && await page.evaluate(id =>
      localStorage.getItem('esta.tabs.scene.' + id) === null, chartId));
  const fill = async values => {
    for (const [name, value] of Object.entries(values)) await page.fill('#chartForm [name="' + name + '"]', String(value));
  };
  await fill({ name: 'Manual frame', reachMm: 385, wheelbaseMm: 1000, chainstayMm: 410, bbDropMm: 70 });
  await page.click('#btnSaveChart');
  await page.waitForSelector('#chartSummary:not([hidden])');
  let chart = await exportJSONTo(page, '/tmp/esta-chart-frame.json');
  check('chart. Material submit populates same bike with frame dimensions and absent fit',
    (await readTabStrip(page)).find(t => t.active).id === chartId &&
    (await readTabStrip(page)).length === emptyTabs.length &&
    chart.results.headtubeStackMm === 560 && chart.results.headtubeReachMm === 385 &&
    chart.results.eSTA === null && chart.points.saddle === null && chart.points.bar === null);
  await page.click('#btnCompare');
  await page.waitForFunction(() => window.__estaCompare.active);
  check('chart. frame-only comparison displays dashes for absent saddle and bar fit',
    await page.evaluate(id => {
      const row = document.querySelector('#cmpLegend tr[data-tab-id="' + id + '"]');
      return ['eSTA', 'diagonalMm', 'barStackMm', 'barReachMm'].every(key =>
        row.querySelector('[data-metric="' + key + '"]').textContent.trim() === '—');
    }, chartId));
  await page.click('#bikeTabs [data-tab-id="' + chartId + '"]');
  await page.click('#btnEditChart');
  await fill({ saddleDiagonalMm: 700 });
  await page.click('#btnSaveChart');
  check('chart. optional partial pair rejected without mutating saved chart',
    await page.isVisible('#chartError') && await page.evaluate(id =>
      JSON.parse(localStorage.getItem('esta.tabs.scene.' + id)).geometry.saddleDiagonalMm === null, chartId));
  await fill({ saddleAngleDeg: 76, barStackMm: 620, barReachMm: 475 });
  await page.press('[name="barReachMm"]', 'Enter');
  await page.waitForSelector('#chartForm[hidden]', { state: 'attached' });
  chart = await exportJSONTo(page, '/tmp/esta-chart-fit.json');
  const cal = G.calibration(chart.points.rear, chart.points.front, 1000);
  check('chart. native Enter submits explicit saddle and bar with independent geometry',
    Math.abs(G.distanceMm(chart.points.saddle, chart.points.bb, cal) - 700) < 1e-9 &&
    Math.abs(G.eSTA(chart.points.saddle, chart.points.bb, cal) - 76) < 1e-9 &&
    Math.abs(G.project(chart.points.bar, chart.points.bb, cal).height - 620) < 1e-9 &&
    Math.abs(G.project(chart.points.bar, chart.points.bb, cal).h - 475) < 1e-9);
  check('chart. JSON v7 preserves discriminant and canonical inputs',
    chart.version === 7 && chart.source === 'geometry-chart' && chart.geometry.stackMm === 560);
  const [pngDownload] = await Promise.all([page.waitForEvent('download'), page.click('#btnPng')]);
  await pngDownload.saveAs('/tmp/esta-chart.png');
  const schematic = await page.evaluate(async b64 => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + b64;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width; canvas.height = image.height;
    const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let ink = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 80 || data[i + 1] > 80 || data[i + 2] > 80) ink++;
    }
    return { width: image.width, height: image.height, ink };
  }, fs.readFileSync('/tmp/esta-chart.png').toString('base64'));
  check('chart. exported PNG decodes a drawn schematic, not an empty canvas',
    schematic.width >= 1000 && schematic.height >= 700 && schematic.ink > 1000, JSON.stringify(schematic));
  await page.click('#btnNewBike');
  await page.click('#btnDemo');
  const demoId = (await readTabStrip(page)).find(t => t.active).id;
  await page.click('#btnCompare');
  await page.waitForFunction(() => window.__estaCompare && window.__estaCompare.active);
  await page.selectOption('#cmpRef', demoId);
  const compare = await page.evaluate(() => window.__estaCompare);
  const manual = compare.bikes.find(b => b.id === chartId);
  const demo = compare.bikes.find(b => b.id === demoId);
  check('chart. mixed comparison uses shared BB coordinates and true frame/bar measurements',
    manual && demo && Math.abs(manual.values.headtubeStackMm - demo.values.headtubeStackMm - 20) < 1e-9 &&
    Math.abs(manual.values.headtubeReachMm - demo.values.headtubeReachMm - 5) < 1e-9 &&
    Math.abs(manual.values.barStackMm - demo.values.barStackMm - 10) < 1e-9 &&
    Math.abs(manual.values.barReachMm - demo.values.barReachMm - 5) < 1e-9 &&
    Math.hypot(manual.bb.x - demo.bb.x, manual.bb.y - demo.bb.y) < 1e-9,
    JSON.stringify({ manual, demo }));
  await page.selectOption('#cmpRef', chartId);
  await page.click('#cmp-inc-' + chartId);
  check('chart. mixed inclusion toggle excludes chart and falls back to valid reference',
    await page.evaluate(({ id, fallback }) => {
      const c = window.__estaCompare;
      return !c.bikes.find(b => b.id === id).included && c.refId === fallback;
    }, { id: chartId, fallback: demoId }));
  await page.click('#cmp-inc-' + chartId);
  await page.selectOption('#cmpRef', chartId);
  check('chart. chart can be selected as mixed comparison reference',
    await page.evaluate(id => window.__estaCompare.refId === id, chartId));
  await page.click('#cmpOverlay');
  await page.waitForTimeout(500);
  check('chart. chart schematic is never treated as a photo overlay',
    await page.evaluate(() => window.__estaCompare.photos.wanted === 1));
  await page.click('#bikeTabs [data-tab-id="' + demoId + '"]');
  await page.click('#btnFront');
  const rect = await getRect(page);
  await clickXY(page, rect.x + rect.w * .7, rect.y + rect.h * .5);
  const edited = await exportJSONTo(page, '/tmp/esta-chart-photo-edit.json');
  check('chart. photo markers remain editable after mixed comparison',
    Math.hypot(edited.points.front.x - 1100, edited.points.front.y - 700) > 10);
  const count = (await readTabStrip(page)).length;
  await page.setInputFiles('#importInput', '/tmp/esta-chart-fit.json');
  await page.waitForFunction(n => document.querySelectorAll('#bikeTabs md-primary-tab').length === n + 1, count);
  const importedId = (await readTabStrip(page)).find(t => t.active).id;
  await page.waitForTimeout(600);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#chartSummary:not([hidden])');
  const restored = await exportJSONTo(page, '/tmp/esta-chart-restored.json');
  const records = await idbTabRecords(page);
  check('chart. no-photo JSON import creates new chart and persists through reload without photo blob',
    importedId !== chartId && restored.results.headtubeStackMm === 560 &&
    restored.results.headtubeReachMm === 385 && records.records.some(r => r.id === importedId && !r.hasPhoto));
  await page.click('#btnEditChart');
  await fill({ reachMm: '', effectiveTopTubeMm: 550, seatTubeAngleDeg: 74 });
  await page.click('#btnSaveChart');
  await page.waitForSelector('#chartForm[hidden]', { state: 'attached' });
  const derived = await exportJSONTo(page, '/tmp/esta-chart-derived.json');
  await page.waitForTimeout(600);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#btnEditChart:not([hidden])');
  await page.click('#btnEditChart');
  await fill({ effectiveTopTubeMm: 570 });
  await page.click('#btnSaveChart');
  await page.waitForSelector('#chartForm[hidden]', { state: 'attached' });
  const changed = await exportJSONTo(page, '/tmp/esta-chart-derived-edited.json');
  check('chart. reach stays canonical null after reload; top-tube edit rederives +20 mm reach',
    derived.geometry.reachMm === null && changed.geometry.reachMm === null &&
    Math.abs(changed.results.headtubeReachMm - derived.results.headtubeReachMm - 20) < 1e-9);
}

async function rootStorageAndDecodeWorkflows(page) {
  const rootURL = pathToFileURL(path.join(ROOT, 'index.html')).href;
  await page.goto(rootURL, { waitUntil: 'load' });
  await page.waitForFunction(() => typeof window.__estaStorageWipe === 'function');
  await page.evaluate(() => window.__estaStorageWipe());
  const photo = JSON.parse(fs.readFileSync(DEMO_JSON, 'utf8'));
  const chart = JSON.parse(fs.readFileSync('/tmp/esta-chart-fit.json', 'utf8'));
  const settings = { v: 1, included: ['legacy-photo', 'legacy-chart'], reference: 'legacy-chart',
    overlay: false, opacity: .35, alignMode: 'axle' };
  await page.evaluate(async ({ photo, chart, settings }) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200; canvas.height = 800;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#455a64'; ctx.fillRect(0, 0, 1200, 800);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    const tabs = [
      { id: 'legacy-photo', name: 'Legacy photo <saved>', createdAt: 101, updatedAt: 102 },
      { id: 'legacy-chart', name: 'Legacy chart', createdAt: 201, updatedAt: 202 }
    ];
    localStorage.setItem('esta.tabs.index.v1', JSON.stringify({ v: 1, activeId: tabs[0].id, tabs }));
    localStorage.setItem('esta.tabs.scene.legacy-photo', JSON.stringify(photo));
    localStorage.setItem('esta.tabs.scene.legacy-chart', JSON.stringify(chart));
    localStorage.setItem('esta.tabs.compare.v1', JSON.stringify(settings));
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('esta-photo-tool', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('tabs', { keyPath: 'id' });
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result, tx = db.transaction('tabs', 'readwrite');
        tx.objectStore('tabs').put({ ...tabs[0], name: 'STALE IDB NAME', scene: photo,
          photo: { blob, type: 'image/png', name: 'demo.png', width: 1200, height: 800 } });
        tx.objectStore('tabs').put({ ...tabs[1], scene: chart, photo: null });
        tx.objectStore('tabs').put({ id: 'orphan', name: 'Must not resurrect', createdAt: 1, updatedAt: 1,
          scene: photo, photo: null });
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      };
    });
  }, { photo, chart, settings });
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => document.getElementById('outE').textContent.includes('77.8'));
  const tabs = await readTabStrip(page);
  check('migration. original root URL restores legacy LS IDs/order/names over stale IDB and ignores orphan',
    page.url() === rootURL && tabs.length === 2 && tabs[0].id === 'legacy-photo' &&
    tabs[1].id === 'legacy-chart' && tabs[0].label.includes('Legacy photo <saved>'));
  await page.click('#btnCompare');
  await page.waitForFunction(() => window.__estaCompare.active);
  check('migration. legacy compare settings retain reference, inclusion, opacity and alignment',
    await page.evaluate(() => {
      const c = window.__estaCompare;
      return c.refId === 'legacy-chart' && c.opacity === .35 && c.alignMode === 'axle' &&
        c.bikes.filter(b => b.included).length === 2;
    }));
  await page.click('#bikeTabs [data-tab-id="legacy-photo"]');
  await page.waitForFunction(() => document.getElementById('outE').textContent.includes('77.8'));
  await page.click('#btnFront');
  const r = await getRect(page);
  await clickXY(page, r.x + r.w * .7, r.y + r.h * .7);
  const saved = await exportJSONTo(page, '/tmp/esta-root-edited.json');
  await page.waitForTimeout(650);
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(v => document.getElementById('outE').textContent === v,
    saved.results.eSTA.toFixed(1).replace('-', '\u2212') + '°');
  const schema = await page.evaluate(() => new Promise(resolve => {
    const request = indexedDB.open('esta-photo-tool');
    request.onsuccess = () => {
      const db = request.result, tx = db.transaction('tabs'), store = tx.objectStore('tabs');
      const get = store.get('legacy-photo');
      get.onsuccess = () => {
        resolve({ version: db.version, keyPath: store.keyPath, stores: Array.from(db.objectStoreNames),
          keys: Object.keys(get.result).sort(), sceneVersion: get.result.scene.version });
        db.close();
      };
    };
  }));
  check('migration. root edit/save/reload retains DB version, store/keyPath and persisted record schema',
    schema.version === 1 && schema.keyPath === 'id' && schema.stores.join() === 'tabs' &&
    schema.sceneVersion === 6 && schema.keys.join() === 'createdAt,id,name,photo,scene,updatedAt', JSON.stringify(schema));
  await page.evaluate(() => {
    const original = FileReader.prototype.readAsDataURL;
    FileReader.prototype.readAsDataURL = function (blob) { setTimeout(() => original.call(this, blob), 250); };
    setTimeout(() => { FileReader.prototype.readAsDataURL = original; }, 400);
  });
  await page.setInputFiles('#fileInput', PHOTO);
  await page.click('#bikeTabs [data-tab-id="legacy-chart"]');
  await page.waitForTimeout(800);
  const protectedChart = await exportJSONTo(page, '/tmp/esta-owner-protected.json');
  check('lifecycle. outgoing delayed user decode cannot replace newly active chart',
    protectedChart.source === 'geometry-chart' && protectedChart.results.headtubeReachMm === 385);
  await page.evaluate(() => {
    const OriginalImage = window.Image;
    window.Image = class extends OriginalImage {
      set onload(callback) {
        super.onload = callback ? event => setTimeout(() => callback.call(this, event), 250) : null;
      }
      get onload() { return super.onload; }
    };
    setTimeout(() => { window.Image = OriginalImage; }, 400);
  });
  await page.click('#bikeTabs [data-tab-id="legacy-photo"]');
  await page.click('#btnCompare');
  await page.waitForTimeout(800);
  check('lifecycle. outgoing photo restore cannot install after entering Compare',
    await page.evaluate(() => window.__estaCompare.active &&
      document.querySelector('#bikeTabs [data-tab-id="compare"]').active));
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
  const context = await browser.newContext({ acceptDownloads: true, offline: true });
  const networkAttempts = [];
  context.on('request', request => { if (/^https?:/i.test(request.url())) networkAttempts.push(request.url()); });
  context.on('page', p => p.on('websocket', socket => networkAttempts.push(socket.url())));
  const page = await context.newPage();
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/favicon/i.test(t)) benign.push(t); else consoleErrors.push(t);
  });
  page.on('pageerror', e => pageErrors.push(String((e && e.stack) || e)));

  await page.goto(PAGE_URL, { waitUntil: 'load' });
  await page.waitForSelector('#btnDemo');
  await page.evaluate(() => Promise.all(['md-filled-button', 'md-filter-chip', 'md-switch',
    'md-outlined-text-field', 'md-tabs'].map(name => customElements.whenDefined(name))));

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
  check('c. #outH ~ 664.9 (tol .1)', Math.abs(h0 - 664.9) < 0.1, 'got ' + h0);
  const dTxt0 = await page.textContent('#outD');
  const hTxt0 = await page.textContent('#outH');
  check('c. #outH text equals #outD text exactly (height = diagonal convention)',
    hTxt0 === dTxt0, '#outH="' + hTxt0 + '" #outD="' + dTxt0 + '"');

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
  check('d. #arcOut at 70°: height 664.9 (constant BB radius, diagonal convention)',
    /height 664\.9/.test(arcAfter), arcAfter);
  await page.click('#presets md-filter-chip[data-theta="80"]');
  await page.waitForTimeout(120);
  const pre = await page.evaluate(() => ({
    slider: String(document.getElementById('thetaSlider').value),
    sel: document.querySelector('#presets md-filter-chip[data-theta="80"]').selected }));
  check('d. preset 80 -> slider 80 + chip selected',
    parseFloat(pre.slider) === 80 && pre.sel === true, JSON.stringify(pre));
  const arc80 = await page.textContent('#arcOut');
  check('d. #arcOut at 80° (non-current angle): height 664.9 + height Δ 0.0',
    /height 664\.9/.test(arc80) && /\/ 0\.0 mm$/.test(arc80), arc80);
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
  check('e. height scales x0.95 (tol .2mm)', Math.abs(h9 - 664.9060083951716 * 0.95) < 0.2, 'got ' + h9 + ' want ~631.7');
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
  check('f. json version===6 && tool ok', js.version === 6 && js.tool === 'esta-photo-tool',
    JSON.stringify({ version: js.version, tool: js.tool }));
  check('f. calibration block: wheelbase source, diagonalMm null',
    !!js.calibration && js.calibration.source === 'wheelbase' && js.calibration.diagonalMm === null,
    JSON.stringify(js.calibration));
  check('f. four point objects with numeric x/y',
    ['rear','front','bb','saddle'].every(k => js.points && js.points[k] &&
      Number.isFinite(js.points[k].x) && Number.isFinite(js.points[k].y)),
    JSON.stringify(js.points));
  const r = js.results || {};
  check('f. results ~ demo values',
    Math.abs(r.eSTA - 77.8) <= 0.1 && Math.abs(r.diagonalMm - 664.9) <= 0.1 &&
    Math.abs(r.setbackMm - 140.0) <= 0.1 && Math.abs(r.heightMm - 664.9) <= 0.1,
    JSON.stringify(r));
  check('f. results: heightMm === diagonalMm (height = diagonal convention) + tip ~90.0 / 646.3 (tol .15)',
    r.heightMm === r.diagonalMm && Math.abs(r.tipSetbackMm - 90.0) <= 0.15 &&
    Math.abs(r.tipHeightMm - 646.3) <= 0.15,
    JSON.stringify({ heightMm: r.heightMm, diagonalMm: r.diagonalMm,
      tipSetbackMm: r.tipSetbackMm, tipHeightMm: r.tipHeightMm }));
  // §13.4 (v5): head tube / handlebar points + stack/reach results
  check('f. v5 points: headtube (880,160) + bar (970,90) (tol .5 px)',
    js.points.headtube && js.points.bar &&
    Math.hypot(js.points.headtube.x - 880, js.points.headtube.y - 160) < 0.5 &&
    Math.hypot(js.points.bar.x - 970, js.points.bar.y - 90) < 0.5,
    JSON.stringify({ headtube: js.points.headtube, bar: js.points.bar }));
  check('f. v5 results: headtubeStackMm 540.0 / headtubeReachMm 380.0 / barStackMm 610.0 / barReachMm 470.0 (tol .15)',
    Math.abs(r.headtubeStackMm - 540.0) <= 0.15 && Math.abs(r.headtubeReachMm - 380.0) <= 0.15 &&
    Math.abs(r.barStackMm - 610.0) <= 0.15 && Math.abs(r.barReachMm - 470.0) <= 0.15,
    JSON.stringify({ headtubeStackMm: r.headtubeStackMm, headtubeReachMm: r.headtubeReachMm,
      barStackMm: r.barStackMm, barReachMm: r.barReachMm }));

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

  // ---- (m) INTERACTION FIDELITY: marker drag / arrow nudge / escape / wheel zoom /
  // drag-pan / loupe — closes the plan's manual-verify gaps (Tasks 4-7: "drag them,
  // nudge with arrows; positions stick under zoom/pan", "the px/mm figure updates
  // live"). Runs on the DEMO scene for determinism: image 1200x800, points
  // rear(100,700) front(1100,700) bb(500,700) saddle(360,50), wheelbase 1000,
  // readouts 77.8deg / 664.9 / 140.0 / 664.9 (height = diagonal, §11). The view
  // transform (z, tx, ty) is solved empirically from probe clicks, as in section (i).
  fs.writeFileSync(BLANK_JSON, JSON.stringify({
    version: 1, tool: 'esta-photo-tool', photoName: 'demo', wheelbaseMm: 1000,
    points: { rear: null, front: null, bb: null, saddle: null },
    results: { eSTA: null, diagonalMm: null, setbackMm: null, heightMm: null, rollDeg: null }
  }, null, 2));

  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await page.click('#btnDemo');
  await page.waitForTimeout(200);
  let rectM = await getRect(page);
  const Tm0 = await solveViewTransform(page, rectM, '/tmp/esta-probe-m0.json', 'demo T0');
  check('m. probe-solve residual < 1.5 image px (method sanity)', Tm0.maxResidImgPx < 1.5,
    'residual=' + Tm0.maxResidImgPx.toFixed(4) + ' image px, z=' + Tm0.z.toFixed(5));
  await page.click('#btnDemo');            // restore the full demo scene (view is identical)
  await page.waitForTimeout(200);

  // ---- m1-m3: MARKER DRAG — saddle follows the mouse, readouts track it, drag back restores
  const Em0 = await exportJSONTo(page, '/tmp/esta-m0.json');
  const saddleScreen = { x: Em0.points.saddle.x * Tm0.z + Tm0.tx + rectM.x,
                         y: Em0.points.saddle.y * Tm0.z + Tm0.ty + rectM.y };
  const DIMG = { x: 35, y: 20 };   // drag delta in image px
  const dropAt = { x: saddleScreen.x + DIMG.x * Tm0.z, y: saddleScreen.y + DIMG.y * Tm0.z };
  await page.mouse.move(saddleScreen.x, saddleScreen.y);
  await page.mouse.down();
  await page.mouse.move(saddleScreen.x + DIMG.x * Tm0.z / 3, saddleScreen.y + DIMG.y * Tm0.z / 3);
  await page.mouse.move(saddleScreen.x + DIMG.x * Tm0.z * 2 / 3, saddleScreen.y + DIMG.y * Tm0.z * 2 / 3);
  await page.mouse.move(dropAt.x, dropAt.y);
  await page.mouse.up();
  await page.waitForTimeout(150);
  const Em1 = await exportJSONTo(page, '/tmp/esta-m1.json');
  const wantSaddle = { x: (dropAt.x - rectM.x - Tm0.tx) / Tm0.z,
                       y: (dropAt.y - rectM.y - Tm0.ty) / Tm0.z };
  const dragErr = Math.hypot(Em1.points.saddle.x - wantSaddle.x, Em1.points.saddle.y - wantSaddle.y);
  check('m. drag: saddle follows mouse; exported pt == drop pt mapped through solved transform (tol 1.5 img px)',
    dragErr < 1.5, 'expected (' + wantSaddle.x.toFixed(3) + ',' + wantSaddle.y.toFixed(3) +
    ') got (' + Em1.points.saddle.x.toFixed(3) + ',' + Em1.points.saddle.y.toFixed(3) +
    ') err=' + dragErr.toFixed(4) + ' img px');
  const calM1 = G.calibration(Em1.points.rear, Em1.points.front, Em1.wheelbaseMm);
  const eExp1 = G.eSTA(Em1.points.saddle, Em1.points.bb, calM1);
  const dExp1 = G.distanceMm(Em1.points.saddle, Em1.points.bb, calM1);
  const eShow1 = num(await page.textContent('#outE')), dShow1 = num(await page.textContent('#outD'));
  check('m. drag: #outE/#outD track the move — Node recompute from exported pts within .1deg/.2mm, changed from demo',
    Math.abs(eShow1 - eExp1) < 0.1 && Math.abs(dShow1 - dExp1) < 0.2 &&
    Math.abs(eShow1 - 77.8) > 0.05 && Math.abs(dShow1 - 664.9) > 0.2,
    'displayed ' + eShow1 + 'deg / ' + dShow1 + 'mm; Node-recomputed ' + eExp1.toFixed(3) + 'deg / ' +
    dExp1.toFixed(3) + 'mm; demo baseline 77.8deg / 664.9mm');
  // drag it back to the original screen position
  await page.mouse.move(dropAt.x, dropAt.y);
  await page.mouse.down();
  await page.mouse.move(saddleScreen.x + DIMG.x * Tm0.z * 2 / 3, saddleScreen.y + DIMG.y * Tm0.z * 2 / 3);
  await page.mouse.move(saddleScreen.x + DIMG.x * Tm0.z / 3, saddleScreen.y + DIMG.y * Tm0.z / 3);
  await page.mouse.move(saddleScreen.x, saddleScreen.y);
  await page.mouse.up();
  await page.waitForTimeout(150);
  const Em2 = await exportJSONTo(page, '/tmp/esta-m2.json');
  const back = { e: num(await page.textContent('#outE')), d: num(await page.textContent('#outD')),
                 s: num(await page.textContent('#outS')), h: num(await page.textContent('#outH')) };
  check('m. drag back: readouts return to demo values 77.8/664.9/140.0/664.9 (tol .1)',
    Math.abs(back.e - 77.8) < 0.1 && Math.abs(back.d - 664.9) < 0.1 &&
    Math.abs(back.s - 140.0) < 0.1 && Math.abs(back.h - 664.9) < 0.1 &&
    Math.hypot(Em2.points.saddle.x - 360, Em2.points.saddle.y - 50) < 1.5,
    'eSTA ' + back.e + ' diag ' + back.d + ' setback ' + back.s + ' height ' + back.h +
    ', saddle (' + Em2.points.saddle.x.toFixed(2) + ',' + Em2.points.saddle.y.toFixed(2) + ')');

  // ---- m4-m5: ARROW NUDGE — the marker stays selected after the drag
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(100);
  const Em3 = await exportJSONTo(page, '/tmp/esta-m3.json');
  const n1 = { x: Em3.points.saddle.x - Em2.points.saddle.x, y: Em3.points.saddle.y - Em2.points.saddle.y };
  check('m. nudge: ArrowLeft + ArrowUp move the selected point exactly (-1,-1) img px (tol .01)',
    Math.abs(n1.x + 1) < 0.01 && Math.abs(n1.y + 1) < 0.01,
    'delta (' + n1.x.toFixed(4) + ',' + n1.y.toFixed(4) + ') expected (-1,-1)');
  await page.keyboard.press('Shift+ArrowRight');
  await page.waitForTimeout(100);
  const Em4 = await exportJSONTo(page, '/tmp/esta-m4.json');
  const n2 = { x: Em4.points.saddle.x - Em3.points.saddle.x, y: Em4.points.saddle.y - Em3.points.saddle.y };
  check('m. nudge: Shift+ArrowRight moves the selected point exactly +5 img px in x (tol .01)',
    Math.abs(n2.x - 5) < 0.01 && Math.abs(n2.y) < 0.01,
    'delta (' + n2.x.toFixed(4) + ',' + n2.y.toFixed(4) + ') expected (5,0)');

  // ---- m6: CALIBRATION — px/mm updates live when the rear axle marker moves
  const rearScreen = { x: Em4.points.rear.x * Tm0.z + Tm0.tx + rectM.x,
                       y: Em4.points.rear.y * Tm0.z + Tm0.ty + rectM.y };
  const calBefore = await page.textContent('#calOut');
  await page.mouse.move(rearScreen.x, rearScreen.y);   // click (no drag) selects the rear marker
  await page.mouse.down();
  await page.mouse.up();
  for (let i = 0; i < 8; i++) await page.keyboard.press('Shift+ArrowRight');   // +40 img px
  await page.waitForTimeout(120);
  const Em5 = await exportJSONTo(page, '/tmp/esta-m5.json');
  const calAfter = await page.textContent('#calOut');
  const pxmmExp = Math.hypot(Em5.points.front.x - Em5.points.rear.x,
                             Em5.points.front.y - Em5.points.rear.y) / Em5.wheelbaseMm;
  const pxmmShown = num((calAfter.match(/[\d.]+\s*px\/mm/) || [''])[0]);
  const rearMoved = Em5.points.rear.x - Em4.points.rear.x;
  check('m. calib: #calOut px/mm updates live after rear marker +40 img px (Node recompute tol .001)',
    Math.abs(rearMoved - 40) < 0.01 && Number.isFinite(pxmmShown) &&
    Math.abs(pxmmShown - pxmmExp) < 0.001 && calAfter !== calBefore,
    'rear moved ' + rearMoved.toFixed(3) + ' px; #calOut "' + calBefore + '" -> "' + calAfter +
    '"; expected ' + pxmmExp.toFixed(4) + ' px/mm, shown ' + pxmmShown);

  // ---- m7-m8: STEP CHIP select + ESCAPE cancels the active step
  await page.click('#btnSaddle');
  await page.waitForTimeout(120);
  const chipSel = await page.evaluate(() => ({
    chip: document.getElementById('btnSaddle').selected,
    cursor: getComputedStyle(document.getElementById('canvas')).cursor }));
  check('m. step: #btnSaddle chip selected + canvas cursor crosshair',
    chipSel.chip === true && chipSel.cursor === 'crosshair', JSON.stringify(chipSel));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(120);
  const chipOff = await page.evaluate(() => ({
    chip: document.getElementById('btnSaddle').selected,
    cursor: getComputedStyle(document.getElementById('canvas')).cursor }));
  check('m. escape: #btnSaddle chip deselected + cursor back to grab',
    chipOff.chip === false && chipOff.cursor === 'grab', JSON.stringify(chipOff));

  // ---- m9: canvas-centre click with NO active step places no point
  const Em6 = await exportJSONTo(page, '/tmp/esta-m6.json');
  const centre = { x: rectM.x + rectM.w / 2, y: rectM.y + rectM.h / 2 };
  await clickXY(page, centre.x, centre.y);
  await page.waitForTimeout(120);
  const Em7 = await exportJSONTo(page, '/tmp/esta-m7.json');
  const noPlace = ['rear', 'front', 'bb', 'saddle'].every(k =>
    Em7.points[k] && Em6.points[k] &&
    Math.abs(Em7.points[k].x - Em6.points[k].x) < 0.01 &&
    Math.abs(Em7.points[k].y - Em6.points[k].y) < 0.01);
  check('m. escape: canvas-centre click with no active step places no point (all four unchanged, tol .01)',
    noPlace, 'pre =' + JSON.stringify(Em6.points) + ' post=' + JSON.stringify(Em7.points));

  // ---- m10: #btnRear toggles the active step on then off
  await page.click('#btnRear');
  const tog1 = await page.evaluate(() => document.getElementById('btnRear').selected);
  await page.click('#btnRear');
  const tog2 = await page.evaluate(() => document.getElementById('btnRear').selected);
  check('m. step: #btnRear click toggles active step on, second click off',
    tog1 === true && tog2 === false, 'after 1st click selected=' + tog1 + ', after 2nd selected=' + tog2);

  // ---- m11-m14: WHEEL ZOOM ABOUT CURSOR + positions stick under zoom
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await page.click('#btnDemo');
  await page.waitForTimeout(200);
  rectM = await getRect(page);
  const Tz0 = await solveViewTransform(page, rectM, '/tmp/esta-probe-z0.json', 'pre-zoom');
  await page.click('#btnDemo');            // restore the full demo scene
  await page.waitForTimeout(200);
  const Ez0 = await exportJSONTo(page, '/tmp/esta-z0.json');
  const anchor = { x: rectM.x + rectM.w / 2, y: rectM.y + rectM.h / 2 };   // canvas centre
  await page.mouse.move(anchor.x, anchor.y);
  await page.mouse.wheel(0, -300);         // z -> z*exp(0.3), about the anchor
  await page.waitForTimeout(150);
  const Ez1 = await exportJSONTo(page, '/tmp/esta-z1.json');
  const stick = ['rear', 'front', 'bb', 'saddle'].every(k =>
    Math.abs(Ez1.points[k].x - Ez0.points[k].x) < 0.01 &&
    Math.abs(Ez1.points[k].y - Ez0.points[k].y) < 0.01);
  check('m. wheel: marker image coords unchanged after zoom-in (positions stick under zoom, tol .01)',
    stick, 'pre =' + JSON.stringify(Ez0.points) + ' post=' + JSON.stringify(Ez1.points));
  const Tz1 = await solveViewTransform(page, rectM, '/tmp/esta-probe-z1.json', 'post-zoom-in');
  check('m. wheel: z\' == z*exp(0.3) within 1%',
    Math.abs(Tz1.z / (Tz0.z * Math.exp(0.3)) - 1) < 0.01,
    'z=' + Tz0.z.toFixed(6) + " z'=" + Tz1.z.toFixed(6) + ' expected ' + (Tz0.z * Math.exp(0.3)).toFixed(6));
  const aImg0 = { x: (anchor.x - rectM.x - Tz0.tx) / Tz0.z, y: (anchor.y - rectM.y - Tz0.ty) / Tz0.z };
  const aImg1 = { x: (anchor.x - rectM.x - Tz1.tx) / Tz1.z, y: (anchor.y - rectM.y - Tz1.ty) / Tz1.z };
  check('m. wheel: zoom about cursor — anchor image coord invariant (< 1 px both axes)',
    Math.abs(aImg1.x - aImg0.x) < 1 && Math.abs(aImg1.y - aImg0.y) < 1,
    'anchor image (' + aImg0.x.toFixed(3) + ',' + aImg0.y.toFixed(3) + ') -> (' +
    aImg1.x.toFixed(3) + ',' + aImg1.y.toFixed(3) + ')');
  // round trip: two +300 dispatches (round-tripped by a -300) must return z to the original
  console.log('m. NOTE wheel sequence: +300, -300, +300 at the anchor — two +300 dispatches, net zero');
  await page.mouse.move(anchor.x, anchor.y);
  await page.mouse.wheel(0, 300);          // -> z
  await page.mouse.wheel(0, -300);         // -> z*exp(0.3)
  await page.mouse.wheel(0, 300);          // -> z (second +300 dispatch)
  await page.waitForTimeout(150);
  const Tz2 = await solveViewTransform(page, rectM, '/tmp/esta-probe-z2.json', 'post-round-trip');
  check('m. wheel: deltaY +300 dispatched twice (round-tripped) — z back within 1% of original',
    Math.abs(Tz2.z / Tz0.z - 1) < 0.01,
    'z0=' + Tz0.z.toFixed(6) + ' z_final=' + Tz2.z.toFixed(6) + ' ratio=' + (Tz2.z / Tz0.z).toFixed(6));

  // ---- m15-m17: DRAG-PAN on empty space — markers live in image space
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await page.click('#btnDemo');
  await page.waitForTimeout(200);
  rectM = await getRect(page);
  const Tp0 = await solveViewTransform(page, rectM, '/tmp/esta-probe-p0.json', 'pre-pan');
  await page.click('#btnDemo');            // restore all four demo points
  await page.waitForTimeout(200);
  const Ep0 = await exportJSONTo(page, '/tmp/esta-pan0.json');
  const panStart = { x: rectM.x + rectM.w / 2, y: rectM.y + rectM.h / 2 };   // canvas centre = empty space
  const minDist = Math.min.apply(null, ['rear', 'front', 'bb', 'saddle'].map(k =>
    Math.hypot(Ep0.points[k].x * Tp0.z + Tp0.tx + rectM.x - panStart.x,
               Ep0.points[k].y * Tp0.z + Tp0.ty + rectM.y - panStart.y)));
  check('m. pan: drag starts > 30 screen px from every marker with no active step',
    minDist > 30, 'nearest marker ' + minDist.toFixed(1) + ' screen px from canvas-centre drag start');
  await page.mouse.move(panStart.x, panStart.y);
  await page.mouse.down();
  await page.mouse.move(panStart.x + 40, panStart.y - 23);
  await page.mouse.move(panStart.x + 80, panStart.y - 47);
  await page.mouse.move(panStart.x + 120, panStart.y - 70);
  await page.mouse.up();
  await page.waitForTimeout(150);
  const Ep1 = await exportJSONTo(page, '/tmp/esta-pan1.json');
  const panPts = ['rear', 'front', 'bb', 'saddle'].every(k =>
    Math.abs(Ep1.points[k].x - Ep0.points[k].x) < 0.01 &&
    Math.abs(Ep1.points[k].y - Ep0.points[k].y) < 0.01);
  check('m. pan: all four image-space point coords unchanged vs pre-pan export (tol .01) — markers live in image space',
    panPts, 'pre =' + JSON.stringify(Ep0.points) + ' post=' + JSON.stringify(Ep1.points));
  const Tp1 = await solveViewTransform(page, rectM, '/tmp/esta-probe-p1.json', 'post-pan');
  check('m. pan: solved tx/ty each shift by exactly the pan delta (+120,-70) (tol 1.5 px), z unchanged (tol .1%)',
    Math.abs((Tp1.tx - Tp0.tx) - 120) < 1.5 && Math.abs((Tp1.ty - Tp0.ty) + 70) < 1.5 &&
    Math.abs(Tp1.z / Tp0.z - 1) < 0.001,
    'dtx=' + (Tp1.tx - Tp0.tx).toFixed(3) + ' (want 120), dty=' + (Tp1.ty - Tp0.ty).toFixed(3) +
    ' (want -70), z ratio=' + (Tp1.z / Tp0.z).toFixed(6));

  // ---- m18-m19: LOUPE inset follows the cursor, drawn only while a step is active
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await page.click('#btnDemo');
  await page.waitForTimeout(200);
  rectM = await getRect(page);
  await page.click('#btnRear');            // active step -> loupe follows the cursor
  const lp1 = { x: rectM.x + rectM.w * 0.35, y: rectM.y + rectM.h * 0.35 };
  const lp2 = { x: rectM.x + rectM.w * 0.75, y: rectM.y + rectM.h * 0.75 };
  await page.mouse.move(lp1.x, lp1.y);
  await page.waitForTimeout(120);
  const lh1 = await canvasHash(page);
  await page.mouse.move(lp2.x, lp2.y);
  await page.waitForTimeout(120);
  const lh2 = await canvasHash(page);
  check('m. loupe: canvas hash differs between two cursor positions while a step is active',
    lh1 !== lh2, 'hash@P1=' + lh1 + ' hash@P2=' + lh2);
  await page.click('#btnRear');            // toggle the step off -> no loupe
  await page.waitForTimeout(150);
  await page.mouse.move(lp1.x, lp1.y);     // same position, no active step
  await page.waitForTimeout(120);
  const lh3 = await canvasHash(page);
  check('m. loupe: hash at same position differs with vs without an active step (inset only while a step is active)',
    lh3 !== lh1, 'with step=' + lh1 + ' without step=' + lh3);

  // ---- (n) WARNING PATHS — plan §5 Task 7 ("setback < 20 -> saddle forward
  // of BB?") and Task 9 ("warn if photoName differs from the loaded photo"),
  // the only plan-specified branches never yet executed in a browser.
  // Deterministic Demo scene: image 1200x800, 1 px = 1 mm, saddle (360,50),
  // BB (500,700), wheelbase 1000. BLANK_JSON is written by section (m).
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await page.click('#btnDemo');
  await page.waitForTimeout(200);
  const rectN = await getRect(page);
  const Tn = await solveViewTransform(page, rectN, '/tmp/esta-probe-n0.json', 'demo (n)');
  await page.click('#btnDemo');            // restore the full demo scene (view is identical)
  await page.waitForTimeout(200);
  const N0 = await exportJSONTo(page, N_DEMO_JSON);

  // ---- n1-n2: SETBACK WARNING — drag the saddle forward to image x=490:
  // setback -> ~10 mm (< 20 fires the warning) while height stays ~650 mm, so
  // eSTA = atan2(650,10) ~ 89.1 deg stays inside the 60-90 band and
  // "check points" must NOT fire.
  const saddleN = { x: N0.points.saddle.x * Tn.z + Tn.tx + rectN.x,
                    y: N0.points.saddle.y * Tn.z + Tn.ty + rectN.y };
  const fwdN = { x: 490 * Tn.z + Tn.tx + rectN.x, y: 50 * Tn.z + Tn.ty + rectN.y };
  await page.mouse.move(saddleN.x, saddleN.y);
  await page.mouse.down();
  await page.mouse.move(saddleN.x + (fwdN.x - saddleN.x) / 3, saddleN.y + (fwdN.y - saddleN.y) / 3);
  await page.mouse.move(saddleN.x + (fwdN.x - saddleN.x) * 2 / 3, saddleN.y + (fwdN.y - saddleN.y) * 2 / 3);
  await page.mouse.move(fwdN.x, fwdN.y);
  await page.mouse.up();
  await page.waitForTimeout(150);
  const Nfwd = await exportJSONTo(page, '/tmp/esta-n-fwd.json');
  check('n. drag: saddle lands at image (490,50) tol 1.5 img px',
    Math.abs(Nfwd.points.saddle.x - 490) < 1.5 && Math.abs(Nfwd.points.saddle.y - 50) < 1.5,
    'saddle (' + Nfwd.points.saddle.x.toFixed(2) + ',' + Nfwd.points.saddle.y.toFixed(2) + ')');
  const fwdLive = await page.evaluate(() => ({
    e: document.getElementById('outE').textContent,
    s: document.getElementById('outS').textContent,
    warn: document.getElementById('warn').textContent }));
  check('n. setback < 20 fires "saddle forward of BB?" and NOT "check points" (eSTA ~89.1, in 60-90 band)',
    num(fwdLive.s) > 0 && num(fwdLive.s) < 20 &&
    /saddle forward of BB\?/.test(fwdLive.warn) && !/check points/.test(fwdLive.warn) &&
    Math.abs(num(fwdLive.e) - 89.1) < 0.3,
    'setback=' + fwdLive.s + ' eSTA=' + fwdLive.e + ' warn="' + fwdLive.warn + '"');

  // drag back to (360,50): the warning clears and the demo readouts return
  await page.mouse.move(fwdN.x, fwdN.y);
  await page.mouse.down();
  await page.mouse.move(saddleN.x + (fwdN.x - saddleN.x) * 2 / 3, saddleN.y + (fwdN.y - saddleN.y) * 2 / 3);
  await page.mouse.move(saddleN.x + (fwdN.x - saddleN.x) / 3, saddleN.y + (fwdN.y - saddleN.y) / 3);
  await page.mouse.move(saddleN.x, saddleN.y);
  await page.mouse.up();
  await page.waitForTimeout(150);
  const Nback = await exportJSONTo(page, '/tmp/esta-n-back.json');
  const backN = { e: num(await page.textContent('#outE')), d: num(await page.textContent('#outD')),
                  s: num(await page.textContent('#outS')), h: num(await page.textContent('#outH')),
                  warn: await page.textContent('#warn') };
  check('n. drag back to (360,50): #warn empty + readouts back to 77.8/664.9/140.0/664.9 (tol .1)',
    backN.warn === '' &&
    Math.abs(backN.e - 77.8) < 0.1 && Math.abs(backN.d - 664.9) < 0.1 &&
    Math.abs(backN.s - 140.0) < 0.1 && Math.abs(backN.h - 664.9) < 0.1 &&
    Math.hypot(Nback.points.saddle.x - 360, Nback.points.saddle.y - 50) < 1.5,
    'warn="' + backN.warn + '" e ' + backN.e + ' d ' + backN.d + ' s ' + backN.s + ' h ' + backN.h +
    ', saddle (' + Nback.points.saddle.x.toFixed(2) + ',' + Nback.points.saddle.y.toFixed(2) + ')');

  // ---- n3-n5: IMPORT photoName MISMATCH (Task 9) — demo JSON with photoName
  // rewritten to "someOtherBike"; import must restore the points/results AND
  // warn that the JSON's photo differs from the loaded one; re-importing the
  // unmodified JSON must clear the mismatch text.
  fs.writeFileSync(MISMATCH_JSON, JSON.stringify(
    Object.assign({}, N0, { photoName: 'someOtherBike' }), null, 2));
  await page.setInputFiles('#importInput', MISMATCH_JSON);
  await page.waitForTimeout(250);
  const mism = await page.evaluate(() => ({
    e: document.getElementById('outE').textContent,
    d: document.getElementById('outD').textContent,
    s: document.getElementById('outS').textContent,
    h: document.getElementById('outH').textContent,
    warn: document.getElementById('warn').textContent }));
  check('n. import photoName mismatch: #warn contains "but the loaded photo is"',
    /but the loaded photo is/.test(mism.warn) && /someOtherBike/.test(mism.warn),
    'warn="' + mism.warn + '"');
  check('n. mismatch import: readouts still match the imported results (tol .05)',
    Math.abs(num(mism.e) - N0.results.eSTA) < 0.05 &&
    Math.abs(num(mism.d) - N0.results.diagonalMm) < 0.05 &&
    Math.abs(num(mism.s) - N0.results.setbackMm) < 0.05 &&
    Math.abs(num(mism.h) - N0.results.heightMm) < 0.05,
    JSON.stringify(mism) + ' vs ' + JSON.stringify(N0.results));
  await page.setInputFiles('#importInput', N_DEMO_JSON);
  await page.waitForTimeout(250);
  const cleanWarn = await page.textContent('#warn');
  check('n. re-import unmodified demo JSON: mismatch text gone ("Imported demo" remains)',
    !/but the loaded photo is/.test(cleanWarn) && /Imported demo/.test(cleanWarn),
    'warn="' + cleanWarn + '"');

  // ---- (p) ROUND-2: saddle-diagonal calibration mode (§8.1)
  // Deterministic demo scene: 1000 px axle line = 1000 mm; saddle diagonal
  // |S-BB| = 664.906 px. Diagonal mode with 664.9 mm entered => pxPerMm ~1.000.
  async function setNumberField(page, id, val) {
    await page.evaluate(([fid, v]) => {
      const f = document.getElementById(fid);
      f.value = v;
      f.dispatchEvent(new Event('input', { bubbles: true }));
    }, [id, val]);
    await page.waitForTimeout(120);
  }
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await page.click('#btnDemo');
  await page.waitForTimeout(200);

  // p1: layout — wheelbase input moved into the Calibration panel; scale chips exist
  const layoutP = await page.evaluate(() => ({
    inSidebar: document.getElementById('sidebar').contains(document.getElementById('wheelbaseInput')),
    inToolbar: document.getElementById('toolbar').contains(document.getElementById('wheelbaseInput')),
    wbTag: document.getElementById('wheelbaseInput').tagName.toLowerCase(),
    wbType: document.getElementById('wheelbaseInput').type,
    diagPlaceholder: document.getElementById('diagonalInput').placeholder,
    wbChip: document.getElementById('btnScaleWheelbase').selected,
    diagChip: document.getElementById('btnScaleDiagonal').selected }));
  check('p. #wheelbaseInput lives in the sidebar Calibration panel (md-outlined-text-field, number)',
    layoutP.inSidebar && !layoutP.inToolbar && layoutP.wbTag === 'md-outlined-text-field' &&
    layoutP.wbType === 'number', JSON.stringify(layoutP));
  check('p. scale chips present, Wheelbase selected by default, diagonal placeholder set',
    layoutP.wbChip === true && layoutP.diagChip === false && layoutP.diagPlaceholder === 'e.g. 650',
    JSON.stringify(layoutP));

  // p2: demo self-check now exercises BOTH modes (wheelbase cross-check in diagonal mode)
  const checkOutP = await page.textContent('#checkOut');
  check('p. demo #checkOut has three PASS incl. diagonal-mode wheelbase 1000.0 line, no FAIL',
    (checkOutP.match(/PASS/g) || []).length >= 3 && !/FAIL/.test(checkOutP) &&
    /wheelbase reads 1000\.0 mm/.test(checkOutP), checkOutP);

  // p3: switch to diagonal mode, enter the fixture diagonal 664.9
  const eWBDisplay = await page.textContent('#outE');   // wheelbase-mode eSTA display (pre-toggle)
  await page.click('#btnScaleDiagonal');
  await setNumberField(page, 'diagonalInput', '664.9');
  const diagLive = await page.evaluate(() => ({
    cal: document.getElementById('calOut').textContent,
    e: document.getElementById('outE').textContent,
    d: document.getElementById('outD').textContent,
    s: document.getElementById('outS').textContent,
    h: document.getElementById('outH').textContent,
    cc: document.getElementById('crossCheck').textContent,
    ccAmber: document.getElementById('crossCheck').classList.contains('amber'),
    warn: document.getElementById('warn').textContent,
    diagChip: document.getElementById('btnScaleDiagonal').selected,
    wbChip: document.getElementById('btnScaleWheelbase').selected }));
  check('p. diagonal mode: chips swapped (diagonal selected)',
    diagLive.diagChip === true && diagLive.wbChip === false, JSON.stringify(diagLive));
  const pxmmP = num((diagLive.cal.match(/[\d.]+(?=\s*px\/mm)/) || [''])[0]);
  check('p. diagonal mode: pxPerMm 1.0 (tol .001) in #calOut',
    Math.abs(pxmmP - 1.0) < 0.001, '#calOut="' + diagLive.cal + '" pxmm=' + pxmmP);
  check('p. diagonal mode: readouts diagonal 664.9 / setback 140.0 / height 664.9 (tol .1)',
    Math.abs(num(diagLive.d) - 664.9) < 0.1 && Math.abs(num(diagLive.s) - 140.0) < 0.1 &&
    Math.abs(num(diagLive.h) - 664.9) < 0.1, JSON.stringify(diagLive));
  const wbCC = num(diagLive.cc);
  check('p. diagonal mode: #crossCheck wheelbase reads 1000.0 mm +/-0.1, not amber',
    /wheelbase reads 1000\.0 mm/.test(diagLive.cc) && Math.abs(wbCC - 1000.0) < 0.1 &&
    diagLive.ccAmber === false, '#crossCheck="' + diagLive.cc + '"');
  check('p. diagonal mode: #warn clean', !BAD_WARN.test(diagLive.warn), 'warn="' + diagLive.warn + '"');

  // p4: scale-invariance — eSTA identical under both modes; toggling back restores mm readouts.
  // #outE renders at 1 dp, so assert the displayed value is byte-identical across modes
  // (and numerically equal within display precision, .05 + rounding slack).
  const eWheelP = 77.84505830277777;
  check('p. scale-invariance: eSTA display identical in diagonal vs wheelbase mode',
    diagLive.e === eWBDisplay, 'diagonal="' + diagLive.e + '" wheelbase="' + eWBDisplay + '"');
  check('p. scale-invariance: eSTA in diagonal mode == wheelbase-mode eSTA (tol .06deg)',
    Math.abs(num(diagLive.e) - eWheelP) < 0.06, 'eSTA=' + diagLive.e);
  await page.click('#btnScaleWheelbase');
  await page.waitForTimeout(120);
  const backWB = await page.evaluate(() => ({
    e: document.getElementById('outE').textContent,
    d: document.getElementById('outD').textContent,
    cc: document.getElementById('crossCheck').textContent }));
  check('p. toggle back to Wheelbase: readouts 77.85 / 664.9 restored, cross-check now diagonal reads ~664.9',
    Math.abs(num(backWB.e) - eWheelP) < 0.06 && Math.abs(num(backWB.d) - 664.9) < 0.1 &&
    /diagonal reads 664\.9 mm/.test(backWB.cc), JSON.stringify(backWB));

  // p5: amber cross-check — deliberately wrong diagonal 600 (delta ~9.8% > 2%)
  await page.click('#btnScaleDiagonal');
  await setNumberField(page, 'diagonalInput', '600');
  const amberP = await page.evaluate(() => ({
    cc: document.getElementById('crossCheck').textContent,
    ccAmber: document.getElementById('crossCheck').classList.contains('amber') }));
  const amberCC = num(amberP.cc);
  check('p. wrong diagonal 600: #crossCheck amber + wheelbase reads ~902.4 mm',
    amberP.ccAmber === true && /wheelbase reads 9\d\d\.\d mm/.test(amberP.cc) &&
    Math.abs(amberCC - 902.4) < 0.5, '#crossCheck="' + amberP.cc + '"');
  await setNumberField(page, 'diagonalInput', '664.9');   // restore

  // p6: JSON export in diagonal mode carries the calibration block
  const jsp = await exportJSONTo(page, '/tmp/esta-diag-export.json');
  check('p. export v6: calibration {source:"diagonal", diagonalMm:664.9}, wheelbaseMm kept',
    jsp.version === 6 && !!jsp.calibration && jsp.calibration.source === 'diagonal' &&
    jsp.calibration.diagonalMm === 664.9 && jsp.wheelbaseMm === 1000,
    JSON.stringify({ version: jsp.version, calibration: jsp.calibration, wheelbaseMm: jsp.wheelbaseMm }));

  // p7: import a v1 JSON (no calibration block) -> wheelbase mode, readouts restored.
  // Pre-v4 fixture: heightMm 650.0 is the old vertical convention — the UI recomputes
  // displays from the points (664.9), so never compare #outH against the file's heightMm.
  const V1_JSON = '/tmp/esta-v1.json';
  fs.writeFileSync(V1_JSON, JSON.stringify({
    version: 1, tool: 'esta-photo-tool', photoName: 'demo', wheelbaseMm: 1000,
    points: jsp.points,
    results: { eSTA: 77.8, diagonalMm: 664.9, setbackMm: 140.0, heightMm: 650.0, rollDeg: 0.0 }
  }, null, 2));
  await page.setInputFiles('#importInput', V1_JSON);
  await page.waitForTimeout(250);
  const v1Imp = await page.evaluate(() => ({
    e: document.getElementById('outE').textContent,
    d: document.getElementById('outD').textContent,
    s: document.getElementById('outS').textContent,
    h: document.getElementById('outH').textContent,
    warn: document.getElementById('warn').textContent,
    wbChip: document.getElementById('btnScaleWheelbase').selected,
    diagVal: document.getElementById('diagonalInput').value }));
  check('p. v1 import (no calibration block): readouts restored (height recomputed 664.9), Wheelbase mode, diagonal input cleared',
    Math.abs(num(v1Imp.e) - 77.8) < 0.05 && Math.abs(num(v1Imp.d) - 664.9) < 0.05 &&
    Math.abs(num(v1Imp.s) - 140.0) < 0.05 && Math.abs(num(v1Imp.h) - 664.9) < 0.05 &&
    v1Imp.wbChip === true && v1Imp.diagVal === '' && !/failed|invalid/i.test(v1Imp.warn),
    JSON.stringify(v1Imp));

  // p8: import the diagonal-mode export (current schema) -> diagonal mode + value restored
  await page.setInputFiles('#importInput', '/tmp/esta-diag-export.json');
  await page.waitForTimeout(250);
  const v2Imp = await page.evaluate(() => ({
    diagChip: document.getElementById('btnScaleDiagonal').selected,
    diagVal: document.getElementById('diagonalInput').value,
    d: document.getElementById('outD').textContent,
    warn: document.getElementById('warn').textContent }));
  check('p. diagonal-mode import: diagonal chip selected, value 664.9 restored, readouts match',
    v2Imp.diagChip === true && v2Imp.diagVal === '664.9' && Math.abs(num(v2Imp.d) - 664.9) < 0.05 &&
    !/failed|invalid/i.test(v2Imp.warn), JSON.stringify(v2Imp));

  // ---- (q) ROUND-2: vendored Roboto fonts (§8.2)
  const fontQ = await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) { try { await document.fonts.ready; } catch (e) { /* ignore */ } }
    const host = document.getElementById('btnPng');
    const mdFF = host ? getComputedStyle(host).fontFamily : '';
    const shadowInput = document.querySelector('#wheelbaseInput') &&
      document.querySelector('#wheelbaseInput').shadowRoot &&
      document.querySelector('#wheelbaseInput').shadowRoot.querySelector('input');
    const shadowFF = shadowInput ? getComputedStyle(shadowInput).fontFamily : null;
    return {
      robotoLoaded: document.fonts ? document.fonts.check('16px Roboto') : null,
      mdFF, shadowFF,
      bodyFF: getComputedStyle(document.body).fontFamily };
  });
  check('q. document.fonts.check(\'16px Roboto\') is true', fontQ.robotoLoaded === true,
    JSON.stringify(fontQ));
  check('q. rendered md-* computed font-family starts with Roboto',
    /^["\']?Roboto["\']?,/.test(fontQ.mdFF), 'md-* font-family="' + fontQ.mdFF + '"');
  check('q. md-outlined-text-field shadow input also Roboto',
    !!fontQ.shadowFF && /^["\']?Roboto["\']?,/.test(fontQ.shadowFF),
    'shadow input font-family="' + fontQ.shadowFF + '"');

  // ---- (r) ROUND-3: saddle tip marker + BB vertical plane (§9)
  // Deterministic demo scene: BB (500,700), 1 px = 1 mm; tip fixture (410,60)
  // -> tip setback 90.0 mm, tip height 646.3 mm (straight-line BB distance, §11).
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await page.click('#btnDemo');
  await page.waitForTimeout(200);

  // r1: demo tip readouts + optional-tip UI
  const tipR1 = await page.evaluate(() => ({
    s: document.getElementById('outTipS').textContent,
    unit: document.getElementById('outTipSUnit').textContent,
    h: document.getElementById('outTipH').textContent,
    row: document.getElementById('tipRow').textContent,
    chipTag: document.getElementById('btnTip').tagName.toLowerCase(),
    selChips: ['btnRear', 'btnFront', 'btnBB', 'btnSaddle', 'btnTip']
      .filter(id => document.getElementById(id).selected) }));
  check('r. #btnTip is an md-filter-chip; demo tip setback ~90.0 / height ~646.3 (tol .1)',
    tipR1.chipTag === 'md-filter-chip' && tipR1.unit === 'mm' &&
    Math.abs(num(tipR1.s) - 90.0) < 0.1 && Math.abs(num(tipR1.h) - 646.3) < 0.1,
    JSON.stringify(tipR1));
  check('r. demo: no step chip left selected after the flow (tip optional)',
    tipR1.selChips.length === 0, JSON.stringify(tipR1.selChips));

  // r2: BB vertical line rendered — probe canvas pixels at the expected px column.
  // The demo is level, so the calibrated up vector is image-vertical and the line
  // runs through image x=500 (the BB). Probe 8 rows (4 above + 4 below the BB,
  // clear of markers/labels/ground) for steel-blue pixels; a control column
  // 60 mm to the right must stay clean, proving we detect the line itself.
  const rectR = await getRect(page);
  const Tr = await solveViewTransform(page, rectR, '/tmp/esta-probe-r0.json', 'demo (r)');
  await page.click('#btnDemo');            // restore the full demo scene (view is identical)
  await page.waitForTimeout(200);
  const probeColumn = (imgX) => page.evaluate((args) => {
    const c = document.getElementById('canvas');
    const ctx = c.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    let hits = 0;
    for (const sy of args.rows) {
      let hit = false;
      for (let dx = -3; dx <= 3 && !hit; dx++) {
        const d = ctx.getImageData(Math.round((args.sx + dx) * dpr), Math.round(sy * dpr), 1, 1).data;
        if (d[2] - d[0] > 30 && d[2] - d[1] > 10 && d[2] > 120) hit = true;  // steel-blue-ish
      }
      if (hit) hits++;
    }
    return hits;
  }, { sx: imgX * Tr.z + Tr.tx, rows: [460, 500, 540, 600, 755, 765, 775, 785].map(y => y * Tr.z + Tr.ty) });
  const lineHits = await probeColumn(500);
  const ctrlHits = await probeColumn(560);
  check('r. BB vertical line rendered through image x=500 (>=4/8 dash rows steel-blue, control column clean)',
    lineHits >= 4 && ctrlHits <= 1, 'line ' + lineHits + '/8 rows, control ' + ctrlHits + '/8 rows');

  // r3: dragging the tip updates the readout live; a tip ahead of the BB shows "ahead"
  async function dragTipTo(imgX, imgY) {
    const cur = await exportJSONTo(page, '/tmp/esta-r-cursor.json');
    const sx = cur.points.tip.x * Tr.z + Tr.tx + rectR.x;
    const sy = cur.points.tip.y * Tr.z + Tr.ty + rectR.y;
    const tx2 = imgX * Tr.z + Tr.tx + rectR.x, ty2 = imgY * Tr.z + Tr.ty + rectR.y;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx + (tx2 - sx) / 3, sy + (ty2 - sy) / 3);
    await page.mouse.move(sx + (tx2 - sx) * 2 / 3, sy + (ty2 - sy) * 2 / 3);
    await page.mouse.move(tx2, ty2);
    await page.mouse.up();
    await page.waitForTimeout(150);
    return exportJSONTo(page, '/tmp/esta-r-drag.json');
  }
  const readTip = () => page.evaluate(() => ({
    s: document.getElementById('outTipS').textContent,
    unit: document.getElementById('outTipSUnit').textContent,
    row: document.getElementById('tipRow').textContent,
    h: document.getElementById('outTipH').textContent }));
  const Er2 = await dragTipTo(300, 60);
  const tipBack = await readTip();
  check('r. drag tip -> (300,60): readout updates live to setback 200.0 / height 670.5 (tol .15)',
    Math.abs(Er2.points.tip.x - 300) < 1.5 && Math.abs(Er2.points.tip.y - 60) < 1.5 &&
    Math.abs(num(tipBack.s) - 200.0) < 0.15 && tipBack.unit === 'mm' &&
    Math.abs(num(tipBack.h) - 670.5) < 0.15,
    JSON.stringify({ tip: Er2.points.tip, readout: tipBack }));
  const Er3 = await dragTipTo(550, 60);   // 50 mm FORWARD of the BB vertical plane
  const tipAhead = await readTip();
  check('r. tip ahead of the BB vertical plane: renders "50.0 mm ahead" (magnitude, no minus sign) (tol .15)',
    Math.abs(Er3.points.tip.x - 550) < 1.5 && Math.abs(num(tipAhead.s) - 50.0) < 0.15 &&
    tipAhead.unit === 'mm ahead' && /ahead/.test(tipAhead.row) &&
    !/[\u2212-]/.test(tipAhead.s) && Math.abs(num(tipAhead.h) - 642.0) < 0.15,
    JSON.stringify({ tip: Er3.points.tip, readout: tipAhead }));
  const Er4 = await dragTipTo(410, 60);   // restore the demo fixture position
  const tipRestored = await readTip();
  check('r. drag tip back to (410,60): readouts 90.0 / 646.3 restored (tol .15)',
    Math.abs(Er4.points.tip.x - 410) < 1.5 && Math.abs(Er4.points.tip.y - 60) < 1.5 &&
    Math.abs(num(tipRestored.s) - 90.0) < 0.15 && tipRestored.unit === 'mm' &&
    Math.abs(num(tipRestored.h) - 646.3) < 0.15,
    JSON.stringify({ tip: Er4.points.tip, readout: tipRestored }));

  // r4: JSON (v6) round-trip carries points.tip + results.tipSetbackMm/tipHeightMm
  const jr = await exportJSONTo(page, '/tmp/esta-r-roundtrip.json');
  check('r. export: version 6, points.tip (410,60 tol 1.5), results.tipSetbackMm ~90.0 / tipHeightMm ~646.3 (tol .15)',
    jr.version === 6 && jr.points.tip && Number.isFinite(jr.points.tip.x) &&
    Math.abs(jr.points.tip.x - 410) < 1.5 && Math.abs(jr.points.tip.y - 60) < 1.5 &&
    Math.abs(jr.results.tipSetbackMm - 90.0) < 0.15 &&
    Math.abs(jr.results.tipHeightMm - 646.3) < 0.15,
    JSON.stringify({ version: jr.version, tip: jr.points.tip,
      tipSetbackMm: jr.results.tipSetbackMm, tipHeightMm: jr.results.tipHeightMm }));
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await page.click('#btnDemo');
  await page.waitForTimeout(200);
  await page.setInputFiles('#importInput', '/tmp/esta-r-roundtrip.json');
  await page.waitForTimeout(250);
  const rtR = await readTip();
  const rtE = num(await page.textContent('#outE'));
  const rtWarn = await page.textContent('#warn');
  check('r. v6 import round-trip: tip readouts 90.0/646.3 restored (tol .05), eSTA intact, warn clean',
    Math.abs(num(rtR.s) - 90.0) < 0.05 && Math.abs(num(rtR.h) - 646.3) < 0.05 &&
    Math.abs(rtE - 77.8) < 0.05 && !BAD_WARN.test(rtWarn),
    JSON.stringify({ tip: rtR, e: rtE, warn: rtWarn }));

  // r5: version-2 and version-1 JSONs (no tip, no tip results) still import
  // (deep-copy points: jr keeps its tip for the v3 fixture below)
  const V2R = Object.assign({}, jr, { version: 2, points: Object.assign({}, jr.points) });
  delete V2R.points.tip;
  V2R.results = Object.assign({}, jr.results);
  delete V2R.results.tipSetbackMm;
  delete V2R.results.tipHeightMm;
  fs.writeFileSync('/tmp/esta-r-v2.json', JSON.stringify(V2R, null, 2));
  await page.setInputFiles('#importInput', '/tmp/esta-r-v2.json');
  await page.waitForTimeout(250);
  const v2R = await readTip();
  const v2E = num(await page.textContent('#outE'));
  const v2Warn = await page.textContent('#warn');
  check('r. v2 import (no tip fields): readouts restored, tip back to em-dash, no failure text',
    Math.abs(v2E - 77.8) < 0.05 && v2R.s === '\u2014' && v2R.unit === 'mm' &&
    !/failed|invalid/i.test(v2Warn), JSON.stringify({ e: v2E, tip: v2R, warn: v2Warn }));
  const V1R = Object.assign({}, V2R, { version: 1 });
  delete V1R.calibration;
  fs.writeFileSync('/tmp/esta-r-v1.json', JSON.stringify(V1R, null, 2));
  await page.setInputFiles('#importInput', '/tmp/esta-r-v1.json');
  await page.waitForTimeout(250);
  const v1R = await readTip();
  const v1E = num(await page.textContent('#outE'));
  const v1Warn = await page.textContent('#warn');
  check('r. v1 import (no calibration/tip): readouts restored, tip back to em-dash, no failure text',
    Math.abs(v1E - 77.8) < 0.05 && v1R.s === '\u2014' && v1R.unit === 'mm' &&
    !/failed|invalid/i.test(v1Warn), JSON.stringify({ e: v1E, tip: v1R, warn: v1Warn }));

  // r6: a pre-v4 (v3) file carrying the OLD vertical-height numbers still imports;
  // the UI recomputes all displays from the restored points (664.9 / 646.3) — do
  // NOT compare the readouts against the file's stale heightMm / tipHeightMm.
  const V3OLD = Object.assign({}, jr, { version: 3 });
  V3OLD.results = Object.assign({}, jr.results, { heightMm: 650.0, tipHeightMm: 640.0 });
  fs.writeFileSync('/tmp/esta-r-v3old.json', JSON.stringify(V3OLD, null, 2));
  await page.setInputFiles('#importInput', '/tmp/esta-r-v3old.json');
  await page.waitForTimeout(250);
  const v3R = await readTip();
  const v3H = num(await page.textContent('#outH'));
  const v3Warn = await page.textContent('#warn');
  check('r. pre-v4 (v3, old height numbers) import: displays recomputed from points (#outH 664.9, tip 646.3), no failure text',
    Math.abs(v3H - 664.9) < 0.05 && Math.abs(num(v3R.h) - 646.3) < 0.05 &&
    Math.abs(num(v3R.s) - 90.0) < 0.05 && !/failed|invalid/i.test(v3Warn),
    JSON.stringify({ h: v3H, tip: v3R, warn: v3Warn }));

  // ---- (s) ROUND-4: ghost saddle at the target eSTA (§10)
  // Deterministic demo fixture: BB (500,700), 1 px = 1 mm; saddle (360,50),
  // tip (410,60); R = 664.906; fixed tip offset px (+50, +10). At θ=80 the
  // ghost 80 mm point is (384.54, 45.20) → setback 115.46 and the ghost tip is
  // (434.54, 55.20) → setback 65.46, Δ both −24.54. At θ=74 the setbacks are
  // 183.27 / 133.27, Δ both +43.27.
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await page.click('#btnDemo');
  await page.waitForTimeout(200);
  await setSlider(page, 80);
  await page.waitForTimeout(150);
  const readGhost = () => page.evaluate(() => {
    const raw = document.getElementById('ghostOut').textContent;
    const norm = raw.replace(/\u2212/g, '-');
    const t = /Ghost tip setback:\s*([+-]?[\d.]+)\s*\u2192\s*([+-]?[\d.]+)\s*mm\s*\(\u0394\s*([+-]?[\d.]+)\)/.exec(norm);
    const s = /Ghost 80 mm setback:\s*([+-]?[\d.]+)\s*\u2192\s*([+-]?[\d.]+)\s*mm\s*\(\u0394\s*([+-]?[\d.]+)\)/.exec(norm);
    return { raw,
      tip: t ? [parseFloat(t[1]), parseFloat(t[2]), parseFloat(t[3])] : null,
      s80: s ? [parseFloat(s[1]), parseFloat(s[2]), parseFloat(s[3])] : null,
      hook: window.__estaGhost || null,
      protractorOn: document.getElementById('btnProtractor').selected };
  });
  const near = (a, b, tol) => Number.isFinite(a) && Math.abs(a - b) < tol;
  // counts violet pixels (ghost fill/border/dots/labels, §10.3) in an image-px
  // box of an exported demo PNG (export scale is 1 for the 1200x800 demo → px =
  // image px). Threshold: violet-ish hue over the light demo background; the
  // protractor-off control export proves nothing else in the box matches.
  const violetCount = (pngPath, box) => page.evaluate(async (a) => {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('png decode')); img.src = 'data:image/png;base64,' + a.b64; });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext('2d');
    x.drawImage(img, 0, 0);
    const d = x.getImageData(a.box[0], a.box[1], a.box[2] - a.box[0], a.box[3] - a.box[1]).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      if (b > 150 && b - g > 25 && r - g > 12) n++;
    }
    return n;
  }, { b64: fs.readFileSync(pngPath).toString('base64'), box });
  const NOSE_BOX = [428, 49, 443, 63];   // around the θ=80 ghost nose (434.5, 55.2)

  // s1: readout at θ=80 matches the §10.5 fixture (tol 0.15)
  const g80s = await readGhost();
  check('s. θ=80 #ghostOut tip line: 90.0 → 65.5 mm (Δ −24.5) (tol .15)',
    g80s.tip && near(g80s.tip[0], 90.0, 0.15) && near(g80s.tip[1], 65.5, 0.15) &&
    near(g80s.tip[2], -24.5, 0.15),
    JSON.stringify({ tip: g80s.tip, raw: g80s.raw }));
  check('s. θ=80 #ghostOut saddle line: 140.0 → 115.5 mm (Δ −24.5) (tol .15)',
    g80s.s80 && near(g80s.s80[0], 140.0, 0.15) && near(g80s.s80[1], 115.5, 0.15) &&
    near(g80s.s80[2], -24.5, 0.15),
    JSON.stringify({ s80: g80s.s80, raw: g80s.raw }));

  // s2: ghost tip pixel position via the state hook (set only when the renderer
  // actually drew the ghost) — (434.5, 55.2) ± 1.5 px
  check('s. ghost tip hook at (434.5, 55.2) ± 1.5 px (θ=80)',
    g80s.hook && Math.abs(g80s.hook.tip.x - 434.5) < 1.5 && Math.abs(g80s.hook.tip.y - 55.2) < 1.5,
    JSON.stringify(g80s.hook));

  // s3: the two Δ values are equal (level-saddle translation consequence, §10.2)
  check('s. tip Δ equals 80 mm point Δ (|Δtip − Δ80mm| < 0.05)',
    g80s.tip && g80s.s80 && Math.abs(g80s.tip[2] - g80s.s80[2]) < 0.05,
    JSON.stringify({ tipDelta: g80s.tip && g80s.tip[2], s80Delta: g80s.s80 && g80s.s80[2] }));

  // s7a: PNG export carries the ghost when active — violet pixels must sit
  // around the ghost nose (434.5, 55.2); a misplaced or undrawn ghost = 0
  const PNG_ON = '/tmp/esta-s-ghost-on.png', PNG_OFF = '/tmp/esta-s-ghost-off.png';
  const [dlOn] = await Promise.all([page.waitForEvent('download'), page.click('#btnPng')]);
  await dlOn.saveAs(PNG_ON);
  const onCount = await violetCount(PNG_ON, NOSE_BOX);
  check('s. PNG export includes the ghost: ≥10 violet px in the nose box around (434.5, 55.2)',
    onCount >= 10, 'violet px = ' + onCount);

  // s7b: protractor off hides the ghost everywhere (PNG, hook, readout)
  await page.click('#btnProtractor');    // demo left it ON -> click turns OFF
  await page.waitForTimeout(200);
  const [dlOff] = await Promise.all([page.waitForEvent('download'), page.click('#btnPng')]);
  await dlOff.saveAs(PNG_OFF);
  const offCount = await violetCount(PNG_OFF, NOSE_BOX);
  const gOff = await readGhost();
  check('s. protractor off: no violet in the nose box, hook null, #ghostOut hidden (—)',
    offCount === 0 && gOff.hook === null && gOff.raw === '\u2014',
    JSON.stringify({ offCount, hook: gOff.hook, raw: gOff.raw }));
  await page.click('#btnProtractor');    // back ON for the live-update checks
  await page.waitForTimeout(150);

  // s4: live update — θ 80 → 74 recomputes both ghost setbacks
  await setSlider(page, 74);
  await page.waitForTimeout(150);
  const g74 = await readGhost();
  check('s. live update θ→74: ghost tip 90.0 → 133.3 mm (Δ +43.3) (tol .15)',
    g74.tip && near(g74.tip[0], 90.0, 0.15) && near(g74.tip[1], 133.3, 0.15) &&
    near(g74.tip[2], 43.3, 0.15),
    JSON.stringify({ tip: g74.tip, raw: g74.raw }));
  check('s. live update θ→74: ghost 80 mm 140.0 → 183.3 mm (Δ +43.3) (tol .15)',
    g74.s80 && near(g74.s80[0], 140.0, 0.15) && near(g74.s80[1], 183.3, 0.15) &&
    near(g74.s80[2], 43.3, 0.15),
    JSON.stringify({ s80: g74.s80 }));

  // s5: dragging the tip moves the ghost tip while preserving the px offset
  // (hook.tip − hook.point80 === tip − saddle; the model is a rigid translation)
  const E5 = await dragTipTo(440, 80);
  const g5 = await readGhost();
  const offX = E5.points.tip.x - E5.points.saddle.x;
  const offY = E5.points.tip.y - E5.points.saddle.y;
  const hdx = g5.hook ? g5.hook.tip.x - g5.hook.point80.x : NaN;
  const hdy = g5.hook ? g5.hook.tip.y - g5.hook.point80.y : NaN;
  check('s. drag tip -> (440,80): ghost tip moves >20 px and keeps the px offset (hook.tip−point80 == tip−saddle ±0.1)',
    g5.hook && g74.hook && Math.hypot(g5.hook.tip.x - g74.hook.tip.x, g5.hook.tip.y - g74.hook.tip.y) > 20 &&
    Math.abs(hdx - offX) < 0.1 && Math.abs(hdy - offY) < 0.1,
    JSON.stringify({ before: g74.hook, after: g5.hook, offX, offY, hdx, hdy }));
  await dragTipTo(410, 60);              // restore the demo fixture tip

  // s6: tip missing -> ghost off + the hint text (v2 import drops points.tip);
  // §13.1/§13.5: the same pre-v5 file also has no headtube/bar -> their
  // stack/reach readouts must be back to em-dash.
  const JDem = await exportJSONTo(page, '/tmp/esta-s-demo.json');
  const JNoTip = Object.assign({}, JDem, { version: 2 });
  delete JNoTip.points.tip;
  delete JNoTip.points.headtube;
  delete JNoTip.points.bar;
  JNoTip.results = Object.assign({}, JDem.results);
  delete JNoTip.results.tipSetbackMm;
  delete JNoTip.results.tipHeightMm;
  delete JNoTip.results.headtubeStackMm;
  delete JNoTip.results.headtubeReachMm;
  delete JNoTip.results.barStackMm;
  delete JNoTip.results.barReachMm;
  fs.writeFileSync('/tmp/esta-s-v2.json', JSON.stringify(JNoTip, null, 2));
  await page.setInputFiles('#importInput', '/tmp/esta-s-v2.json');
  await page.waitForTimeout(250);
  const gNoTip = await readGhost();
  const tipGone = await page.textContent('#outTipS');
  check('s. tip missing: ghost hidden (hook null) + hint "Place the saddle tip to enable the ghost saddle." (protractor still on)',
    gNoTip.hook === null && gNoTip.raw === 'Place the saddle tip to enable the ghost saddle.' &&
    gNoTip.protractorOn === true && tipGone === '\u2014',
    JSON.stringify({ hook: gNoTip.hook, raw: gNoTip.raw, on: gNoTip.protractorOn, tip: tipGone }));
  const sGone = await page.evaluate(() => ({
    ht: document.getElementById('outHT').textContent,
    bar: document.getElementById('outBar').textContent,
    delta: document.getElementById('outBarVsHT').textContent }));
  check('s. headtube/bar missing (v2 import): stack/reach readouts em-dash, delta line empty',
    sGone.ht === 'Head tube: stack \u2014 \u00b7 reach \u2014 mm' &&
    sGone.bar === 'Handlebar: stack \u2014 \u00b7 reach \u2014 mm' && sGone.delta === '',
    JSON.stringify(sGone));
  await page.click('#btnDemo');          // restore the full demo scene
  await page.waitForTimeout(200);

  // ---- (t) ROUND-6: Level image / Reset rotation + ghost side profile (§12)
  // Demo fixture 1200x800, 1 px = 1 mm, image center (600,400), roll 0. The
  // baked bitmap text "wheelbase 1000 mm" (centered baseline (800,690), 13px,
  // #666 on the light demo bg) is the bitmap landmark: rotating +3° about the
  // center moves it to ~(784.5, 700) — gray text in band [750,693,830,697]
  // proves the ROTATED bitmap is baked into the export; the LEVELED bitmap
  // puts it back at y ≤ 690, clear of that band (the ground line y=700 is at
  // y 699-701, also clear of the band; grid lines are too light to match the
  // gray predicate r,g,b in [60,160] and near-neutral).
  const rollOf = (txt) => num((String(txt).match(/roll\s*[\d.\u2212-]+\u00b0/) || [''])[0]);
  const rotPt = (p, deg, c) => {
    const a = deg * Math.PI / 180, cs = Math.cos(a), sn = Math.sin(a);
    const dx = p.x - c.x, dy = p.y - c.y;
    return { x: c.x + dx * cs - dy * sn, y: c.y + dx * sn + dy * cs };
  };
  const grayText = (pngPath, box) => page.evaluate(async (a) => {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('png decode')); img.src = 'data:image/png;base64,' + a.b64; });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext('2d');
    x.drawImage(img, 0, 0);
    const d = x.getImageData(a.box[0], a.box[1], a.box[2] - a.box[0], a.box[3] - a.box[1]).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      if (r >= 60 && r <= 160 && g >= 60 && g <= 160 && b >= 60 && b <= 160 &&
          Math.abs(r - g) <= 12 && Math.abs(r - b) <= 25) n++;
    }
    return n;
  }, { b64: fs.readFileSync(pngPath).toString('base64'), box });
  const ROT_BAND = [750, 693, 830, 697];      // "wheelbase 1000 mm" at +3° only
  const LEV_BOX = [745, 676, 855, 692];       // same text at its leveled baseline

  // t0: demo roll is 0 -> Level image disabled; no snapshot -> Reset disabled
  const lvl0 = await page.evaluate(() => ({
    level: document.getElementById('btnLevel').disabled,
    reset: document.getElementById('btnResetRot').disabled,
    tag: document.getElementById('btnLevel').tagName.toLowerCase() }));
  check('t. demo (roll 0, no snapshot): #btnLevel + #btnResetRot disabled (md-text-button)',
    lvl0.level === true && lvl0.reset === true && lvl0.tag === 'md-text-button', JSON.stringify(lvl0));

  // t1: the test hook rotates bitmap + points about the image center
  await page.evaluate(() => window.rotateScene(3));
  await page.waitForTimeout(120);
  const roll3 = rollOf(await page.textContent('#calOut'));
  check('t. rotateScene(3) hook: roll reads ~3.0 (tol .05)', Math.abs(roll3 - 3.0) < 0.05,
    'roll=' + roll3);
  const lvl1 = await page.evaluate(() => ({
    level: document.getElementById('btnLevel').disabled,
    reset: document.getElementById('btnResetRot').disabled }));
  check('t. after rotateScene(3): #btnLevel enabled, #btnResetRot still disabled (no snapshot yet)',
    lvl1.level === false && lvl1.reset === true, JSON.stringify(lvl1));
  const EROT = await exportJSONTo(page, '/tmp/esta-t-rot.json');
  const expBB3 = rotPt({ x: 500, y: 700 }, 3, { x: 600, y: 400 });
  check('t. rotateScene(3): points rotated with the bitmap — BB at the exact 3° rotation of (500,700) (tol .05 px)',
    EROT.points.bb && Math.hypot(EROT.points.bb.x - expBB3.x, EROT.points.bb.y - expBB3.y) < 0.05,
    'bb=' + JSON.stringify(EROT.points.bb) + ' expected ' + JSON.stringify(expBB3));

  // t2: the +3° bitmap is baked into the PNG export (text in the rotated band)
  const PNG_ROT = '/tmp/esta-t-rot.png';
  const [dlRot] = await Promise.all([page.waitForEvent('download'), page.click('#btnPng')]);
  await dlRot.saveAs(PNG_ROT);
  const rotBand = await grayText(PNG_ROT, ROT_BAND);
  check('t. PNG while rotated: baked bitmap text lands in the +3° band (>5 gray px in [750,693,830,697])',
    rotBand > 5, 'gray px=' + rotBand);

  // t3: Level image — roll 0.00, all readouts invariant, BB back at (500,700)
  await page.click('#btnLevel');
  await page.waitForTimeout(200);
  const lvlAfter = await page.evaluate(() => ({
    level: document.getElementById('btnLevel').disabled,
    reset: document.getElementById('btnResetRot').disabled,
    cal: document.getElementById('calOut').textContent }));
  check('t. Level image: roll reads 0.00 (tol .05), #btnLevel disabled again, #btnResetRot enabled',
    Math.abs(rollOf(lvlAfter.cal)) < 0.05 && lvlAfter.level === true && lvlAfter.reset === false,
    JSON.stringify(lvlAfter));
  const ELEV = await exportJSONTo(page, '/tmp/esta-t-leveled.json');
  check('t. Level image: BB back at (500,700) ±0.5 px',
    ELEV.points.bb && Math.hypot(ELEV.points.bb.x - 500, ELEV.points.bb.y - 700) < 0.5,
    'bb=' + JSON.stringify(ELEV.points.bb));
  const levRead = await page.evaluate(() => ({
    e: document.getElementById('outE').textContent,
    d: document.getElementById('outD').textContent,
    s: document.getElementById('outS').textContent,
    h: document.getElementById('outH').textContent,
    tip: document.getElementById('outTipS').textContent }));
  check('t. Level image: readouts unchanged — eSTA 77.845 / diagonal 664.91 / setback 140.0 / height 664.9 / tip setback 90.0 (tol .1)',
    Math.abs(num(levRead.e) - 77.845) < 0.1 && Math.abs(num(levRead.d) - 664.91) < 0.1 &&
    Math.abs(num(levRead.s) - 140.0) < 0.1 && Math.abs(num(levRead.h) - 664.9) < 0.1 &&
    Math.abs(num(levRead.tip) - 90.0) < 0.1, JSON.stringify(levRead));

  // t4: PNG export after leveling carries the LEVELED bitmap: text back at
  // its baseline box, zero gray text left in the rotated band
  const PNG_LEV = '/tmp/esta-t-leveled.png';
  const [dlLev] = await Promise.all([page.waitForEvent('download'), page.click('#btnPng')]);
  await dlLev.saveAs(PNG_LEV);
  const levBand = await grayText(PNG_LEV, ROT_BAND);
  const levBox = await grayText(PNG_LEV, LEV_BOX);
  check('t. PNG after leveling: leveled bitmap — >5 gray px in the baseline box, 0 left in the +3° band',
    levBand === 0 && levBox > 5, 'band=' + levBand + ' box=' + levBox);

  // t5: Reset rotation — roll ~3.0 again and the exact pre-level points back
  await page.click('#btnResetRot');
  await page.waitForTimeout(150);
  const ERS = await exportJSONTo(page, '/tmp/esta-t-reset.json');
  const rollBack = rollOf(await page.textContent('#calOut'));
  check('t. Reset rotation: roll ~3.0 (tol .05) again + BB/saddle back at the pre-level rotated positions (tol .05 px)',
    Math.abs(rollBack - 3.0) < 0.05 &&
    ERS.points.bb && ERS.points.saddle &&
    Math.hypot(ERS.points.bb.x - EROT.points.bb.x, ERS.points.bb.y - EROT.points.bb.y) < 0.05 &&
    Math.hypot(ERS.points.saddle.x - EROT.points.saddle.x, ERS.points.saddle.y - EROT.points.saddle.y) < 0.05,
    'roll=' + rollBack + ' bb=' + JSON.stringify(ERS.points.bb) + ' saddle=' + JSON.stringify(ERS.points.saddle));
  const lvlBack = await page.evaluate(() => ({
    level: document.getElementById('btnLevel').disabled,
    reset: document.getElementById('btnResetRot').disabled }));
  check('t. after reset: #btnResetRot disabled, #btnLevel re-enabled',
    lvlBack.reset === true && lvlBack.level === false, JSON.stringify(lvlBack));

  // t6: a fresh snapshot is taken on each Level click — level again works
  await page.click('#btnLevel');
  await page.waitForTimeout(150);
  const roll2 = rollOf(await page.textContent('#calOut'));
  check('t. can level again after reset: roll 0.0 (tol .05), #btnResetRot enabled again',
    Math.abs(roll2) < 0.05 &&
    (await page.evaluate(() => document.getElementById('btnResetRot').disabled)) === false,
    'roll=' + roll2);
  await page.click('#btnResetRot');       // back to the +3° state
  await page.waitForTimeout(120);

  // t7: ghost side profile — violet extent PERPENDICULAR to the ghost axis at
  // the ghost 80 mm point, first-violet → last-violet along the scan (the
  // orange eSTA ray and the gold eSTA label cross the scan inside the ghost,
  // leaving interior non-violet gaps; the dashed border adds ~1.5 px). The
  // old top-down footprint measured 58.15 mm there (independent measurement
  // on HEAD; the plan's "~80 mm" holds at a scan 80 mm behind the nose), so
  // the 25-55 mm window discriminates the ~38 mm side-profile thickness.
  await page.click('#btnDemo');          // pristine demo, roll 0, snapshot cleared
  await page.waitForTimeout(200);
  await setSlider(page, 80);
  await page.waitForTimeout(150);
  const gT = await readGhost();
  check('t. ghost hook at θ=80: point80 at (384.5, 45.2) ±1.5 px (probe anchor sanity)',
    gT.hook && near(gT.hook.point80.x, 384.5, 1.5) && near(gT.hook.point80.y, 45.2, 1.5),
    JSON.stringify(gT.hook));
  const PNG_G = '/tmp/esta-t-ghost.png';
  const [dlG] = await Promise.all([page.waitForEvent('download'), page.click('#btnPng')]);
  await dlG.saveAs(PNG_G);
  const ext = await page.evaluate(async (a) => {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('png decode')); img.src = 'data:image/png;base64,' + a.b64; });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext('2d');
    x.drawImage(img, 0, 0);
    const t80 = a.hook.point80, tip = a.hook.tip;
    let ax = { x: t80.x - tip.x, y: t80.y - tip.y };
    const alen = Math.hypot(ax.x, ax.y);
    ax = { x: ax.x / alen, y: ax.y / alen };
    const perp = { x: -ax.y, y: ax.x };   // walk both directions; sign-agnostic
    const isViolet = (r, g, b) => b > 150 && b - g > 25 && r - g > 12;   // suite predicate
    let minD = Infinity, maxD = -Infinity;
    for (let d = -80; d <= 80; d += 0.25) {   // d in mm along the perpendicular (1 px = 1 mm)
      const q = x.getImageData(Math.round(t80.x + perp.x * d),
                               Math.round(t80.y + perp.y * d), 1, 1).data;
      if (isViolet(q[0], q[1], q[2])) {
        if (d < minD) minD = d;
        if (d > maxD) maxD = d;
      }
    }
    return { extentMm: maxD - minD, firstVioletAt: minD, lastVioletAt: maxD };
  }, { b64: fs.readFileSync(PNG_G).toString('base64'), hook: gT.hook });
  console.log('t. ghost perpendicular probe at the 80 mm point: ' + JSON.stringify(ext));
  check('t. ghost side profile: perpendicular violet extent at the ghost 80 mm point inside 25-55 mm (old footprint 58.15 mm)',
    ext.extentMm >= 25 && ext.extentMm <= 55,
    'extent=' + ext.extentMm.toFixed(2) + ' mm ' + JSON.stringify(ext));

  // ---- (u) ROUND-7: head tube + handlebar stack/reach + right-click tool menu (§13)
  // Demo fixture: rear (100,700) / front (1100,700) / BB (500,700) at wheelbase
  // 1000 mm -> 1 px = 1 mm, up = (0,-1). Head tube (880,160) -> stack 540.0 /
  // reach 380.0; handlebar (970,90) -> stack 610.0 / reach 470.0; bar-vs-HT
  // delta +90.0 reach / +70.0 stack.
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await page.click('#btnDemo');
  await page.waitForTimeout(200);
  const readHB = () => page.evaluate(() => ({
    ht: document.getElementById('outHT').textContent,
    bar: document.getElementById('outBar').textContent,
    delta: document.getElementById('outBarVsHT').textContent }));
  const hb0 = await readHB();
  check('u. demo: #outHT "Head tube: stack 540.0 · reach 380.0 mm"',
    hb0.ht === 'Head tube: stack 540.0 \u00b7 reach 380.0 mm', hb0.ht);
  check('u. demo: #outBar "Handlebar: stack 610.0 · reach 470.0 mm"',
    hb0.bar === 'Handlebar: stack 610.0 \u00b7 reach 470.0 mm', hb0.bar);
  check('u. demo: #outBarVsHT "+90.0 reach / +70.0 stack"',
    hb0.delta === 'Bar vs head tube: +90.0 reach / +70.0 stack', hb0.delta);

  // u1: solve the demo view transform (probe clicks), then restore the demo
  const rectU = await getRect(page);
  const Tu = await solveViewTransform(page, rectU, '/tmp/esta-probe-u0.json', 'demo (u)');
  await page.click('#btnDemo');
  await page.waitForTimeout(200);

  // u2: v6 JSON export carries the new points + stack/reach results, and a
  // v6 import round-trips them
  const ju = await exportJSONTo(page, '/tmp/esta-u-v5.json');
  check('u. export v6: points.headtube (880,160 tol .5 px) + points.bar (970,90 tol .5 px)',
    ju.version === 6 && ju.points.headtube && ju.points.bar &&
    Math.hypot(ju.points.headtube.x - 880, ju.points.headtube.y - 160) < 0.5 &&
    Math.hypot(ju.points.bar.x - 970, ju.points.bar.y - 90) < 0.5,
    JSON.stringify({ version: ju.version, headtube: ju.points.headtube, bar: ju.points.bar }));
  check('u. export v5: results.headtubeStackMm 540.0 / headtubeReachMm 380.0 / barStackMm 610.0 / barReachMm 470.0 (tol .15)',
    Math.abs(ju.results.headtubeStackMm - 540.0) <= 0.15 &&
    Math.abs(ju.results.headtubeReachMm - 380.0) <= 0.15 &&
    Math.abs(ju.results.barStackMm - 610.0) <= 0.15 &&
    Math.abs(ju.results.barReachMm - 470.0) <= 0.15,
    JSON.stringify({ headtubeStackMm: ju.results.headtubeStackMm,
      headtubeReachMm: ju.results.headtubeReachMm,
      barStackMm: ju.results.barStackMm, barReachMm: ju.results.barReachMm }));
  await page.setInputFiles('#importInput', '/tmp/esta-u-v5.json');
  await page.waitForTimeout(250);
  const uRt = await readHB();
  check('u. v6 import round-trip: head tube / handlebar stack+reach readouts restored (tol .15)',
    /stack 540\.0/.test(uRt.ht) && /reach 380\.0/.test(uRt.ht) &&
    /stack 610\.0/.test(uRt.bar) && /reach 470\.0/.test(uRt.bar) &&
    uRt.delta === 'Bar vs head tube: +90.0 reach / +70.0 stack',
    JSON.stringify(uRt));

  // u3: v4 import (no headtube/bar anywhere) -> both readouts back to em-dash,
  // delta line empty, every other check still green
  const V4U = Object.assign({}, ju, { version: 4, points: Object.assign({}, ju.points) });
  delete V4U.points.headtube;
  delete V4U.points.bar;
  V4U.results = Object.assign({}, ju.results);
  delete V4U.results.headtubeStackMm;
  delete V4U.results.headtubeReachMm;
  delete V4U.results.barStackMm;
  delete V4U.results.barReachMm;
  fs.writeFileSync('/tmp/esta-u-v4.json', JSON.stringify(V4U, null, 2));
  await page.setInputFiles('#importInput', '/tmp/esta-u-v4.json');
  await page.waitForTimeout(250);
  const u4 = await readHB();
  const u4E = num(await page.textContent('#outE'));
  const u4Warn = await page.textContent('#warn');
  check('u. v4 import (no headtube/bar): stack/reach readouts em-dash, delta line empty, eSTA intact, no failure text',
    u4.ht === 'Head tube: stack \u2014 \u00b7 reach \u2014 mm' &&
    u4.bar === 'Handlebar: stack \u2014 \u00b7 reach \u2014 mm' && u4.delta === '' &&
    Math.abs(u4E - 77.8) < 0.05 && !/failed|invalid/i.test(u4Warn),
    JSON.stringify({ ht: u4.ht, bar: u4.bar, delta: u4.delta, e: u4E, warn: u4Warn }));
  await page.click('#btnDemo');          // restore the full demo scene
  await page.waitForTimeout(200);

  // u4: LEFT-FACING (horizontally mirrored) demo — orientedCal's up-folding
  // must reproduce the right-facing values exactly (raw image x/y math fails
  // here: image x now measures REARWARD, so reach would flip sign)
  const MIR = Object.assign({}, ju, {
    points: Object.assign({}, ju.points, {
      rear: { x: 1100, y: 700 }, front: { x: 100, y: 700 }, bb: { x: 700, y: 700 },
      saddle: { x: 840, y: 50 }, tip: { x: 790, y: 60 },
      headtube: { x: 320, y: 160 }, bar: { x: 230, y: 90 } }) });
  fs.writeFileSync('/tmp/esta-u-mirror.json', JSON.stringify(MIR, null, 2));
  await page.setInputFiles('#importInput', '/tmp/esta-u-mirror.json');
  await page.waitForTimeout(250);
  const uM = await readHB();
  const uMRoll = rollOf(await page.textContent('#calOut'));
  check('u. left-facing mirrored demo: HT 540.0/380.0, bar 610.0/470.0, deltas +90.0/+70.0 (tol .15), roll ~0',
    /stack 540\.0/.test(uM.ht) && /reach 380\.0/.test(uM.ht) &&
    /stack 610\.0/.test(uM.bar) && /reach 470\.0/.test(uM.bar) &&
    uM.delta === 'Bar vs head tube: +90.0 reach / +70.0 stack' && Math.abs(uMRoll) < 0.05,
    JSON.stringify({ readouts: uM, roll: uMRoll }));
  await page.click('#btnDemo');          // restore the full demo scene
  await page.waitForTimeout(200);

  // u5: dragging the head tube marker updates the stack/reach readouts live
  // (880,160)->(920,220): stack 540->480, reach 380->420; deltas +50.0/+130.0
  const htScreen = { x: 880 * Tu.z + Tu.tx + rectU.x, y: 160 * Tu.z + Tu.ty + rectU.y };
  const htDrop = { x: 920 * Tu.z + Tu.tx + rectU.x, y: 220 * Tu.z + Tu.ty + rectU.y };
  await page.mouse.move(htScreen.x, htScreen.y);
  await page.mouse.down();
  await page.mouse.move(htScreen.x + (htDrop.x - htScreen.x) / 3, htScreen.y + (htDrop.y - htScreen.y) / 3);
  await page.mouse.move(htScreen.x + (htDrop.x - htScreen.x) * 2 / 3, htScreen.y + (htDrop.y - htScreen.y) * 2 / 3);
  await page.mouse.move(htDrop.x, htDrop.y);
  await page.mouse.up();
  await page.waitForTimeout(150);
  const Eht = await exportJSONTo(page, '/tmp/esta-u-ht-drag.json');
  const htDragged = await readHB();
  check('u. drag head tube -> image (920,220) tol 1.5 px: readouts live to stack 480.0 / reach 420.0, deltas +50.0 reach / +130.0 stack',
    Eht.points.headtube && Math.hypot(Eht.points.headtube.x - 920, Eht.points.headtube.y - 220) < 1.5 &&
    /stack 480\.0/.test(htDragged.ht) && /reach 420\.0/.test(htDragged.ht) &&
    htDragged.delta === 'Bar vs head tube: +50.0 reach / +130.0 stack',
    JSON.stringify({ pt: Eht.points.headtube, readout: htDragged }));
  await page.mouse.move(htDrop.x, htDrop.y);
  await page.mouse.down();
  await page.mouse.move(htScreen.x + (htDrop.x - htScreen.x) / 3, htScreen.y + (htDrop.y - htScreen.y) / 3);
  await page.mouse.move(htScreen.x, htScreen.y);
  await page.mouse.up();
  await page.waitForTimeout(150);
  const htBack = await readHB();
  check('u. drag head tube back to (880,160): stack 540.0 / reach 380.0 restored (tol .15)',
    /stack 540\.0/.test(htBack.ht) && /reach 380\.0/.test(htBack.ht), JSON.stringify(htBack));

  // u6: ROTATION INVARIANCE — stack/reach are measured on the calibrated
  // up/forward vectors, so rotating the scene about the image center must
  // NOT change them (round-6 rotateScene hook; reset afterwards)
  await page.evaluate(() => window.rotateScene(3));
  await page.waitForTimeout(150);
  const uRot = await readHB();
  check('u. rotateScene(3): HT/bar stack & reach unchanged — 540.0/380.0, 610.0/470.0 (tol .15), delta unchanged',
    /stack 540\.0/.test(uRot.ht) && /reach 380\.0/.test(uRot.ht) &&
    /stack 610\.0/.test(uRot.bar) && /reach 470\.0/.test(uRot.bar) &&
    uRot.delta === 'Bar vs head tube: +90.0 reach / +70.0 stack',
    JSON.stringify(uRot));
  await page.evaluate(() => window.rotateScene(-3));   // reset the rotation
  await page.waitForTimeout(150);
  const uRotBack = await readHB();
  check('u. rotateScene(-3) reset: stack/reach still 540.0/380.0 and 610.0/470.0 (tol .15)',
    /stack 540\.0/.test(uRotBack.ht) && /reach 380\.0/.test(uRotBack.ht) &&
    /stack 610\.0/.test(uRotBack.bar) && /reach 470\.0/.test(uRotBack.bar),
    JSON.stringify(uRotBack));

  // u7: RIGHT-CLICK TOOL MENU — opens at the cursor with all 7 tools,
  // highlights the active one, never marks/pans, Escape closes ONLY the menu,
  // and selecting "Head tube" works exactly like the toolbar chip
  await page.click('#btnSaddle');               // an active tool, for the Escape check
  await page.waitForTimeout(100);
  const rcCentre = { x: rectU.x + rectU.w * 0.5, y: rectU.y + rectU.h * 0.5 };   // (484,412)-class point
  const Eu0 = await exportJSONTo(page, '/tmp/esta-u-rc0.json');   // baseline points
  const Rc0 = await page.evaluate(() => ({
    e: document.getElementById('outE').textContent,
    d: document.getElementById('outD').textContent,
    s: document.getElementById('outS').textContent,
    h: document.getElementById('outH').textContent,
    cal: document.getElementById('calOut').textContent }));
  await page.mouse.click(rcCentre.x, rcCentre.y, { button: 'right' });
  await page.waitForTimeout(120);
  const menu1 = await page.evaluate(() => {
    const m = document.getElementById('toolMenu');
    const items = Array.prototype.map.call(m.querySelectorAll('[data-step]'),
      n => ({ step: n.getAttribute('data-step'), text: n.textContent, on: n.classList.contains('on') }));
    return { hidden: m.hidden, w: m.offsetWidth, items };
  });
  check('u. right-click on canvas: #toolMenu opens with all 7 tools in chip order',
    menu1.hidden === false && menu1.w > 0 &&
    JSON.stringify(menu1.items.map(i => i.step)) ===
      JSON.stringify(['rear', 'front', 'bb', 'saddle', 'tip', 'headtube', 'bar']) &&
    menu1.items.map(i => i.text).join('|') ===
      'Rear axle|Front axle|Crank spindle|Saddle 80 mm point|Saddle tip|Head tube|Handlebar',
    JSON.stringify(menu1));
  check('u. right-click: the active tool (saddle) is the only highlighted menu item',
    menu1.items.filter(i => i.step === 'saddle' && i.on).length === 1 &&
    menu1.items.filter(i => i.on).length === 1,
    JSON.stringify(menu1.items));
  const Rc1 = await page.evaluate(() => ({
    e: document.getElementById('outE').textContent,
    d: document.getElementById('outD').textContent,
    s: document.getElementById('outS').textContent,
    h: document.getElementById('outH').textContent,
    cal: document.getElementById('calOut').textContent,
    saddleChip: document.getElementById('btnSaddle').selected }));
  check('u. right-click with a tool active: no marker placed, tool unchanged, #outE/#outD/#outS/#outH/#calOut byte-identical to baseline',
    Rc1.e === Rc0.e && Rc1.d === Rc0.d && Rc1.s === Rc0.s && Rc1.h === Rc0.h &&
    Rc1.cal === Rc0.cal && Rc1.saddleChip === true,
    JSON.stringify({ before: Rc0, after: Rc1 }));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(120);
  const menu2 = await page.evaluate(() => ({
    hidden: document.getElementById('toolMenu').hidden,
    saddleChip: document.getElementById('btnSaddle').selected,
    cursor: getComputedStyle(document.getElementById('canvas')).cursor }));
  check('u. Escape closes ONLY the menu — #btnSaddle still selected, cursor still crosshair',
    menu2.hidden === true && menu2.saddleChip === true && menu2.cursor === 'crosshair',
    JSON.stringify(menu2));
  const Eu1 = await exportJSONTo(page, '/tmp/esta-u-rc1.json');   // after right-click + Escape
  check('u. right-click + Escape placed/panned nothing: every demo point unchanged (tol .01)',
    ['rear', 'front', 'bb', 'saddle', 'tip', 'headtube', 'bar'].every(k =>
      Eu1.points[k] && Eu0.points[k] &&
      Math.abs(Eu1.points[k].x - Eu0.points[k].x) < 0.01 &&
      Math.abs(Eu1.points[k].y - Eu0.points[k].y) < 0.01),
    JSON.stringify({ before: Eu0.points, after: Eu1.points }));
  // right-button DRAG must not pan the view (no active step -> no loupe, so
  // the canvas hash is a clean pan detector)
  await page.keyboard.press('Escape');         // clear the step (existing chip behavior)
  await page.waitForTimeout(120);
  const panH0 = await canvasHash(page);
  await page.mouse.move(rcCentre.x, rcCentre.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(rcCentre.x + 60, rcCentre.y - 35);
  await page.mouse.move(rcCentre.x + 120, rcCentre.y - 70);
  await page.mouse.up({ button: 'right' });
  await page.waitForTimeout(150);
  const panH1 = await canvasHash(page);
  check('u. right-button drag: canvas hash unchanged — no pan, no zoom, no mark',
    panH0 === panH1, 'before=' + panH0 + ' after=' + panH1);
  // reopen the menu and pick "Head tube" -> active tool, next click places HT
  await page.mouse.click(rcCentre.x, rcCentre.y, { button: 'right' });
  await page.waitForTimeout(120);
  await page.click('#toolMenu [data-step="headtube"]');
  await page.waitForTimeout(120);
  const uSel = await page.evaluate(() => ({
    hidden: document.getElementById('toolMenu').hidden,
    htChip: document.getElementById('btnHeadtube').selected,
    cursor: getComputedStyle(document.getElementById('canvas')).cursor }));
  check('u. menu item "Head tube": menu closed, #btnHeadtube selected, cursor crosshair (same state as the chip)',
    uSel.hidden === true && uSel.htChip === true && uSel.cursor === 'crosshair',
    JSON.stringify(uSel));
  const placeAt = { x: 700 * Tu.z + Tu.tx + rectU.x, y: 300 * Tu.z + Tu.ty + rectU.y };
  await clickXY(page, placeAt.x, placeAt.y);
  await page.waitForTimeout(150);
  const Eplace = await exportJSONTo(page, '/tmp/esta-u-place.json');
  check('u. next canvas click places the head tube at the clicked point (image (700,300) tol 1.5 px)',
    Eplace.points.headtube && Math.hypot(Eplace.points.headtube.x - 700, Eplace.points.headtube.y - 300) < 1.5,
    JSON.stringify(Eplace.points.headtube));
  const uPlaced = await readHB();
  check('u. readouts follow the placed head tube: stack 400.0 / reach 200.0 (tol .5)',
    /stack 400\.0/.test(uPlaced.ht) && /reach 200\.0/.test(uPlaced.ht), uPlaced.ht);
  await page.click('#btnDemo');          // restore the full demo scene
  await page.waitForTimeout(200);

  // ---- (v) SPACE-HOLD PAN MODIFIER (plan §14): holding Space + left-drag pans
  // the view and NEVER places/moves a point, even with a marking step active;
  // releasing Space resumes marking; window blur can never leave pan mode stuck.
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await page.click('#btnDemo');
  await page.waitForTimeout(200);
  const rectV = await getRect(page);
  const Tv0 = await solveViewTransform(page, rectV, '/tmp/esta-probe-v0.json', 'demo (v)');
  await page.click('#btnDemo');            // restore the full demo scene (view identical)
  await page.waitForTimeout(200);
  // no-HTTB fixture: a fresh demo export with points.headtube nulled. Import
  // keeps the view as-is but clears state.activeStep, so the marking step is
  // (re)activated below with its point still null.
  const EvDemo = await exportJSONTo(page, '/tmp/esta-v-demo.json');
  const noHT = JSON.parse(JSON.stringify(EvDemo));
  noHT.points.headtube = null;
  fs.writeFileSync('/tmp/esta-v-nohttb.json', JSON.stringify(noHT, null, 2));
  await page.setInputFiles('#importInput', '/tmp/esta-v-nohttb.json');
  await page.waitForTimeout(200);
  await page.click('#btnHeadtube');        // active marking step whose point is null
  await page.waitForTimeout(100);
  const EvB = await exportJSONTo(page, '/tmp/esta-v-before.json');   // baseline points

  // ---- v1: Space + left-drag on EMPTY canvas pans the view and places nothing
  const panV = { x: rectV.x + rectV.w / 2, y: rectV.y + rectV.h / 2 };   // canvas centre
  const minDistV = Math.min.apply(null, ['rear', 'front', 'bb', 'saddle', 'tip', 'bar'].map(k =>
    Math.hypot(EvB.points[k].x * Tv0.z + Tv0.tx + rectV.x - panV.x,
               EvB.points[k].y * Tv0.z + Tv0.ty + rectV.y - panV.y)));
  check('v. setup: space-drag starts > 30 screen px from every placed marker',
    minDistV > 30, 'nearest marker ' + minDistV.toFixed(1) + ' screen px from canvas-centre drag start');
  await page.keyboard.down('Space');
  const curSpace = await page.evaluate(() =>
    getComputedStyle(document.getElementById('canvas')).cursor);
  await page.mouse.move(panV.x, panV.y);
  await page.mouse.down();
  await page.mouse.move(panV.x + 40, panV.y - 23);
  const curPan = await page.evaluate(() =>
    getComputedStyle(document.getElementById('canvas')).cursor);
  await page.mouse.move(panV.x + 80, panV.y - 47);
  await page.mouse.move(panV.x + 120, panV.y - 70);
  await page.mouse.up();
  await page.keyboard.up('Space');
  await page.waitForTimeout(150);
  check('v. cursor: grab while Space is held, grabbing during the space-pan drag',
    curSpace === 'grab' && curPan === 'grabbing',
    'held=' + curSpace + ' dragging=' + curPan);
  const Ev1 = await exportJSONTo(page, '/tmp/esta-v-spacepan.json');
  check('v. space-drag on empty canvas: points.headtube still null and every other demo point unchanged (tol .01) — no point placed or moved',
    Ev1.points.headtube === null &&
    ['rear', 'front', 'bb', 'saddle', 'tip', 'bar'].every(k =>
      Ev1.points[k] && EvB.points[k] &&
      Math.abs(Ev1.points[k].x - EvB.points[k].x) < 0.01 &&
      Math.abs(Ev1.points[k].y - EvB.points[k].y) < 0.01),
    JSON.stringify({ before: EvB.points, after: Ev1.points }));
  const Tv1 = await solveViewTransform(page, rectV, '/tmp/esta-probe-v1.json', 'post-space-pan');
  check('v. space-drag (+120,-70): solved tx/ty shift by exactly the drag delta (tol 1.5 px), z unchanged (tol .1%)',
    Math.abs((Tv1.tx - Tv0.tx) - 120) < 1.5 && Math.abs((Tv1.ty - Tv0.ty) + 70) < 1.5 &&
    Math.abs(Tv1.z / Tv0.z - 1) < 0.001,
    'dtx=' + (Tv1.tx - Tv0.tx).toFixed(3) + ' (want 120), dty=' + (Tv1.ty - Tv0.ty).toFixed(3) +
    ' (want -70), z ratio=' + (Tv1.z / Tv0.z).toFixed(6));

  // ---- v2: after keyup Space a plain click places the active step's point as before
  await page.setInputFiles('#importInput', '/tmp/esta-v-nohttb.json');   // headtube null again
  await page.waitForTimeout(200);
  await page.click('#btnHeadtube');
  await page.waitForTimeout(100);
  const placeV = { x: rectV.x + rectV.w * 0.42, y: rectV.y + rectV.h * 0.55 };
  const minPlace = Math.min.apply(null, ['rear', 'front', 'bb', 'saddle', 'tip', 'bar'].map(k =>
    Math.hypot(noHT.points[k].x * Tv1.z + Tv1.tx + rectV.x - placeV.x,
               noHT.points[k].y * Tv1.z + Tv1.ty + rectV.y - placeV.y)));
  check('v. setup: placement click starts > 12 screen px from every marker (clear of the 8 px hit radius)',
    minPlace > 12, 'nearest marker ' + minPlace.toFixed(1) + ' screen px');
  await clickXY(page, placeV.x, placeV.y);
  await page.waitForTimeout(150);
  const Ev2 = await exportJSONTo(page, '/tmp/esta-v-place.json');
  const expV = { x: (placeV.x - rectV.x - Tv1.tx) / Tv1.z,
                 y: (placeV.y - rectV.y - Tv1.ty) / Tv1.z };
  const advChip = await page.evaluate(() => ({
    bar: document.getElementById('btnBar').selected,
    headtube: document.getElementById('btnHeadtube').selected }));
  check('v. keyup Space: plain click places headtube at the clicked image point (tol 1.5 px) and the step advances to bar',
    Ev2.points.headtube &&
    Math.hypot(Ev2.points.headtube.x - expV.x, Ev2.points.headtube.y - expV.y) < 1.5 &&
    advChip.bar === true && advChip.headtube === false,
    JSON.stringify({ got: Ev2.points.headtube, want: expV, chip: advChip }));

  // ---- v3: Space + drag starting ON a demo marker pans the view AND leaves
  // that marker's image coordinates untouched (space-pan beats marker-drag)
  const rearV = { x: Ev2.points.rear.x * Tv1.z + Tv1.tx + rectV.x,
                  y: Ev2.points.rear.y * Tv1.z + Tv1.ty + rectV.y };
  const Ev3a = await exportJSONTo(page, '/tmp/esta-v-marker0.json');
  await page.keyboard.down('Space');
  await page.mouse.move(rearV.x, rearV.y);
  await page.mouse.down();
  await page.mouse.move(rearV.x - 30, rearV.y + 20);
  await page.mouse.move(rearV.x - 60, rearV.y + 40);
  await page.mouse.move(rearV.x - 90, rearV.y + 60);
  await page.mouse.up();
  await page.keyboard.up('Space');
  await page.waitForTimeout(150);
  const Ev3b = await exportJSONTo(page, '/tmp/esta-v-marker1.json');
  check('v. space-drag starting ON the rear marker: every point image coord unchanged (tol .01) — space-pan beats marker-drag',
    ['rear', 'front', 'bb', 'saddle', 'tip', 'headtube', 'bar'].every(k =>
      (Ev3a.points[k] && Ev3b.points[k] &&
       Math.abs(Ev3b.points[k].x - Ev3a.points[k].x) < 0.01 &&
       Math.abs(Ev3b.points[k].y - Ev3a.points[k].y) < 0.01) ||
      (Ev3a.points[k] === null && Ev3b.points[k] === null)),
    JSON.stringify({ before: Ev3a.points, after: Ev3b.points }));
  const Tv2 = await solveViewTransform(page, rectV, '/tmp/esta-probe-v2.json', 'post-marker-space-pan');
  check('v. space-drag on a marker (-90,+60): solved tx/ty shift by exactly the drag delta (tol 1.5 px), z unchanged (tol .1%)',
    Math.abs((Tv2.tx - Tv1.tx) + 90) < 1.5 && Math.abs((Tv2.ty - Tv1.ty) - 60) < 1.5 &&
    Math.abs(Tv2.z / Tv1.z - 1) < 0.001,
    'dtx=' + (Tv2.tx - Tv1.tx).toFixed(3) + ' (want -90), dty=' + (Tv2.ty - Tv1.ty).toFixed(3) +
    ' (want 60), z ratio=' + (Tv2.z / Tv1.z).toFixed(6));

  // ---- v4: Space + click with NO drag — no point placed, active step still
  // active, view byte-identical (canvas hash with the pointer parked at the click)
  const holdV = { x: rectV.x + rectV.w * 0.6, y: rectV.y + rectV.h * 0.3 };
  const Ev4a = await exportJSONTo(page, '/tmp/esta-v-nodrag0.json');
  await page.mouse.move(holdV.x, holdV.y);
  await page.waitForTimeout(120);
  const h4a = await canvasHash(page);
  const chip4a = await page.evaluate(() => document.getElementById('btnBB').selected);
  await page.keyboard.down('Space');
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.up('Space');
  await page.waitForTimeout(120);
  const h4b = await canvasHash(page);
  const Ev4b = await exportJSONTo(page, '/tmp/esta-v-nodrag1.json');
  const chip4b = await page.evaluate(() => document.getElementById('btnBB').selected);
  check('v. Space + click (no drag): every point unchanged (tol .01), #btnBB still the active step, canvas hash identical (view unchanged)',
    ['rear', 'front', 'bb', 'saddle', 'tip', 'headtube', 'bar'].every(k =>
      (Ev4a.points[k] && Ev4b.points[k] &&
       Math.abs(Ev4b.points[k].x - Ev4a.points[k].x) < 0.01 &&
       Math.abs(Ev4b.points[k].y - Ev4a.points[k].y) < 0.01) ||
      (Ev4a.points[k] === null && Ev4b.points[k] === null)) &&
    chip4a === true && chip4b === true && h4a === h4b,
    JSON.stringify({ before: Ev4a.points, after: Ev4b.points,
      chip: [chip4a, chip4b], h0: h4a, h1: h4b }));

  // ---- v5: Space held must not flip the focused chip / active tool (keydown
  // prevents default AND blurs the focused control, so keyup cannot activate it)
  await page.click('#btnHeadtube');
  await page.waitForTimeout(80);
  const chip0 = await page.evaluate(() => document.getElementById('btnHeadtube').selected);
  await page.keyboard.down('Space');
  const chipHold = await page.evaluate(() => ({
    sel: document.getElementById('btnHeadtube').selected,
    cursor: getComputedStyle(document.getElementById('canvas')).cursor }));
  await page.keyboard.up('Space');
  const chipAfter = await page.evaluate(() => document.getElementById('btnHeadtube').selected);
  check('v. Space held: #btnHeadtube selected before/during/after unchanged (chip never activated), cursor grab while held',
    chip0 === true && chipHold.sel === true && chipAfter === true && chipHold.cursor === 'grab',
    JSON.stringify({ before: chip0, during: chipHold, after: chipAfter }));

  // ---- v6: window blur resets the flag while Space is notionally held — the
  // next plain click places a point again (pan mode cannot get stuck)
  await page.keyboard.down('Space');
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  const placeQ = { x: rectV.x + rectV.w * 0.5, y: rectV.y + rectV.h * 0.45 };
  await clickXY(page, placeQ.x, placeQ.y);   // Space still "held" by the keyboard
  await page.waitForTimeout(150);
  const Ev6 = await exportJSONTo(page, '/tmp/esta-v-blur.json');
  await page.keyboard.up('Space');
  const expQ = { x: (placeQ.x - rectV.x - Tv2.tx) / Tv2.z,
                 y: (placeQ.y - rectV.y - Tv2.ty) / Tv2.z };
  const chip6 = await page.evaluate(() => document.getElementById('btnBar').selected);
  check('v. window blur with Space held: plain click places headtube again (tol 1.5 px) and advances the step — pan mode never sticks',
    Ev6.points.headtube &&
    Math.hypot(Ev6.points.headtube.x - expQ.x, Ev6.points.headtube.y - expQ.y) < 1.5 &&
    chip6 === true,
    JSON.stringify({ got: Ev6.points.headtube, want: expQ, barChip: chip6 }));

  // ---- (x) ROUND-9: rotation-aware JSON (plan §15) — the file carries
  // imageRotationDeg and import maps the incoming points across display
  // orientations (rotation delta about the current image center, same
  // convention as rotateScene) so they land on the SAME physical features.
  // Demo fixture: 1200x800, center (600,400), 1 px = 1 mm — rear (100,700),
  // front (1100,700), BB (500,700), saddle (360,50), tip (410,60),
  // headtube (880,160), bar (970,90).
  const FIXTURE = {
    rear: { x: 100, y: 700 }, front: { x: 1100, y: 700 }, bb: { x: 500, y: 700 },
    saddle: { x: 360, y: 50 }, tip: { x: 410, y: 60 },
    headtube: { x: 880, y: 160 }, bar: { x: 970, y: 90 } };
  const FIX_KEYS = ['rear', 'front', 'bb', 'saddle', 'tip', 'headtube', 'bar'];
  const CTR6 = { x: 600, y: 400 };
  const read4 = () => page.evaluate(() => ({
    e: document.getElementById('outE').textContent,
    d: document.getElementById('outD').textContent,
    s: document.getElementById('outS').textContent,
    h: document.getElementById('outH').textContent }));
  // worst point-to-target distance over every fixture coordinate
  const worstDev = (pts, want) => {
    let worst = 0, k = '';
    for (const key of Object.keys(want)) {
      const p = pts && pts[key];
      const d = p ? Math.hypot(p.x - want[key].x, p.y - want[key].y) : Infinity;
      if (d > worst) { worst = d; k = key; }
    }
    return { worst, k };
  };
  const devDetail = (label, res, pts, want) =>
    label + ' worst=' + (Number.isFinite(res.worst) ? res.worst.toFixed(3) + ' px at ' + res.k : res.k) +
    ' got=' + JSON.stringify(pts && pts[res.k]) + ' want=' + JSON.stringify(want[res.k]);

  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await page.click('#btnDemo');
  await page.waitForTimeout(200);
  // view transform for the on-screen assertions (probe-click solve; the demo
  // restore below resets the view to the identical fitView result)
  const rectX = await getRect(page);
  const Tx = await solveViewTransform(page, rectX, '/tmp/esta-probe-x0.json', 'demo (x)');
  await page.click('#btnDemo');            // restore the full demo scene (view identical)
  await page.waitForTimeout(200);
  const preRead = await read4();           // pre-rotation readouts (x fresh-session baseline)

  // ---- x1: SAME SESSION — rotateScene(3) -> export -> import: every point
  // stays at its on-screen position and the readouts are unchanged. The file
  // and display share the same frame here, so this holds pre-fix too (guard);
  // what is NEW is the export carrying imageRotationDeg ≈ 3.
  await page.evaluate(() => window.rotateScene(3));
  await page.waitForTimeout(150);
  const X1 = await exportJSONTo(page, '/tmp/esta-x1-rot.json');
  const scrX = p => ({ x: p.x * Tx.z + Tx.tx + rectX.x, y: p.y * Tx.z + Tx.ty + rectX.y });
  const scrBefore = FIX_KEYS.map(k => scrX(X1.points[k]));
  const rotRead = await read4();           // readouts right after the rotation
  await page.setInputFiles('#importInput', '/tmp/esta-x1-rot.json');
  await page.waitForTimeout(250);
  const X1b = await exportJSONTo(page, '/tmp/esta-x1-rot-after.json');
  let worstScr = 0;
  for (let i = 0; i < FIX_KEYS.length; i++) {
    const a = scrX(X1b.points[FIX_KEYS[i]]), b = scrBefore[i];
    worstScr = Math.max(worstScr, Math.hypot(a.x - b.x, a.y - b.y));
  }
  check('x. same-session round-trip after rotateScene(3): all 7 points back at their on-screen positions (tol 0.5 px) — worst ' + worstScr.toFixed(3) + ' px',
    worstScr < 0.5, 'worst=' + worstScr.toFixed(3) + ' screen px');
  const x1Read = await read4();
  check('x. same-session import: readouts #outE/#outD/#outS/#outH unchanged (tol .05)',
    ['e', 'd', 's', 'h'].every(k => Math.abs(num(x1Read[k]) - num(rotRead[k])) < 0.05),
    JSON.stringify({ before: rotRead, after: x1Read }));
  check('x. rotated export: version 6 + imageRotationDeg ≈ 3 (tol .001)',
    X1.version === 6 && Number.isFinite(X1.imageRotationDeg) &&
      Math.abs(X1.imageRotationDeg - 3) < 0.001,
    JSON.stringify({ version: X1.version, imageRotationDeg: X1.imageRotationDeg }));

  // ---- x2: FRESH SESSION (the reported bug) — the 3° export imported onto
  // the ORIGINAL photo must land on the same physical features (fixture
  // coords, tol 1 px) with the pre-rotation readouts.
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await page.click('#btnDemo');
  await page.waitForTimeout(200);
  await page.setInputFiles('#importInput', '/tmp/esta-x1-rot.json');
  await page.waitForTimeout(250);
  const X2 = await exportJSONTo(page, '/tmp/esta-x2-fresh.json');
  const d2 = worstDev(X2.points, FIXTURE);
  check('x. FRESH SESSION: 3° export imported onto the original photo lands on the fixture coords (tol 1 px)',
    d2.worst < 1, devDetail('x2', d2, X2.points, FIXTURE));
  const x2Read = await read4();
  check('x. fresh import: eSTA/diagonal match the pre-rotation values (tol .05)',
    Math.abs(num(x2Read.e) - num(preRead.e)) < 0.05 &&
      Math.abs(num(x2Read.d) - num(preRead.d)) < 0.05,
    JSON.stringify({ pre: { e: preRead.e, d: preRead.d }, post: { e: x2Read.e, d: x2Read.d } }));

  // ---- x3: REVERSE — pristine (0°) export imported onto a +3° display: the
  // points rotate INTO the rotated frame, i.e. onto the same features the
  // rotated bitmap shows. BB must hit the exact +3° rotation of (500,700).
  await page.reload({ waitUntil: 'load' });   // self-contained: pristine demo, not x2's state
  await page.waitForTimeout(400);
  await page.click('#btnDemo');
  await page.waitForTimeout(200);
  const X3 = await exportJSONTo(page, '/tmp/esta-x3-pristine.json');   // original photo, rot 0
  check('x. pristine export: version 6 + imageRotationDeg === 0 (tol 1e-9)',
    X3.version === 6 && Number.isFinite(X3.imageRotationDeg) &&
      Math.abs(X3.imageRotationDeg) < 1e-9,
    JSON.stringify({ version: X3.version, imageRotationDeg: X3.imageRotationDeg }));
  await page.evaluate(() => window.rotateScene(3));
  await page.waitForTimeout(150);
  await page.setInputFiles('#importInput', '/tmp/esta-x3-pristine.json');
  await page.waitForTimeout(250);
  const X3b = await exportJSONTo(page, '/tmp/esta-x3-mapped.json');
  const wantRot3 = {};
  for (const k of FIX_KEYS) wantRot3[k] = rotPt(FIXTURE[k], 3, CTR6);
  const d3 = worstDev(X3b.points, wantRot3);
  check('x. REVERSE: 0° export imported onto the +3° display lands at fixture rotated +3° (BB (484.436, 694.355), tol 1 px)',
    d3.worst < 1, devDetail('x3', d3, X3b.points, wantRot3));

  // ---- x4: THE USER'S FLOW with the real Level button — rotate +3°, Level
  // (roll 3 -> 0), then a NON-cancelling rotateScene(2): the export must
  // carry imageRotationDeg ≈ 2, and a fresh session must land on the fixture.
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await page.click('#btnDemo');
  await page.waitForTimeout(200);
  await page.evaluate(() => window.rotateScene(3));
  await page.waitForTimeout(150);
  await page.click('#btnLevel');            // roll 3.0 -> 0 (button enabled at roll 3.0)
  await page.waitForTimeout(200);
  await page.evaluate(() => window.rotateScene(2));
  await page.waitForTimeout(150);
  const X4 = await exportJSONTo(page, '/tmp/esta-x4-level.json');
  check('x. rotateScene(3) -> #btnLevel -> rotateScene(2): export carries imageRotationDeg ≈ 2 (tol .001)',
    Number.isFinite(X4.imageRotationDeg) && Math.abs(X4.imageRotationDeg - 2) < 0.001,
    JSON.stringify({ version: X4.version, imageRotationDeg: X4.imageRotationDeg }));
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await page.click('#btnDemo');
  await page.waitForTimeout(200);
  await page.setInputFiles('#importInput', '/tmp/esta-x4-level.json');
  await page.waitForTimeout(250);
  const X4b = await exportJSONTo(page, '/tmp/esta-x4-fresh.json');
  const d4 = worstDev(X4b.points, FIXTURE);
  check('x. FRESH SESSION: leveled+2° export imported onto the original photo lands on the fixture coords (tol 1 px)',
    d4.worst < 1, devDetail('x4', d4, X4b.points, FIXTURE));

  // ---- x5: v6 round-trip keeps imageRotationDeg (same orientation => every
  // point identical), and a v5 file with NO rotation field behaves as
  // rotation 0 — its points map into the current rotated frame. (The existing
  // p/r/s/u sections keep importing their v1–v4 legacy fixtures unchanged.)
  await page.reload({ waitUntil: 'load' });   // self-contained: pristine demo, not x4's state
  await page.waitForTimeout(400);
  await page.click('#btnDemo');
  await page.waitForTimeout(200);
  const X5 = await exportJSONTo(page, '/tmp/esta-x5-v6.json');
  check('x. v6 round-trip: export has version 6 + finite imageRotationDeg ≈ 0 (tol 1e-9)',
    X5.version === 6 && Number.isFinite(X5.imageRotationDeg) &&
      Math.abs(X5.imageRotationDeg) < 1e-9,
    JSON.stringify({ version: X5.version, imageRotationDeg: X5.imageRotationDeg }));
  await page.setInputFiles('#importInput', '/tmp/esta-x5-v6.json');   // same orientation -> identity
  await page.waitForTimeout(250);
  const X5b = await exportJSONTo(page, '/tmp/esta-x5-v6-after.json');
  check('x. v6 same-orientation round-trip: every point identical (tol .01 px)',
    FIX_KEYS.every(k => X5b.points[k] && X5.points[k] &&
      Math.hypot(X5b.points[k].x - X5.points[k].x, X5b.points[k].y - X5.points[k].y) < 0.01),
    JSON.stringify({ before: X5.points, after: X5b.points }));
  const V5FILE = JSON.parse(JSON.stringify(X5));
  V5FILE.version = 5;
  delete V5FILE.imageRotationDeg;           // legacy v5 file: no rotation field => rotation 0
  fs.writeFileSync('/tmp/esta-x5-v5-norot.json', JSON.stringify(V5FILE, null, 2));
  await page.evaluate(() => window.rotateScene(3));   // display rotated, file says rotation 0
  await page.waitForTimeout(150);
  await page.setInputFiles('#importInput', '/tmp/esta-x5-v5-norot.json');
  await page.waitForTimeout(250);
  const X5c = await exportJSONTo(page, '/tmp/esta-x5-v5-mapped.json');
  const d5 = worstDev(X5c.points, wantRot3);
  const x5Warn = await page.textContent('#warn');
  check('x. v5 file (no rotation field => rotation 0) imported onto the +3° display lands at fixture rotated +3° (tol 1 px), warn clean',
    d5.worst < 1 && !BAD_WARN.test(x5Warn),
    devDetail('x5', d5, X5c.points, wantRot3) + ' warn=' + JSON.stringify(x5Warn));

  // ---- (y) ROUND-10 level-import fixtures (plan §16): two exports of the
  // SAME user photo (PXL_20261020_172714014: 4080x3072; the level transform
  // is a pure rotation about (2040,1536), the image center). The import
  // mapping depends only on bitmap dimensions + stored angles, not pixels, so
  // the photo is a synthetic BLANK 4080x3072 PNG named to match the fixture
  // photoName — NOT the demo (1200x800): a different center would give a
  // spurious mismatch. HEAD maps by R(current − file); §16.1's residual
  // figures (56.6/115.4/100.3 px) belong to the §15.4 TEXT (file − current),
  // not to the shipped code.
  const LB_W = 4080, LB_H = 3072;
  const LB_CTR = { x: LB_W / 2, y: LB_H / 2 };   // (2040,1536) — same as rotateScene uses
  const LB_RES = { e: 73.6, d: 640, s: 181, tipS: 36.5, tipH: 601.9,
                   htS: 539.2, htR: 376, barS: 616.2, barR: 597.3 };
  const LB_KEYS = ['rear', 'front', 'bb', 'saddle', 'tip', 'headtube', 'bar'];
  const lbRotPt = (p, deg) => {               // same center + convention as rotateScene
    const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    const dx = p.x - LB_CTR.x, dy = p.y - LB_CTR.y;
    return { x: LB_CTR.x + dx * c - dy * s, y: LB_CTR.y + dx * s + dy * c };
  };
  const readAll = () => page.evaluate(() => ({
    e: document.getElementById('outE').textContent,
    d: document.getElementById('outD').textContent,
    s: document.getElementById('outS').textContent,
    tipS: document.getElementById('outTipS').textContent,
    tipH: document.getElementById('outTipH').textContent,
    ht: document.getElementById('outHT').textContent,
    bar: document.getElementById('outBar').textContent }));
  const nums = t => (String(t).match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
  // every readout vs the fixture results block at the app's display precision
  const resDev = r => ({
    e: Math.abs(num(r.e) - LB_RES.e), d: Math.abs(num(r.d) - LB_RES.d),
    s: Math.abs(num(r.s) - LB_RES.s),
    tipS: Math.abs(num(r.tipS) - LB_RES.tipS), tipH: Math.abs(num(r.tipH) - LB_RES.tipH),
    htS: Math.abs(nums(r.ht)[0] - LB_RES.htS), htR: Math.abs(nums(r.ht)[1] - LB_RES.htR),
    barS: Math.abs(nums(r.bar)[0] - LB_RES.barS), barR: Math.abs(nums(r.bar)[1] - LB_RES.barR) });
  const resOK = dev => Object.keys(dev).every(k => dev[k] < 0.15);
  const bigUrl = await page.evaluate(() => {   // synthetic blank 4080x3072 bitmap
    const c = document.createElement('canvas');
    c.width = 4080; c.height = 3072;
    const x = c.getContext('2d');
    x.fillStyle = '#404040'; x.fillRect(0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  });
  const LB_PHOTO = '/tmp/PXL_20261020_172714014.png';   // name = fixture photoName
  fs.writeFileSync(LB_PHOTO, Buffer.from(String(bigUrl).split(',')[1], 'base64'));

  // ---- y1: FRESH unrotated photo (rotation 0) + the LEVELED export: every
  // point must land on the unrotated fixture coords and every readout must
  // equal the shared results block.
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await loadPhoto(page, LB_PHOTO);
  await page.setInputFiles('#importInput', LEVEL_ROT);
  await page.waitForTimeout(250);
  const Y1 = await exportJSONTo(page, '/tmp/esta-y1-rot-import.json');
  const dY1 = worstDev(Y1.points, LB_UNROT.points);
  check('y. leveled file onto unrotated photo: all 7 points land on levelbug-unrotated.json coords (tol 0.5 px)',
    LB_KEYS.every(k => Y1.points[k]) && dY1.worst < 0.5,
    devDetail('y1', dY1, Y1.points, LB_UNROT.points));
  const y1Read = await readAll();
  const y1Dev = resDev(y1Read);
  check('y. y1 readouts eSTA 73.6 / diagonal 640 / setback 181 (tol .15)',
    [y1Dev.e, y1Dev.d, y1Dev.s].every(v => v < 0.15),
    JSON.stringify({ readouts: { e: y1Read.e, d: y1Read.d, s: y1Read.s }, dev: y1Dev }));
  check('y. y1 readouts tip setback 36.5 / tip height 601.9 (tol .15)',
    [y1Dev.tipS, y1Dev.tipH].every(v => v < 0.15),
    JSON.stringify({ readouts: { tipS: y1Read.tipS, tipH: y1Read.tipH }, dev: y1Dev }));
  check('y. y1 readouts HT stack 539.2 / reach 376 + bar stack 616.2 / reach 597.3 (tol .15)',
    [y1Dev.htS, y1Dev.htR, y1Dev.barS, y1Dev.barR].every(v => v < 0.15),
    JSON.stringify({ readouts: { ht: y1Read.ht, bar: y1Read.bar }, dev: y1Dev }));
  const y1Warn = await page.textContent('#warn');
  check('y. y1 import warn clean (photoName matches, no measurement warnings)',
    !BAD_WARN.test(y1Warn), 'warn=' + JSON.stringify(y1Warn));

  // ---- y2: the USER's flow — fresh unrotated photo -> import the UNROTATED
  // file first (axles exist -> roll 2.7 -> #btnLevel enabled) -> Level ->
  // re-import the same file: every point must equal R(currentRotationDeg −
  // 0)·p_file, where currentRotationDeg is read from an export taken right
  // after Leveling (exact — no guessing how roll is rounded).
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await loadPhoto(page, LB_PHOTO);
  await page.setInputFiles('#importInput', LEVEL_UNROT);
  await page.waitForTimeout(250);
  const y2Cal = await page.textContent('#calOut');
  const y2LvDisabled = await page.evaluate(() => document.getElementById('btnLevel').disabled);
  check('y. unrotated fixture on fresh photo: #calOut shows roll 2.7 and #btnLevel enabled',
    /roll 2\.7/.test(y2Cal) && y2LvDisabled === false,
    'calOut=' + JSON.stringify(y2Cal) + ' disabled=' + y2LvDisabled);
  await page.click('#btnLevel');
  await page.waitForTimeout(250);
  const Y2 = await exportJSONTo(page, '/tmp/esta-y2-leveled-export.json');
  const curRot = Y2.imageRotationDeg;
  const expRoll = Math.atan2(LB_UNROT.points.front.y - LB_UNROT.points.rear.y,
    LB_UNROT.points.front.x - LB_UNROT.points.rear.x) * 180 / Math.PI;   // +2.659599785…
  check('y. export right after Level: imageRotationDeg = −roll at FULL precision (tol 1e-9, not 3-dp rounded)',
    Number.isFinite(curRot) && Math.abs(curRot + expRoll) < 1e-9 &&
      Math.abs(curRot - Math.round(curRot * 1000) / 1000) > 1e-9,
    JSON.stringify({ imageRotationDeg: curRot, negRoll: -expRoll,
      rounded3: Math.round(curRot * 1000) / 1000 }));
  await page.setInputFiles('#importInput', LEVEL_UNROT);
  await page.waitForTimeout(250);
  const Y2b = await exportJSONTo(page, '/tmp/esta-y2-mapped.json');
  const want2 = {};
  for (const k of LB_KEYS) want2[k] = lbRotPt(LB_UNROT.points[k], curRot);   // current − file = curRot − 0
  const dY2 = worstDev(Y2b.points, want2);
  check('y. leveled photo + unleveled file: every point = R(currentRotationDeg − 0)·p_file (tol 0.5 px)',
    LB_KEYS.every(k => Y2b.points[k]) && dY2.worst < 0.5,
    devDetail('y2', dY2, Y2b.points, want2));
  const dY2r = worstDev(Y2b.points, LB_ROT.points);
  check('y. y2 points coincide with levelbug-rotated.json coords (cross-check, tol 0.1 px)',
    dY2r.worst < 0.1, devDetail('y2rot', dY2r, Y2b.points, LB_ROT.points));
  const y2Dev = resDev(await readAll());
  check('y. y2 readouts still equal the results block after Level + re-import (tol .15)',
    resOK(y2Dev), JSON.stringify(y2Dev));

  // ---- y3: same-orientation import stays the exact identity (fixture-based
  // re-assert alongside the round-9 demo identity checks in section (x)).
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  await loadPhoto(page, LB_PHOTO);
  await page.setInputFiles('#importInput', LEVEL_UNROT);
  await page.waitForTimeout(250);
  const Y3 = await exportJSONTo(page, '/tmp/esta-y3-identity.json');
  const dY3 = worstDev(Y3.points, LB_UNROT.points);
  check('y. same-orientation import is the identity: unrotated file onto unrotated photo, every point verbatim (tol .01 px)',
    LB_KEYS.every(k => Y3.points[k]) && dY3.worst < 0.01,
    devDetail('y3', dY3, Y3.points, LB_UNROT.points));

  // ---- y4: export/import round trip at a NON-ZERO rotation reproduces the
  // measurements (identity re-import in the rotated frame, then a fresh
  // session maps the rotated export back onto the original photo).
  await page.evaluate(() => window.rotateScene(3));
  await page.waitForTimeout(200);
  const Y4 = await exportJSONTo(page, '/tmp/esta-y4-rot3.json');
  check('y. round trip: export at rotation 3 carries full-precision imageRotationDeg ≈ 3 (tol .001)',
    Number.isFinite(Y4.imageRotationDeg) && Math.abs(Y4.imageRotationDeg - 3) < 0.001,
    JSON.stringify({ imageRotationDeg: Y4.imageRotationDeg }));
  await page.setInputFiles('#importInput', '/tmp/esta-y4-rot3.json');
  await page.waitForTimeout(250);
  const Y4b = await exportJSONTo(page, '/tmp/esta-y4-rot3-reimport.json');
  const dY4 = worstDev(Y4b.points, Y4.points);
  check('y. round trip: same-display re-import of the 3° export is the identity (tol .01 px)',
    LB_KEYS.every(k => Y4b.points[k]) && dY4.worst < 0.01,
    devDetail('y4', dY4, Y4b.points, Y4.points));
  const y4Dev = resDev(await readAll());
  check('y. round trip at rotation 3: readouts reproduce the results block (tol .15)',
    resOK(y4Dev), JSON.stringify(y4Dev));
  await page.reload({ waitUntil: 'load' });   // fresh session: original photo orientation
  await page.waitForTimeout(400);
  await loadPhoto(page, LB_PHOTO);
  await page.setInputFiles('#importInput', '/tmp/esta-y4-rot3.json');
  await page.waitForTimeout(250);
  const Y4c = await exportJSONTo(page, '/tmp/esta-y4-back.json');
  const dY4c = worstDev(Y4c.points, LB_UNROT.points);
  check('y. round trip: 3° export imported onto the fresh photo maps back to the unrotated fixture coords (tol 0.5 px)',
    LB_KEYS.every(k => Y4c.points[k]) && dY4c.worst < 0.5,
    devDetail('y4c', dY4c, Y4c.points, LB_UNROT.points));
  const y4cDev = resDev(await readAll());
  check('y. round trip: fresh-session readouts reproduce the results block (tol .15)',
    resOK(y4cDev), JSON.stringify(y4cDev));

  // ================= (z) ROUND-11: multi-bike tabs + local persistence (§17.5)
  // Fresh-storage start: wipe the tabs index/scenes + the IDB database, reload
  // -> the app's first-ever-load invariant, then build three tabs on three
  // DIFFERENT synthetic photos (640x480 wheelbase, 800x400 diagonal+tip,
  // 480x640 wheelbase) with fixture-exact numbers, prove persistence (IDB
  // direct read + localStorage mirror), rename/duplicate/delete semantics,
  // the leveled rotation round trip, strip input safety, both degradation
  // paths (open() failure + QuotaExceededError), and the zero-tab guard.
  const Z_PTS_A = { rear: { x: 100, y: 300 }, front: { x: 500, y: 300 },
                    bb: { x: 300, y: 300 }, saddle: { x: 240, y: 120 } };
  const Z_PTS_B = { rear: { x: 150, y: 200 }, front: { x: 650, y: 200 },
                    bb: { x: 400, y: 200 }, saddle: { x: 340, y: 60 }, tip: { x: 390, y: 50 } };
  const Z_PTS_C = { rear: { x: 120, y: 320 }, front: { x: 520, y: 320 },
                    bb: { x: 320, y: 320 }, saddle: { x: 260, y: 140 } };
  // Expectations computed with the typed geometry module from the fixtures.
  // (axle 400px @1000mm -> 2.5 px/mm; B: |S-BB| 152.315px @620mm -> 4.0705 px/mm)
  const Z_A = { e: 71.56505117707799, d: 474.3416490252569, s: 150 };
  const Z_B = { e: 66.80140948635182, d: 620, s: 244.22996511908391,
                tipS: 40.704994186513986, tipH: 611.9302416858111 };
  const Z_C = { e: 71.56505117707799, d: 464.85481604475183, s: 147 };
  const ZA = '/tmp/esta-z-a.json', ZB = '/tmp/esta-z-b.json', ZC = '/tmp/esta-z-c.json';
  const zKeys = (o, extra) => Object.assign({ rear: null, front: null, bb: null, saddle: null }, o, extra || {});
  fs.writeFileSync(ZA, JSON.stringify({
    version: 6, tool: 'esta-photo-tool', photoName: 'zphoto-a', imageRotationDeg: 0,
    wheelbaseMm: 1000, calibration: { source: 'wheelbase', diagonalMm: null },
    points: zKeys(Z_PTS_A),
    results: { eSTA: 71.6, diagonalMm: 474.3, setbackMm: 150.0, heightMm: 474.3, rollDeg: 0 } }, null, 2));
  fs.writeFileSync(ZB, JSON.stringify({
    version: 6, tool: 'esta-photo-tool', photoName: 'zphoto-b', imageRotationDeg: 0,
    wheelbaseMm: 2035, calibration: { source: 'diagonal', diagonalMm: 620 },
    points: Object.assign(zKeys(Z_PTS_B), { headtube: null, bar: null }),
    results: { eSTA: 66.8, diagonalMm: 620.0, setbackMm: 244.2, heightMm: 620.0, rollDeg: 0,
               tipSetbackMm: 40.7, tipHeightMm: 611.9 } }, null, 2));
  fs.writeFileSync(ZC, JSON.stringify({
    version: 6, tool: 'esta-photo-tool', photoName: 'zphoto-c', imageRotationDeg: 0,
    wheelbaseMm: 980, calibration: { source: 'wheelbase', diagonalMm: null },
    points: zKeys(Z_PTS_C),
    results: { eSTA: 71.6, diagonalMm: 464.9, setbackMm: 147.0, heightMm: 464.9, rollDeg: 0 } }, null, 2));

  await clearTabs(page);
  let zTabs = await readTabStrip(page);
  let zSt = await readOut(page);
  const zChoosing = await page.locator('#bikeSourceChooser').isVisible() &&
    await page.locator('#btnChoosePhoto').isEnabled() &&
    await page.locator('#btnChooseManual').isEnabled();
  check('z. fresh load: an active empty bike offers photo and manual entry',
    zTabs.length === 1 && zTabs[0].active && zChoosing && zSt.e === '\u2014',
    JSON.stringify({ tabs: zTabs, choosing: zChoosing, e: zSt.e }));

  // ---- z1: three tabs, three different synthetic photos, fixture scenes ----
  await makeSynthPhoto(page, '/tmp/zphoto-a.png', 640, 480, '#334d66');
  await makeSynthPhoto(page, '/tmp/zphoto-b.png', 800, 400, '#4d3344');
  await makeSynthPhoto(page, '/tmp/zphoto-c.png', 480, 640, '#334d44');
  let zSeq = await page.evaluate(() => window.__estaPhotoSeq || 0);
  const [zFcA] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 3000 }).catch(() => null),
    (async () => { await page.click('#btnNewBike'); await page.click('#btnChoosePhoto'); })() ]);
  if (zFcA) await zFcA.setFiles('/tmp/zphoto-a.png');
  else await page.setInputFiles('#fileInput', '/tmp/zphoto-a.png');
  await waitPhotoLoaded(page, zSeq);
  await page.setInputFiles('#importInput', ZA);
  await page.waitForTimeout(250);
  let zOut = await readOut(page);
  check('z. tab A (640x480, wheelbase 1000): readouts eSTA 71.6 / diagonal 474.3 / setback 150.0 (tol .05/.1/.1)',
    Math.abs(num(zOut.e) - Z_A.e) < 0.05 && Math.abs(num(zOut.d) - Z_A.d) < 0.1 &&
      Math.abs(num(zOut.s) - Z_A.s) < 0.1, JSON.stringify(zOut));
  zTabs = await readTabStrip(page);
  check('z. + New bike: photo base name becomes the tab name, label carries the live eSTA "zphoto-a - 71.6°"',
    zTabs.length === 2 && zTabs[1].active && zTabs[1].label === 'zphoto-a - 71.6°',
    JSON.stringify(zTabs));

  zSeq = await page.evaluate(() => window.__estaPhotoSeq || 0);
  const [zFcB] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 3000 }).catch(() => null),
    (async () => { await page.click('#btnNewBike'); await page.click('#btnChoosePhoto'); })() ]);
  if (zFcB) await zFcB.setFiles('/tmp/zphoto-b.png');
  else await page.setInputFiles('#fileInput', '/tmp/zphoto-b.png');
  await waitPhotoLoaded(page, zSeq);
  await page.setInputFiles('#importInput', ZB);
  await page.waitForTimeout(250);
  zOut = await readOut(page);
  check('z. tab B (800x400, diagonal mode 620 + tip): readouts eSTA 66.8 / diagonal 620.0 / setback 244.2 / tip 40.7 + 611.9 (tol .05/.1)',
    Math.abs(num(zOut.e) - Z_B.e) < 0.05 && Math.abs(num(zOut.d) - Z_B.d) < 0.1 &&
      Math.abs(num(zOut.s) - Z_B.s) < 0.1 && Math.abs(num(zOut.tipS) - Z_B.tipS) < 0.1 &&
      Math.abs(num(zOut.tipH) - Z_B.tipH) < 0.1, JSON.stringify(zOut));
  zTabs = await readTabStrip(page);
  check('z. tab B label "zphoto-b - 66.8°"',
    zTabs.length === 3 && zTabs[2].active && zTabs[2].label === 'zphoto-b - 66.8°',
    JSON.stringify(zTabs));

  zSeq = await page.evaluate(() => window.__estaPhotoSeq || 0);
  const [zFcC] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 3000 }).catch(() => null),
    (async () => { await page.click('#btnNewBike'); await page.click('#btnChoosePhoto'); })() ]);
  if (zFcC) await zFcC.setFiles('/tmp/zphoto-c.png');
  else await page.setInputFiles('#fileInput', '/tmp/zphoto-c.png');
  await waitPhotoLoaded(page, zSeq);
  await page.setInputFiles('#importInput', ZC);
  await page.waitForTimeout(250);
  zOut = await readOut(page);
  check('z. tab C (480x640, wheelbase 980): SAME eSTA as A (71.6) but distinct calibration numbers — diagonal 464.9 / setback 147.0 (tol .05/.1)',
    Math.abs(num(zOut.e) - Z_C.e) < 0.05 && Math.abs(num(zOut.d) - Z_C.d) < 0.1 &&
      Math.abs(num(zOut.s) - Z_C.s) < 0.1 && num(zOut.d) !== num(zOut.d) + 1 &&
      Math.abs(num(zOut.d) - Z_A.d) > 5, JSON.stringify(zOut));
  zTabs = await readTabStrip(page);
  check('z. tab C label "zphoto-c - 71.6°"',
    zTabs.length === 4 && zTabs[3].active && zTabs[3].label === 'zphoto-c - 71.6°',
    JSON.stringify(zTabs));

  // ---- z2: storage evidence — IDB primary (direct store read) + LS mirror ----
  await page.waitForTimeout(700);   // 400 ms autosave debounce + write settles
  const zIdb = await idbTabRecords(page);
  console.log('z. IDB store dump (direct object-store read on ' + PAGE_URL.split(':')[0] +
    '): ' + JSON.stringify(zIdb));
  check('z. IndexedDB really used on file:// (direct object-store read): exactly 3 tab records, each with a non-empty photo blob AND a scene with eSTA',
    !!zIdb.records && zIdb.records.length === 3 &&
      zIdb.records.every((r) => r.hasPhoto && r.blobSize > 0 && r.hasScene && r.eSTA != null) &&
      zIdb.records.some((r) => r.blobType === 'image/png'),
    JSON.stringify(zIdb));
  const zLs = await page.evaluate(() => ({
    index: localStorage.getItem('esta.tabs.index.v1'),
    sceneKeys: Object.keys(localStorage).filter((k) => k.indexOf('esta.tabs.scene.') === 0).length }));
  check('z. localStorage mirror present alongside: index lists all 3 tab names + exactly one scene JSON key per non-empty tab',
    zLs.sceneKeys === 3 && /zphoto-a/.test(zLs.index) && /zphoto-b/.test(zLs.index) &&
      /zphoto-c/.test(zLs.index), JSON.stringify(zLs));

  // ---- z3: switching tabs shows the right scene + exact numbers, round trip --
  await page.click('#bikeTabs md-primary-tab[data-tab-id="' + zIdOf(zTabs, 'zphoto-a') + '"]');
  await page.waitForTimeout(700);
  const zOutA1 = await readOut(page);
  const zExpA = await exportJSONTo(page, '/tmp/esta-z-a-live.json');
  check('z. switch -> A: readouts 71.6/474.3/150.0 AND all 4 points equal the A fixture (tol .5 px)',
    Math.abs(num(zOutA1.e) - Z_A.e) < 0.05 && Math.abs(num(zOutA1.d) - Z_A.d) < 0.1 &&
      Math.abs(num(zOutA1.s) - Z_A.s) < 0.1 &&
      zPtDev(zExpA.points, Z_PTS_A, ['rear', 'front', 'bb', 'saddle']) < 0.5,
    JSON.stringify({ out: zOutA1, dev: zPtDev(zExpA.points, Z_PTS_A, ['rear', 'front', 'bb', 'saddle']) }));
  await page.click('#bikeTabs md-primary-tab[data-tab-id="' + zIdOf(zTabs, 'zphoto-b') + '"]');
  await page.waitForTimeout(700);
  const zOutB1 = await readOut(page);
  const zExpB = await exportJSONTo(page, '/tmp/esta-z-b-live.json');
  check('z. switch -> B: readouts 66.8/620.0/244.2 + tip 40.7/611.9 AND all 5 points equal the B fixture (tol .5 px)',
    Math.abs(num(zOutB1.e) - Z_B.e) < 0.05 && Math.abs(num(zOutB1.d) - Z_B.d) < 0.1 &&
      Math.abs(num(zOutB1.s) - Z_B.s) < 0.1 && Math.abs(num(zOutB1.tipS) - Z_B.tipS) < 0.1 &&
      Math.abs(num(zOutB1.tipH) - Z_B.tipH) < 0.1 &&
      zPtDev(zExpB.points, Z_PTS_B, ['rear', 'front', 'bb', 'saddle', 'tip']) < 0.5,
    JSON.stringify({ out: zOutB1 }));
  await page.click('#bikeTabs md-primary-tab[data-tab-id="' + zIdOf(zTabs, 'zphoto-a') + '"]');
  await page.waitForTimeout(700);
  const zOutA2 = await readOut(page);
  check('z. switch A -> B -> A: A\'s readout STRINGS byte-identical to the first visit (no drift)',
    zOutA2.e === zOutA1.e && zOutA2.d === zOutA1.d && zOutA2.s === zOutA1.s,
    JSON.stringify({ first: [zOutA1.e, zOutA1.d, zOutA1.s], again: [zOutA2.e, zOutA2.d, zOutA2.s] }));

  // ---- z4: page.reload() -> tabs/names/scenes/readouts/active all survive ---
  await page.click('#bikeTabs md-primary-tab[data-tab-id="' + zIdOf(zTabs, 'zphoto-b') + '"]');
  await page.waitForTimeout(700);
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(1200);   // hydrate + active photo decode
  zTabs = await readTabStrip(page);
  zOut = await readOut(page);
  check('z. reload: 4 tabs persist with names + eSTA labels (Bike 1, zphoto-a, zphoto-b, zphoto-c) and the previously active tab (zphoto-b) is restored',
    zTabs.length === 4 &&
      zTabs.map((t) => t.label.split(' - ')[0]).join(',') === 'Bike 1,zphoto-a,zphoto-b,zphoto-c' &&
      zTabs[2].active && zTabs[2].label === 'zphoto-b - 66.8°' &&
      zTabs[1].label === 'zphoto-a - 71.6°' && zTabs[3].label === 'zphoto-c - 71.6°',
    JSON.stringify(zTabs));
  const zExpB2 = await exportJSONTo(page, '/tmp/esta-z-b-reload.json');
  check('z. reload: restored tab shows its exact numbers (66.8/620.0/244.2) and point coords (tol .5 px), photo shown, no notice',
    Math.abs(num(zOut.e) - Z_B.e) < 0.05 && Math.abs(num(zOut.d) - Z_B.d) < 0.1 &&
      Math.abs(num(zOut.s) - Z_B.s) < 0.1 && zOut.drop === 'none' && zOut.notice === '' &&
      zPtDev(zExpB2.points, Z_PTS_B, ['rear', 'front', 'bb', 'saddle', 'tip']) < 0.5,
    JSON.stringify({ out: zOut, dev: zPtDev(zExpB2.points, Z_PTS_B, ['rear', 'front', 'bb', 'saddle', 'tip']) }));

  // ---- z5: rename via the inline input — Enter commits, Escape cancels ------
  await page.click('#btnTabMenu');
  await page.waitForTimeout(120);
  let zMenu = await page.evaluate(() => ({
    open: !document.getElementById('tabMenu').hidden,
    renameVisible: !document.getElementById('tabRenameInput').hidden }));
  await page.click('#tabMenu [data-act="rename"]');
  await page.waitForTimeout(120);
  zMenu.renameVisible = await page.evaluate(() => !document.getElementById('tabRenameInput').hidden);
  check('z. #btnTabMenu opens #tabMenu; Rename shows the inline #tabRenameInput prefilled',
    zMenu.open && zMenu.renameVisible &&
      (await page.inputValue('#tabRenameInput')) === 'zphoto-b',
    JSON.stringify(zMenu));
  await page.fill('#tabRenameInput', 'Endurance');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
  zTabs = await readTabStrip(page);
  check('z. rename Enter commits: label becomes "Endurance - 66.8°", menu closed',
    zTabs[2].active && zTabs[2].label === 'Endurance - 66.8°' &&
      (await page.evaluate(() => document.getElementById('tabMenu').hidden)),
    JSON.stringify(zTabs));
  await page.click('#btnTabMenu');
  await page.waitForTimeout(120);
  await page.click('#tabMenu [data-act="rename"]');
  await page.waitForTimeout(120);
  await page.fill('#tabRenameInput', 'Ghost');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  zTabs = await readTabStrip(page);
  check('z. rename Escape cancels: name unchanged, input + menu closed',
    zTabs[2].label === 'Endurance - 66.8°' &&
      (await page.evaluate(() => document.getElementById('tabMenu').hidden &&
        document.getElementById('tabRenameInput').hidden)),
    JSON.stringify(zTabs));

  // ---- z6: duplicate — right after the source, "<name> copy", active --------
  await page.click('#btnTabMenu');
  await page.waitForTimeout(120);
  await page.click('#tabMenu [data-act="duplicate"]');
  await page.waitForTimeout(700);
  zTabs = await readTabStrip(page);
  const zOutDup = await readOut(page);
  check('z. duplicate: inserted right after the source, named "Endurance copy", made ACTIVE, scene+photo restored (eSTA 66.8, photo shown)',
    zTabs.length === 5 &&
      zTabs.map((t) => t.label.split(' - ')[0]).join(',') ===
        'Bike 1,zphoto-a,Endurance,Endurance copy,zphoto-c' &&
      zTabs[3].active && zTabs[3].label === 'Endurance copy - 66.8°' &&
      Math.abs(num(zOutDup.e) - Z_B.e) < 0.05 && zOutDup.drop === 'none',
    JSON.stringify({ tabs: zTabs, out: zOutDup }));

  // ---- z7: rotation-awareness survives the tab round trip (§17.5 #4) -------
  // New tab on the round-10 4080x3072 photo, import the UNROTATED fixture
  // (roll 2.66 -> #btnLevel), Level it (rotation != 0), save, reload: identical
  // measurements AND identical point coordinates + full-precision rotation.
  zSeq = await page.evaluate(() => window.__estaPhotoSeq || 0);
  const [zFcL] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 3000 }).catch(() => null),
    (async () => { await page.click('#btnNewBike'); await page.click('#btnChoosePhoto'); })() ]);
  if (zFcL) await zFcL.setFiles(LB_PHOTO);
  else await page.setInputFiles('#fileInput', LB_PHOTO);
  await waitPhotoLoaded(page, zSeq, 30000);
  await page.setInputFiles('#importInput', LEVEL_UNROT);
  await page.waitForTimeout(300);
  const zLvlDisabled = await page.evaluate(() => document.getElementById('btnLevel').disabled);
  check('z. rotation setup: unrotated LB fixture imported, #btnLevel enabled', zLvlDisabled === false,
    'disabled=' + zLvlDisabled);
  await page.click('#btnLevel');
  await page.waitForTimeout(400);
  const zRot0 = await exportJSONTo(page, '/tmp/esta-z-rot-before.json');
  const zRotOut0 = await readAll();
  check('z. rotation setup: tab saved while leveled — imageRotationDeg != 0 (tol .01)',
    Number.isFinite(zRot0.imageRotationDeg) && Math.abs(zRot0.imageRotationDeg) > 0.01,
    JSON.stringify({ imageRotationDeg: zRot0.imageRotationDeg }));
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(2000);   // hydrate + 4080x3072 photo decode
  zTabs = await readTabStrip(page);
  const zRot1 = await exportJSONTo(page, '/tmp/esta-z-rot-after.json');
  const zRotOut1 = await readAll();
  const zRotDev = zPtDev(zRot1.points, zRot0.points, LB_KEYS);
  check('z. leveled tab round trip: all 7 points identical after reload (tol .5 px) + imageRotationDeg identical (tol 1e-9)',
    zRotDev < 0.5 && Math.abs(zRot1.imageRotationDeg - zRot0.imageRotationDeg) < 1e-9,
    JSON.stringify({ worstDevPx: zRotDev, rot0: zRot0.imageRotationDeg, rot1: zRot1.imageRotationDeg }));
  check('z. leveled tab round trip: ALL readouts byte-identical after reload AND equal the LB results block (tol .15)',
    ['e', 'd', 's', 'tipS', 'tipH', 'ht', 'bar'].every((k) => zRotOut1[k] === zRotOut0[k]) &&
      resOK(resDev(zRotOut1)),
    JSON.stringify({ before: zRotOut0, after: zRotOut1, dev: resDev(zRotOut1) }));
  check('z. reload with 6 tabs: rename persisted ("Endurance"), active tab is the leveled PXL tab with its photo',
    zTabs.length === 6 && zTabs.some((t) => t.label.split(' - ')[0] === 'Endurance') &&
      zTabs[5].active && zTabs[5].label.split(' - ')[0] === 'PXL_20261020_172714014' &&
      (await readOut(page)).drop === 'none',
    JSON.stringify(zTabs));

  // ---- z8: the strip must not steal canvas input ----------------------------
  const zActBefore = (zTabs.find((t) => t.active) || {}).id;
  await page.evaluate(() => {
    const a = document.querySelector('#bikeTabs md-primary-tab[active]');
    if (a) a.focus();
  });
  const zFocus = await page.evaluate(() => document.activeElement &&
    document.activeElement.tagName);
  await page.keyboard.down('Space');
  const zCur = await page.evaluate(() => getComputedStyle(document.getElementById('canvas')).cursor);
  const zActSpace = await page.evaluate(() => {
    const a = document.querySelector('#bikeTabs md-primary-tab[active]');
    return a && a.getAttribute('data-tab-id');
  });
  await page.keyboard.up('Space');
  await page.waitForTimeout(150);
  const zFocusAfter = await page.evaluate(() => document.activeElement === document.body);
  check('z. Space with a focused md-primary-tab: tab NOT activated, canvas enters pan mode (grab cursor), focused control blurred (arrows keep nudging)',
    zFocus === 'MD-PRIMARY-TAB' && zActSpace === zActBefore && zCur === 'grab' && zFocusAfter,
    JSON.stringify({ focus: zFocus, active: [zActBefore, zActSpace], cursor: zCur, bodyFocused: zFocusAfter }));

  // ---- z9: degradation A — indexedDB.open() fails; localStorage rescues ------
  await page.addInitScript(() => {
    try {
      // mode selected by URL hash so later navigations can switch modes;
      // inert ('off') on the suite's normal file:// URL.
      window.__idbMode = location.hash === '#fail' ? 'fail'
        : location.hash === '#quota' ? 'quota' : 'off';
      const realIDB = window.indexedDB;
      Object.defineProperty(window, 'indexedDB', {
        configurable: true,
        get() {
          if (window.__idbMode === 'fail') {
            return {
              open() { throw new Error('stubbed: indexedDB.open unavailable'); },
              deleteDatabase() { return {}; }
            };
          }
          return realIDB;
        }
      });
      const realPut = IDBObjectStore.prototype.put;
      Object.defineProperty(IDBObjectStore.prototype, 'put', {
        configurable: true,
        value: function () {
          if (window.__idbMode === 'quota') {
            const err = new Error('stubbed: quota exceeded');
            err.name = 'QuotaExceededError';
            throw err;
          }
          return realPut.apply(this, arguments);
        }
      });
    } catch (e) { /* if the stub cannot install, the z checks below will show it */ }
  });
  const zErrsBefore = pageErrors.length;
  // NOTE: a goto that differs ONLY by #hash is a same-document navigation —
  // init scripts would NOT re-run. Route via about:blank so each mode switch
  // is an unambiguous full load with the stub's init script active.
  await page.goto('about:blank');
  await page.goto(PAGE_URL + '#fail', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  zTabs = await readTabStrip(page);
  zSt = await readOut(page);
  const zDeg1 = await readAll();
  check('z. IDB open() failure: no crash, one-line degradation notice, tabs + full LB numbers restored from the localStorage mirror (tol .15)',
    pageErrors.length === zErrsBefore && zSt.notice !== '' && zTabs.length === 6 &&
      resOK(resDev(zDeg1)),
    JSON.stringify({ notice: zSt.notice, tabs: zTabs.length, dev: resDev(zDeg1),
      newErrors: pageErrors.slice(zErrsBefore) }));
  check('z. IDB failure: photo-less restore shows #drop with the re-load invitation',
    zSt.drop !== 'none' && /load it again/.test(zSt.notice),
    JSON.stringify({ drop: zSt.drop, notice: zSt.notice }));
  await page.click('#bikeTabs md-primary-tab[data-tab-id="' + zIdOf(zTabs, 'zphoto-a') + '"]');
  await page.waitForTimeout(500);
  zSt = await readOut(page);
  check('z. IDB failure: switching to zphoto-a restores ITS numbers without a photo (71.6/474.3/150.0) + notice names the tab to re-load',
    Math.abs(num(zSt.e) - Z_A.e) < 0.05 && Math.abs(num(zSt.d) - Z_A.d) < 0.1 &&
      zSt.drop !== 'none' && /Photo for .zphoto-a.|zphoto-a/.test(zSt.notice),
    JSON.stringify(zSt));
  zSeq = await page.evaluate(() => window.__estaPhotoSeq || 0);
  await page.setInputFiles('#fileInput', '/tmp/zphoto-a.png');
  await waitPhotoLoaded(page, zSeq);
  await page.waitForTimeout(300);
  const zReA = await exportJSONTo(page, '/tmp/esta-z-degraded-reload.json');
  zSt = await readOut(page);
  check('z. IDB failure: re-loading that photo re-applies its saved markers (tol .5 px) and clears the notice',
    zPtDev(zReA.points, Z_PTS_A, ['rear', 'front', 'bb', 'saddle']) < 0.5 && zSt.notice === '' &&
      zSt.drop === 'none',
    JSON.stringify({ dev: zPtDev(zReA.points, Z_PTS_A, ['rear', 'front', 'bb', 'saddle']),
      notice: zSt.notice, drop: zSt.drop }));

  // ---- z10: degradation B — QuotaExceededError on the write ----------------
  await page.goto('about:blank');
  await page.goto(PAGE_URL + '#quota', { waitUntil: 'load' });
  await page.waitForTimeout(1200);   // open() works here: photo restores from IDB
  await page.setInputFiles('#importInput', ZA);   // scene change -> debounced put -> throws
  await page.waitForTimeout(900);
  zSt = await readOut(page);
  check('z. QuotaExceededError on write: friendly one-line notice names the failing tab, readouts intact (71.6)',
    /Storage full/.test(zSt.notice) && /zphoto-a/.test(zSt.notice) &&
      Math.abs(num(zSt.e) - Z_A.e) < 0.05, JSON.stringify(zSt));
  const zLsQ = await page.evaluate(() => ({
    index: !!localStorage.getItem('esta.tabs.index.v1'),
    scenes: Object.keys(localStorage).filter((k) => k.indexOf('esta.tabs.scene.') === 0).length }));
  check('z. quota failure keeps the metadata: localStorage index + scene mirror still written for the 5 non-empty tabs',
    zLsQ.index && zLsQ.scenes >= 4, JSON.stringify(zLsQ));
  await page.click('#btnFront');
  const zRq = await getRect(page);
  await clickXY(page, zRq.x + zRq.w * 0.6, zRq.y + zRq.h * 0.4);
  await page.waitForTimeout(250);
  const zQuotaExp = await exportJSONTo(page, '/tmp/esta-z-quota.json');
  check('z. quota failure: session still usable — marker placement lands, front moved off the fixture spot, no pageerrors',
    !!zQuotaExp.points.front &&
      Math.hypot(zQuotaExp.points.front.x - Z_PTS_A.front.x, zQuotaExp.points.front.y - Z_PTS_A.front.y) > 20 &&
      pageErrors.length === zErrsBefore,
    JSON.stringify({ front: zQuotaExp.points.front, newErrors: pageErrors.slice(zErrsBefore) }));

  // ---- z11: stub off again -> healthy storage, full restore re-verified -----
  await page.setInputFiles('#importInput', ZA);   // re-sync the mirror to the fixture
  await page.waitForTimeout(700);
  await page.goto('about:blank');
  await page.goto(PAGE_URL, { waitUntil: 'load' });   // no hash -> stub mode 'off'
  await page.waitForTimeout(1200);
  zTabs = await readTabStrip(page);
  zOut = await readOut(page);
  check('z. stub off: healthy storage again — 6 tabs, active zphoto-a photo+scene restored (71.6), notice clear',
    zTabs.length === 6 && zTabs[1].active && zTabs[1].label === 'zphoto-a - 71.6°' &&
      Math.abs(num(zOut.e) - Z_A.e) < 0.05 && zOut.drop === 'none' && zOut.notice === '',
    JSON.stringify({ tabs: zTabs, out: zOut }));

  // ---- z12: delete semantics + zero-tab guard (§17.4) ----------------------
  // (a) deleting a NON-active tab must leave the current scene untouched
  const zBeforeDel = await exportJSONTo(page, '/tmp/esta-z-del-before.json');
  const zOutBeforeDel = await readOut(page);
  const zActiveId = (zTabs.find((t) => t.active) || {}).id;
  await page.click('#bikeTabs md-primary-tab[data-tab-id="' + zIdOf(zTabs, 'zphoto-c') + '"]', { button: 'right' });
  await page.waitForTimeout(150);
  await page.click('#tabMenu [data-act="delete"]');
  await page.waitForTimeout(300);
  zTabs = await readTabStrip(page);
  const zAfterDel = await exportJSONTo(page, '/tmp/esta-z-del-after.json');
  const zOutAfterDel = await readOut(page);
  check('z. deleting a NON-active tab: strip drops to 5 tabs, active tab + scene COMPLETELY untouched (same active id, points tol .01, readout strings byte-identical)',
    zTabs.length === 5 && (zTabs.find((t) => t.active) || {}).id === zActiveId &&
      !zTabs.some((t) => t.label.split(' - ')[0] === 'zphoto-c') &&
      zPtDev(zAfterDel.points, zBeforeDel.points, ['rear', 'front', 'bb', 'saddle']) < 0.01 &&
      zOutAfterDel.e === zOutBeforeDel.e && zOutAfterDel.d === zOutBeforeDel.d &&
      zOutAfterDel.s === zOutBeforeDel.s,
    JSON.stringify({ tabs: zTabs, dev: zPtDev(zAfterDel.points, zBeforeDel.points,
      ['rear', 'front', 'bb', 'saddle']) }));
  // (b) deleting the ACTIVE tab selects the PREVIOUS neighbour
  await page.click('#bikeTabs md-primary-tab[data-tab-id="' + zIdOf(zTabs, 'Endurance') + '"]');
  await page.waitForTimeout(700);
  const zOutEnd = await readOut(page);
  check('z. setup: Endurance tab active with its numbers (66.8)',
    Math.abs(num(zOutEnd.e) - Z_B.e) < 0.05, JSON.stringify(zOutEnd));
  await page.click('#btnTabMenu');
  await page.waitForTimeout(120);
  await page.click('#tabMenu [data-act="delete"]');
  await page.waitForTimeout(700);
  zTabs = await readTabStrip(page);
  zOut = await readOut(page);
  check('z. deleting the ACTIVE tab selects the PREVIOUS neighbour (zphoto-a) and restores ITS scene (71.6/474.3)',
    zTabs.length === 4 && zTabs[1].active && zTabs[1].label === 'zphoto-a - 71.6°' &&
      Math.abs(num(zOut.e) - Z_A.e) < 0.05 && Math.abs(num(zOut.d) - Z_A.d) < 0.1,
    JSON.stringify({ tabs: zTabs, out: zOut }));
  // (c) deleting the FIRST active tab falls forward to the NEXT one
  await page.click('#bikeTabs md-primary-tab[data-tab-id="' + zIdOf(zTabs, 'Bike 1') + '"]');
  await page.waitForTimeout(400);
  await page.click('#btnTabMenu');
  await page.waitForTimeout(120);
  await page.click('#tabMenu [data-act="delete"]');
  await page.waitForTimeout(700);
  zTabs = await readTabStrip(page);
  zOut = await readOut(page);
  check('z. deleting the FIRST active tab falls forward to the NEXT (zphoto-a) and restores its scene',
    zTabs.length === 3 && zTabs[0].active && zTabs[0].label === 'zphoto-a - 71.6°' &&
      Math.abs(num(zOut.e) - Z_A.e) < 0.05,
    JSON.stringify({ tabs: zTabs, out: zOut }));
  // (d) cascade to exactly one tab (never zero)
  await page.click('#btnTabMenu');
  await page.waitForTimeout(120);
  await page.click('#tabMenu [data-act="delete"]');   // active -> next = Endurance copy
  await page.waitForTimeout(700);
  await page.click('#btnTabMenu');
  await page.waitForTimeout(120);
  await page.click('#tabMenu [data-act="delete"]');   // active -> next = PXL
  await page.waitForTimeout(900);
  zTabs = await readTabStrip(page);
  // (e) zero-tab guard: delete is disabled/refused on the last tab
  await page.click('#btnTabMenu');
  await page.waitForTimeout(150);
  const zDelState = await page.evaluate(() => ({
    menuOpen: !document.getElementById('tabMenu').hidden,
    disabled: document.querySelector('#tabMenu [data-act="delete"]') ?
      document.querySelector('#tabMenu [data-act="delete"]').classList.contains('disabled') : null }));
  check('z. delete cascade ends at exactly ONE tab (never zero): last tab is the PXL scene, Delete disabled in its open menu',
    zTabs.length === 1 && zTabs[0].label.split(' - ')[0] === 'PXL_20261020_172714014' &&
      zTabs[0].active && zDelState.menuOpen && zDelState.disabled === true,
    JSON.stringify({ tabs: zTabs, del: zDelState }));
  await page.click('#tabMenu [data-act="delete"]');
  await page.waitForTimeout(300);
  zTabs = await readTabStrip(page);
  zSt = await readOut(page);
  check('z. zero-tab guard: clicking the disabled Delete refuses, tab count stays 1, one-line notice explains',
    zTabs.length === 1 && /only bike/.test(zSt.notice),
    JSON.stringify({ tabs: zTabs, notice: zSt.notice }));

  // ============ (w) ROUND-12: Compare tab — BB-aligned, mm-matched overlay (§18.4)
  // Ground truth is INDEPENDENT of the app's own layout numbers: the documented
  // compare rule (fold-up calibration from the STORED scene, local mm
  // x = −setback / y = height, one common PX, margin 44, union auto-fit) is
  // re-implemented here from fixture scenes with src/domain/geometry.ts
  // (G), and the alignment/scale claims are proved by getImageData colour
  // probes on the live canvas — not by reading the hook's layout back.
  const wFold = r => (r > 90 ? r - 180 : r <= -90 ? r + 180 : r);
  const wSceneCal = (scene) => {
    const c = G.calibration(scene.points.rear, scene.points.front, scene.wheelbaseMm);
    const up = c.up.y > 0 ? { x: -c.up.x, y: -c.up.y } : c.up;
    const out = { mmPerPx: c.mmPerPx, pxPerMm: c.pxPerMm, forward: c.forward, up,
                  rollDeg: wFold(c.rollDeg) };
    if (scene.calibration.source === 'diagonal') {          // the §8.1 diagonal override
      out.mmPerPx = scene.calibration.diagonalMm /
        G.len(G.sub(scene.points.saddle, scene.points.bb));
      out.pxPerMm = 1 / out.mmPerPx;
    }
    return out;
  };
  const wKeys = ['rear', 'front', 'bb', 'saddle', 'tip', 'headtube', 'bar'];
  const wLocals = (scene) => {
    const cal = wSceneCal(scene), lp = {};
    for (const k of wKeys) {
      const p = scene.points[k];
      if (!p) { lp[k] = null; continue; }
      const q = G.project(p, scene.points.bb, cal);
      lp[k] = { x: -q.setback, y: q.height };
    }
    return { cal, lp };
  };
  const W_MARGIN = 44, W_PX_MIN = 0.02, W_PX_MAX = 20;
  function wFit(localsList, W, H) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const lp of localsList) for (const k of wKeys) {
      const v = lp[k]; if (!v) continue;
      minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
      minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
    }
    const spanX = maxX - minX, spanY = maxY - minY;
    let PX = Math.min((W - 2 * W_MARGIN) / spanX, (H - 2 * W_MARGIN) / spanY);
    PX = Math.min(W_PX_MAX, Math.max(W_PX_MIN, PX));
    const R = Math.max(28, 0.42 * Math.min(spanX * PX, spanY * PX));
    return { PX, R, spanX, spanY,
      origin: { x: W / 2 - (minX + maxX) / 2 * PX, y: H / 2 + (minY + maxY) / 2 * PX } };
  }
  const wHex = hex => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16),
                       parseInt(hex.slice(5, 7), 16)];
  const wNum = t => Number(String(t).replace(/°/g, '').replace(/\u2212/g, '-').trim());
  // Colour-centroid probe on the LIVE canvas (getImageData is taint-free: every
  // photo enters as a data URL). box is CANVAS-relative CSS px; matches the
  // exact marker colour only (tol ≤ 3/channel — translucent line pixels are
  // ≥23 away). Coordinates are PIXEL CENTRES ((index + 0.5)/dpr), the pixel's
  // sample point, so a symmetric disc's centroid is its geometric centre.
  async function colorCentroid(page, box, rgb, tol) {
    return page.evaluate(({ box, rgb, tol }) => {
      const c = document.getElementById('canvas');
      const dpr = window.devicePixelRatio || 1;
      const sx = Math.round(box.x * dpr), sy = Math.round(box.y * dpr);
      const sw = Math.max(1, Math.round(box.w * dpr)), sh = Math.max(1, Math.round(box.h * dpr));
      let d;
      try { d = c.getContext('2d').getImageData(sx, sy, sw, sh).data; }
      catch (e) { return { n: -1, error: String(e), cx: null, cy: null }; }
      let n = 0, ax = 0, ay = 0;
      for (let j = 0; j < sh; j++) for (let i = 0; i < sw; i++) {
        const k = (j * sw + i) * 4;
        if (Math.abs(d[k] - rgb[0]) <= tol && Math.abs(d[k + 1] - rgb[1]) <= tol &&
            Math.abs(d[k + 2] - rgb[2]) <= tol && d[k + 3] > 0) {
          n++; ax += sx + i + 0.5; ay += sy + j + 0.5;
        }
      }
      return { n, cx: n ? ax / n / dpr : null, cy: n ? ay / n / dpr : null };
    }, { box, rgb, tol });
  }
  // every pixel of rgb across the whole live canvas ("never drawn" evidence)
  async function colorCount(page, rgb, tol) {
    return page.evaluate(({ rgb, tol }) => {
      const c = document.getElementById('canvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (Math.abs(d[i] - rgb[0]) <= tol && Math.abs(d[i + 1] - rgb[1]) <= tol &&
            Math.abs(d[i + 2] - rgb[2]) <= tol && d[i + 3] > 0) n++;
      }
      return n;
    }, { rgb, tol });
  }
  // JS heap via CDP Performance metrics (pattern from test/large-photo.test.js)
  async function wHeapMB(cdp) {
    try {
      const m = await cdp.send('Performance.getMetrics');
      const h = (m.metrics || []).find(x => x.name === 'JSHeapUsedSize');
      if (h && isFinite(h.value)) return h.value / 1048576;
    } catch (e) { /* fall through */ }
    return 0;
  }

  // ---- w0: fixtures + four tabs (three calibrated at ~2.0 / ~2.78 / ~3.5
  // px/mm with different geometries/calibrations, one NOT calibrated) --------
  const W_A_IMG = { rear: { x: 100, y: 1330 }, front: { x: 2100, y: 1330 },
    bb: { x: 1000, y: 1330 }, saddle: { x: 720, y: 30 }, tip: { x: 820, y: 50 },
    headtube: { x: 1760, y: 250 }, bar: { x: 1940, y: 110 } };
  const W_C_IMG = { rear: { x: 3000, y: 2050 }, front: { x: 1300, y: 1980 },
    bb: { x: 2100, y: 2260 }, saddle: { x: 2817.904, y: 138.158 },
    tip: { x: 3094.187, y: 234.187 }, headtube: { x: 1055.826, y: 395.462 },
    bar: { x: 228.057, y: 81.14 } };                       // LEFT-facing + tilted
  const W_D_IMG = { rear: null, front: null, bb: { x: 500, y: 600 },
    saddle: { x: 420, y: 380 }, tip: null, headtube: null, bar: null };
  const WA = '/tmp/esta-w-a.json', WC = '/tmp/esta-w-c.json', WD = '/tmp/esta-w-d.json';
  const wRes = (e, d, s, roll, ts, th, hts, htr, bs, br) => ({
    eSTA: e, diagonalMm: d, setbackMm: s, heightMm: d, rollDeg: roll,
    tipSetbackMm: ts, tipHeightMm: th, headtubeStackMm: hts, headtubeReachMm: htr,
    barStackMm: bs, barReachMm: br });
  const W_SCENE_A = { version: 6, tool: 'esta-photo-tool', photoName: 'wphoto-a',
    imageRotationDeg: 0, wheelbaseMm: 1000,
    calibration: { source: 'wheelbase', diagonalMm: null },
    points: W_A_IMG, results: wRes(77.8, 664.9, 140, 0, 90, 646.3, 540, 380, 610, 470) };
  const W_SCENE_C = { version: 6, tool: 'esta-photo-tool', photoName: 'wphoto-c',
    imageRotationDeg: 0, wheelbaseMm: 1000,
    calibration: { source: 'diagonal', diagonalMm: 640 },
    points: W_C_IMG, results: wRes(73.7, 640, 180, 2.4, 260, 644.7, 520, 320, 600, 560) };
  const W_SCENE_D = { version: 6, tool: 'esta-photo-tool', photoName: 'wphoto-d',
    imageRotationDeg: 0, wheelbaseMm: 1000,
    calibration: { source: 'wheelbase', diagonalMm: null },
    points: W_D_IMG, results: wRes(null, null, null, null, null, null, null, null, null, null) };
  fs.writeFileSync(WA, JSON.stringify(W_SCENE_A, null, 2));
  fs.writeFileSync(WC, JSON.stringify(W_SCENE_C, null, 2));
  fs.writeFileSync(WD, JSON.stringify(W_SCENE_D, null, 2));
  // Legend fixtures: full-precision values computed from the typed geometry and
  // fixture scenes (B = the round-10 levelbug fixture, already in LB_UNROT) —
  // never hand-typed, so `===` against the stored-scene recompute is honest
  const wLA = wLocals(W_SCENE_A), wLB = wLocals(LB_UNROT), wLC = wLocals(W_SCENE_C);
  const wFixOf = (scene) => {
    const cal = wSceneCal(scene), p = scene.points, bb = p.bb;
    const qs = G.project(p.saddle, bb, cal), qt = G.project(p.tip, bb, cal);
    const ht = G.project(p.headtube, bb, cal), ba = G.project(p.bar, bb, cal);
    // setback/height follow the app's DISPLAY conventions: setback = project().setback
    // (positive = behind the BB), tip/height use the straight-line distance
    return { e: G.eSTA(p.saddle, bb, cal), d: G.distanceMm(p.saddle, bb, cal),
      s: qs.setback, ts: qt.setback, th: G.distanceMm(p.tip, bb, cal),
      hts: ht.height, htr: -ht.setback, bs: ba.height, br: -ba.setback,
      px: cal.pxPerMm };
  };
  const W_FIX = { wphoto_a: wFixOf(W_SCENE_A), wphoto_b: wFixOf(LB_UNROT),
                  wphoto_c: wFixOf(W_SCENE_C) };

  await clearTabs(page);
  await makeSynthPhoto(page, '/tmp/wphoto-a.png', 2200, 1400, '#2b4a63');
  await makeSynthPhoto(page, '/tmp/wphoto-c.png', 3200, 2400, '#4a2b3a');
  await makeSynthPhoto(page, '/tmp/wphoto-d.png', 4080, 3072, '#3a4a2b');
  let wSeq = await page.evaluate(() => window.__estaPhotoSeq || 0);
  const [wFcA] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 3000 }).catch(() => null),
    (async () => { await page.click('#btnNewBike'); await page.click('#btnChoosePhoto'); })() ]);
  if (wFcA) await wFcA.setFiles('/tmp/wphoto-a.png');
  else await page.setInputFiles('#fileInput', '/tmp/wphoto-a.png');
  await waitPhotoLoaded(page, wSeq);
  await page.setInputFiles('#importInput', WA);
  await page.waitForTimeout(250);
  // delete the leftover empty "Bike 1" so the compare palette indexes are
  // deterministic: [wphoto-a, PXL…, wphoto-c, wphoto-d] -> ['#ffd43b', …]
  let wTabs = await readTabStrip(page);
  await page.click('#bikeTabs md-primary-tab[data-tab-id="' + zIdOf(wTabs, 'Bike 1') + '"]',
    { button: 'right' });
  await page.waitForTimeout(150);
  await page.click('#tabMenu [data-act="delete"]');
  await page.waitForTimeout(300);
  // tab B = levelbug fixture on its real 4080x3072 photo (diagonal 640 mode)
  wSeq = await page.evaluate(() => window.__estaPhotoSeq || 0);
  const [wFcB] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 3000 }).catch(() => null),
    (async () => { await page.click('#btnNewBike'); await page.click('#btnChoosePhoto'); })() ]);
  if (wFcB) await wFcB.setFiles(LB_PHOTO);
  else await page.setInputFiles('#fileInput', LB_PHOTO);
  await waitPhotoLoaded(page, wSeq, 30000);
  await page.setInputFiles('#importInput', LEVEL_UNROT);
  await page.waitForTimeout(250);
  // tab C: LEFT-facing + tilted, diagonal 640 -> 3.5 px/mm via the override
  wSeq = await page.evaluate(() => window.__estaPhotoSeq || 0);
  const [wFcC] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 3000 }).catch(() => null),
    (async () => { await page.click('#btnNewBike'); await page.click('#btnChoosePhoto'); })() ]);
  if (wFcC) await wFcC.setFiles('/tmp/wphoto-c.png');
  else await page.setInputFiles('#fileInput', '/tmp/wphoto-c.png');
  await waitPhotoLoaded(page, wSeq, 30000);
  await page.setInputFiles('#importInput', WC);
  await page.waitForTimeout(250);
  // tab D: photo + markers but NO axles -> no calibration -> excluded + flagged
  wSeq = await page.evaluate(() => window.__estaPhotoSeq || 0);
  const [wFcD] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 3000 }).catch(() => null),
    (async () => { await page.click('#btnNewBike'); await page.click('#btnChoosePhoto'); })() ]);
  if (wFcD) await wFcD.setFiles('/tmp/wphoto-d.png');
  else await page.setInputFiles('#fileInput', '/tmp/wphoto-d.png');
  await waitPhotoLoaded(page, wSeq, 30000);
  await page.setInputFiles('#importInput', WD);
  await page.waitForTimeout(900);         // 400 ms autosave debounce + writes settle

  const wRead = await readOut(page);
  check('w. fixture D (4080x3072 photo, no axles): uncalibrated — readouts empty (—)',
    wRead.e === '\u2014' && wRead.d === '\u2014', JSON.stringify(wRead));
  wTabs = await readTabStrip(page);
  const idA = zIdOf(wTabs, 'wphoto-a'), idB = zIdOf(wTabs, 'PXL_20261020_172714014'),
        idC = zIdOf(wTabs, 'wphoto-c'), idD = zIdOf(wTabs, 'wphoto-d');
  check('w. four tabs in deterministic order (wphoto-a, PXL…, wphoto-c, wphoto-d), Bike 1 deleted',
    wTabs.length === 4 && !!idA && !!idB && !!idC && !!idD &&
      wTabs.map(t => t.label.split(' - ')[0]).join(',') ===
        'wphoto-a,PXL_20261020_172714014,wphoto-c,wphoto-d',
    JSON.stringify(wTabs));
  for (const [nm, id, fx] of [['a', idA, W_FIX.wphoto_a], ['b', idB, W_FIX.wphoto_b],
                              ['c', idC, W_FIX.wphoto_c]]) {
    await page.click('#bikeTabs md-primary-tab[data-tab-id="' + id + '"]');
    // wait for THIS tab's eSTA to appear — the 12.5 MP photo restore is async
    await page.waitForFunction((t) =>
      document.getElementById('outE').textContent === t,
      fx.e.toFixed(1) + '\u00b0', { timeout: 15000 });
    const o = await readOut(page);
    check('w. fixture ' + nm + ' readouts before compare: eSTA ' + fx.e.toFixed(1) +
      ' / diagonal ' + fx.d.toFixed(1) + ' / setback ' + fx.s.toFixed(1) + ' (tol .1)',
      Math.abs(num(o.e) - fx.e) < 0.1 && Math.abs(num(o.d) - fx.d) < 0.1 &&
        Math.abs(num(o.s) - fx.s) < 0.1, JSON.stringify(o));
  }

  // ---- w1: open Compare ----------------------------------------------------
  const wErr0 = pageErrors.length, wCon0 = consoleErrors.length;
  await page.click('#btnCompare');
  await page.waitForTimeout(400);
  wTabs = await readTabStrip(page);
  const wUi = await page.evaluate(() => ({
    compareTab: !!document.querySelector('#bikeTabs md-primary-tab[data-tab-id="compare"]'),
    compareActive: !!(document.querySelector('#bikeTabs md-primary-tab[data-tab-id="compare"]') || {}).active,
    panelShown: !document.getElementById('comparePanel').hidden,
    incBoxes: Array.from(document.querySelectorAll('#cmpBikes input[type=checkbox]')).map(cb => ({
      id: cb.getAttribute('data-tab-id'), checked: cb.checked, disabled: cb.disabled })),
    refOptions: Array.from(document.getElementById('cmpRef').options).map(o => o.textContent),
    refValue: document.getElementById('cmpRef').value,
    photoDisabled: document.getElementById('btnPhoto').disabled,
    jsonDisabled: document.getElementById('btnJson').disabled,
    importDisabled: document.getElementById('btnImport').disabled,
    demoDisabled: document.getElementById('btnDemo').disabled,
    thetaDisabled: document.getElementById('thetaSlider').disabled,
    levelDisabled: document.getElementById('btnLevel').disabled,
    protractorDisabled: document.getElementById('btnProtractor').disabled,
    rearChipDisabled: document.getElementById('btnRear').disabled,
    menuBtnOnCompare: !!document.querySelector('#bikeTabs md-primary-tab[data-tab-id="compare"] .tab-menu-btn') }));
  check('w. + Compare shows the special active Compare tab (outside tabs.list), panel visible, NO menu button on it (non-deletable)',
    wTabs.length === 5 && wUi.compareTab && wUi.compareActive && wUi.panelShown &&
      !wUi.menuBtnOnCompare, JSON.stringify({ tabs: wTabs, ui: wUi }));
  check('w. compare mode disables every stale-scene action: photo/json/import/demo/theta/level/protractor + marking chips all disabled',
    wUi.photoDisabled && wUi.jsonDisabled && wUi.importDisabled && wUi.demoDisabled &&
      wUi.thetaDisabled && wUi.levelDisabled && wUi.protractorDisabled &&
      wUi.rearChipDisabled, JSON.stringify(wUi));
  check('w. panel: 4 include checkboxes (3 enabled, uncalibrated D disabled+unchecked), reference select defaults to the FIRST included bike (wphoto-a)',
    wUi.incBoxes.length === 4 &&
      wUi.incBoxes.filter(b => !b.disabled).length === 3 &&
      wUi.incBoxes.every(b => b.checked === !b.disabled) &&
      wUi.refOptions.length === 3 && wUi.refOptions[0] === 'wphoto-a' &&
      wUi.refValue === idA, JSON.stringify(wUi));
  const wHook1 = await page.evaluate(() => window.__estaCompare);
  check('w. __estaCompare hook active, identity view (zoom 1, no pan), opacity default 0.5, overlay OFF, alignMode axle',
    wHook1.active === true && wHook1.view.zoom === 1 && wHook1.view.x === 0 &&
      wHook1.view.y === 0 && wHook1.opacity === 0.5 && wHook1.overlay === false &&
      wHook1.alignMode === 'axle', JSON.stringify(wHook1.view));
  check('w. per-bike px/mm from the three calibrations ≈ 2.0 / 2.78 / 3.5 (tol 1e-6) — hook\'s OWN scale field',
    Math.abs(wHook1.bikes.find(b => b.id === idA).pxPerMm - W_FIX.wphoto_a.px) < 1e-6 &&
      Math.abs(wHook1.bikes.find(b => b.id === idB).pxPerMm - W_FIX.wphoto_b.px) < 1e-6 &&
      Math.abs(wHook1.bikes.find(b => b.id === idC).pxPerMm - W_FIX.wphoto_c.px) < 1e-6,
    JSON.stringify(wHook1.bikes.map(b => [b.name, b.pxPerMm])));

  // ---- w2: alignment + mm-scale probes (independent fit + live pixels) -----
  const wCanvas = await page.evaluate(() => {
    const c = document.getElementById('canvas');
    const dpr = window.devicePixelRatio || 1;
    return { w: c.width / dpr, h: c.height / dpr };
  });
  const wFitExp = wFit([wLA.lp, wLB.lp, wLC.lp], wCanvas.w, wCanvas.h);
  const wHook = wHook1;   // same render as the probes below
  check('w. hook commonPxPerMm + origin equal the INDEPENDENT spec fit (margin 44, union of fixture locals, clamp 0.02..20) within 1e-6 px',
    Math.abs(wHook.commonPxPerMm - wFitExp.PX) < 1e-6 &&
      Math.abs(wHook.origin.x - wFitExp.origin.x) < 1e-6 &&
      Math.abs(wHook.origin.y - wFitExp.origin.y) < 1e-6,
    JSON.stringify({ hook: { px: wHook.commonPxPerMm, o: wHook.origin },
      independent: { px: wFitExp.PX, o: wFitExp.origin } }));
  const wTol = 3;   // per-channel exact-marker match (blended lines are ≥11 away)
  const wBB = [];
  for (const b of wHook.bikes.filter(b => b.included)) {
    const cen = await colorCentroid(page, { x: wFitExp.origin.x - 22, y: wFitExp.origin.y - 22,
      w: 44, h: 44 }, wHex(b.color), wTol);
    wBB.push({ id: b.id, name: b.name, color: b.color, cen });
  }
  let wBBMaxPair = 0;
  for (let i = 0; i < wBB.length; i++) for (let j = i + 1; j < wBB.length; j++) {
    wBBMaxPair = Math.max(wBBMaxPair, Math.hypot(wBB[i].cen.cx - wBB[j].cen.cx,
      wBB[i].cen.cy - wBB[j].cen.cy));
  }
  const wBBMaxSpec = Math.max(...wBB.map(b =>
    Math.hypot(b.cen.cx - wFitExp.origin.x, b.cen.cy - wFitExp.origin.y)));
  console.log('w. BB probe (colour centroids, canvas logical px): ' + JSON.stringify(
    wBB.map(b => ({ name: b.name, color: b.color, n: b.cen.n, cx: b.cen.cx, cy: b.cen.cy }))) +
    ' | spec origin ' + JSON.stringify(wFitExp.origin));
  check('w. PROBE: every included bike\'s BB disc renders with ≥60 exact-colour pixels and all centroids coincide within 0.5 px (all BBs at ONE canvas point)',
    wBB.length === 3 && wBB.every(b => b.cen.n >= 60) && wBBMaxPair < 0.5,
    'maxPair=' + wBBMaxPair.toFixed(4) + ' px counts=' +
      JSON.stringify(wBB.map(b => b.cen.n)));
  check('w. PROBE: those BB centroids equal the spec-recomputed origin within 0.5 px (independent of the app\'s hook)',
    wBBMaxSpec < 0.5, 'max deviation=' + wBBMaxSpec.toFixed(4) + ' px');
  const wLp = { [idA]: wLA.lp, [idB]: wLB.lp, [idC]: wLC.lp };
  const wDiag = { [idA]: W_FIX.wphoto_a.d, [idB]: W_FIX.wphoto_b.d, [idC]: W_FIX.wphoto_c.d };
  const wSad = [];
  for (const b of wHook.bikes.filter(b => b.included)) {
    const lp = wLp[b.id];
    const exp = { x: wFitExp.origin.x + lp.saddle.x * wFitExp.PX,
                  y: wFitExp.origin.y - lp.saddle.y * wFitExp.PX };
    const cen = await colorCentroid(page, { x: exp.x - 14, y: exp.y - 14, w: 28, h: 28 },
      wHex(b.color), wTol);
    const bb = wBB.find(x => x.id === b.id).cen;
    const dist = Math.hypot(cen.cx - bb.cx, cen.cy - bb.cy);
    wSad.push({ id: b.id, name: b.name, cen, dist, exp,
      want: wDiag[b.id] * wFitExp.PX, ratio: cen.n ? dist / wDiag[b.id] : NaN });
  }
  console.log('w. saddle probe: ' + JSON.stringify(wSad.map(s => ({
    name: s.name, n: s.cen.n, cx: s.cen.cx, cy: s.cen.cy, distPx: s.dist,
    wantPx: s.want, errPx: s.dist - s.want }))) + ' | PX=' + wFitExp.PX);
  for (const s of wSad) {
    check('w. PROBE: ' + s.name + ' saddle disc sits its own ' + wDiag[s.id].toFixed(1) +
      ' mm saddle diagonal from ITS BB centroid at the common scale (tol 0.5 px)',
      s.cen.n >= 30 && Math.abs(s.dist - s.want) < 0.5,
      'dist=' + s.dist.toFixed(4) + ' px want=' + s.want.toFixed(4) +
        ' px (n=' + s.cen.n + ')');
  }
  const wRatioSpread = Math.max(...wSad.map(s =>
    Math.abs(s.dist / wDiag[s.id] - wSad[0].dist / wDiag[wSad[0].id]))) * 640;
  check('w. PROBE: mm-scale matched — the px-per-mm implied by each bike\'s saddle distance agrees across bikes within 0.5 px at the 640 mm scale',
    wRatioSpread < 0.5, 'spread=' + wRatioSpread.toFixed(4) + ' px (640 mm scale)');
  // Stored scenes (LS mirror — raw storage, not the hook) -> geometry recompute.
  const wScenes = await page.evaluate(() => {
    const out = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.indexOf('esta.tabs.scene.') === 0) {
        out[k.slice('esta.tabs.scene.'.length)] = JSON.parse(localStorage.getItem(k));
      }
    }
    return out;
  });
  const wLegend = await page.evaluate(() => {
    const rows = {};
    document.querySelectorAll('#cmpLegend tr[data-tab-id]').forEach(tr => {
      const id = tr.getAttribute('data-tab-id');
      const cells = {}, deltas = {};
      tr.querySelectorAll('[data-metric]').forEach(td => {
        cells[td.getAttribute('data-metric')] = td.textContent; });
      tr.querySelectorAll('[data-delta-metric]').forEach(sp => {
        deltas[sp.getAttribute('data-delta-metric')] = sp.textContent; });
      rows[id] = { name: (tr.querySelector('.cmp-name') || {}).textContent || '',
        color: tr.getAttribute('data-color'), cells, deltas,
        excluded: tr.classList.contains('cmp-excluded'), text: tr.textContent };
    });
    return rows;
  });
  // eSTA ray: hook rayEnd angle vs geometry recomputed from the STORED scene,
  // vs the spec ray end, AND vs the legend cell
  const wR = wFitExp.R;
  for (const [nm, id, fx, lp] of [['wphoto-a', idA, W_FIX.wphoto_a, wLA],
                                  ['wphoto-b', idB, W_FIX.wphoto_b, wLB],
                                  ['wphoto-c', idC, W_FIX.wphoto_c, wLC]]) {
    const scene = wScenes[id];
    const cal = wSceneCal(scene);
    const eRe = G.eSTA(scene.points.saddle, scene.points.bb, cal);
    const b = wHook.bikes.find(x => x.id === id);
    const ang = Math.atan2(wHook.origin.y - b.rayEnd.y, wHook.origin.x - b.rayEnd.x) * 180 / Math.PI;
    const th = eRe * Math.PI / 180;
    const rayExp = { x: wFitExp.origin.x - wR * 1.1 * wFitExp.PX * Math.cos(th),
                     y: wFitExp.origin.y - wR * 1.1 * wFitExp.PX * Math.sin(th) };
    const rayDev = Math.hypot(b.rayEnd.x - rayExp.x, b.rayEnd.y - rayExp.y);
    const legendE = wNum(wLegend[id].cells.eSTA);
    check('w. eSTA ray of ' + nm + ': hook rayEnd angle == geometry recompute from the STORED scene (' +
      eRe.toFixed(3) + '°, tol .02) == legend cell (' + legendE.toFixed(1) + '°, tol .1) == fixture (' +
      fx.e.toFixed(3) + '°, tol .05); rayEnd within 0.5 px of the spec ray end',
      Math.abs(ang - eRe) < 0.02 && Math.abs(legendE - eRe) < 0.1 &&
        Math.abs(legendE - fx.e) < 0.1 && rayDev < 0.5 && fx.e === eRe,
      JSON.stringify({ angle: ang, recompute: eRe, legend: legendE, fixture: fx.e,
        rayDevPx: rayDev }));
  }

  // ---- w3: legend values = fixtures, delta = bike − reference --------------
  const wMetricKey = { eSTA: 'e', diagonalMm: 'd', setbackMm: 's', tipSetbackMm: 'ts',
    tipHeightMm: 'th', headtubeStackMm: 'hts', headtubeReachMm: 'htr',
    barStackMm: 'bs', barReachMm: 'br' };
  for (const [nm, id, fx] of [['wphoto-a', idA, W_FIX.wphoto_a],
                              ['wphoto-b', idB, W_FIX.wphoto_b],
                              ['wphoto-c', idC, W_FIX.wphoto_c]]) {
    const devs = {};
    let worst = 0;
    for (const m of Object.keys(wMetricKey)) {
      const got = wNum(wLegend[id].cells[m]);
      devs[m] = got;
      worst = Math.max(worst, Math.abs(got - fx[wMetricKey[m]]));
    }
    check('w. legend row ' + nm + ' equals its per-tab fixture for all 9 metrics (eSTA/diag/setback/tip s/tip h/HT/bar, tol .1)',
      worst < 0.1, JSON.stringify({ cells: devs, worst }));
  }
  const wDL = wNum(wLegend[idC].deltas.eSTA), wDD = wNum(wLegend[idC].deltas.diagonalMm);
  check('w. delta column = bike − reference: ' + 'wphoto-c vs wphoto-a eSTA ' + wDL.toFixed(1) +
    '° (want ' + (W_FIX.wphoto_c.e - W_FIX.wphoto_a.e).toFixed(1) + ') and diagonal ' +
    wDD.toFixed(1) + ' mm (want ' + (W_FIX.wphoto_c.d - W_FIX.wphoto_a.d).toFixed(1) + ', tol .1)',
    Math.abs(wDL - (W_FIX.wphoto_c.e - W_FIX.wphoto_a.e)) < 0.1 &&
      Math.abs(wDD - (W_FIX.wphoto_c.d - W_FIX.wphoto_a.d)) < 0.1,
    JSON.stringify({ eSTADelta: wDL, diagDelta: wDD }));
  const wBS = wNum(wLegend[idB].deltas.setbackMm), wTS = wNum(wLegend[idB].deltas.tipSetbackMm);
  check('w. delta column = bike − reference: wphoto-b vs wphoto-a setback ' + wBS.toFixed(1) +
    ' mm (want ' + (W_FIX.wphoto_b.s - W_FIX.wphoto_a.s).toFixed(1) + ') and tip setback ' +
    wTS.toFixed(1) + ' mm (want ' + (W_FIX.wphoto_b.ts - W_FIX.wphoto_a.ts).toFixed(1) + ', tol .1)',
    Math.abs(wBS - (W_FIX.wphoto_b.s - W_FIX.wphoto_a.s)) < 0.1 &&
      Math.abs(wTS - (W_FIX.wphoto_b.ts - W_FIX.wphoto_a.ts)) < 0.1,
    JSON.stringify({ setbackDelta: wBS, tipSetbackDelta: wTS }));
  check('w. reference row carries no delta (all —) + legend names/colors match the tabs/hook',
    idA in wLegend &&
      Object.keys(wMetricKey).every(m => wLegend[idA].deltas[m] === '—') &&
      wLegend[idA].color === wHook.bikes.find(b => b.id === idA).color &&
      wLegend[idC].name === 'wphoto-c',
    JSON.stringify({ a: wLegend[idA], cColor: wLegend[idC] && wLegend[idC].color }));

  // ---- w4: an uncalibrated tab is excluded + flagged + never drawn ---------
  const wD = wHook.bikes.find(b => b.id === idD);
  const wDEx = wHook.excluded.find(x => x.id === idD);
  check('w. uncalibrated tab excluded with reason "not calibrated"; hook bike entry included:false with null pts/values/rayEnd',
    !!wDEx && wDEx.reason === 'not calibrated' && wD.included === false &&
      wD.pts === null && wD.values === null && wD.rayEnd === null &&
      wD.pxPerMm === null, JSON.stringify({ excluded: wDEx, bike: wD }));
  check('w. legend flags it: row "excluded — not calibrated" with its data-tab-id + data-color',
    !!wLegend[idD] && wLegend[idD].excluded &&
      /excluded \u2014 not calibrated/.test(wLegend[idD].text) &&
      !!wLegend[idD].color, JSON.stringify(wLegend[idD]));
  const wDCount = await colorCount(page, wHex(wD.color), wTol);
  check('w. PROBE: the uncalibrated tab\'s colour has ZERO pixels on the canvas (never drawn)',
    wDCount === 0, 'pixels of ' + wD.color + ': ' + wDCount);

  // ---- w5: include/exclude toggles change the overlay; colours stable ------
  const wColors0 = {};
  for (const b of wHook.bikes) wColors0[b.id] = b.color;
  const wCounts0 = {};
  for (const id of [idA, idB, idC]) {
    wCounts0[id] = await colorCount(page, wHex(wColors0[id]), wTol);
  }
  check('w. PROBE: all three calibrated bikes drawn by default (each colour >100 px), uncalibrated D = 0',
    Object.values(wCounts0).every(n => n > 100) && wDCount === 0,
    JSON.stringify(wCounts0));
  await page.click('#cmp-inc-' + idB);
  await page.waitForTimeout(250);
  let wHook5 = await page.evaluate(() => window.__estaCompare);
  const wBCountOff = await colorCount(page, wHex(wColors0[idB]), wTol);
  check('w. uncheck wphoto-b: drawn-bike count 3 -> 2, its colour disappears from the canvas, no legend row for it',
    wHook5.bikes.filter(b => b.included).length === 2 &&
      wHook5.bikes.find(b => b.id === idB).included === false &&
      wBCountOff === 0 && !(idB in await wLegend2(page)),
    JSON.stringify({ included: wHook5.bikes.filter(b => b.included).map(b => b.name),
      bPixels: wBCountOff }));
  async function wLegend2(p) {
    return p.evaluate(() => {
      const rows = {};
      document.querySelectorAll('#cmpLegend tr[data-tab-id]').forEach(tr => {
        rows[tr.getAttribute('data-tab-id')] = true; });
      return rows;
    });
  }
  await page.click('#cmp-inc-' + idB);
  await page.waitForTimeout(250);
  wHook5 = await page.evaluate(() => window.__estaCompare);
  const wBCountOn = await colorCount(page, wHex(wColors0[idB]), wTol);
  const wColors5 = await page.evaluate(() => {
    const o = {};
    window.__estaCompare.bikes.forEach(b => { o[b.id] = b.color; });
    return o;
  });
  check('w. re-check wphoto-b: count back to 3, colour back (>100 px), and colour<->tab mapping IDENTICAL across toggles',
    wHook5.bikes.filter(b => b.included).length === 3 && wBCountOn > 100 &&
      JSON.stringify(wColors5) === JSON.stringify(wColors0),
    JSON.stringify({ bPixels: wBCountOn, colors: wColors5 }));

  // ---- w9a: compare PNG export does not throw (before the overlay test) ----
  const wErrA = pageErrors.length;
  {
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }),
      page.click('#btnPng')]);
    await dl.saveAs('/tmp/esta-w-compare.png');
    const png = fs.readFileSync('/tmp/esta-w-compare.png');
    check('w. compare-mode PNG export: download with PNG signature + > 10 kB, no pageerror',
      png.length > 10240 &&
        png.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) &&
        pageErrors.length === wErrA,
      png.length + ' bytes, new pageerrors=' + (pageErrors.length - wErrA));
    console.log('w. compare PNG saved: /tmp/esta-w-compare.png (' + png.length + ' bytes)');
  }

  // ---- w6: photo overlay (default OFF -> ON): renders clean, heap bounded --
  const wHash0 = await canvasHash(page);
  const wCdp = await context.newCDPSession(page);
  await wCdp.send('Performance.enable').catch(() => {});
  let wHeapPeak = await wHeapMB(wCdp);
  const wErrB = pageErrors.length, wConB = consoleErrors.length;
  await page.click('#cmpOverlay');
  await page.waitForTimeout(200);
  let wHookO = await page.evaluate(() => window.__estaCompare);
  check('w. overlay switch turns the photo overlay ON in the hook (default was OFF), 3 photos wanted',
    wHookO.overlay === true && wHookO.photos.wanted === 3 && wHookO.photos.ready <= 3,
    JSON.stringify(wHookO.photos));
  // sequential capped loads: sample the heap while waiting for ready === wanted
  try {
    await page.waitForFunction(() => window.__estaCompare.photos.wanted > 0 &&
      window.__estaCompare.photos.ready === window.__estaCompare.photos.wanted,
      null, { timeout: 60000 });
  } catch (e) { /* the ready/wanted check below reports it */ }
  for (let i = 0; i < 6; i++) {
    wHeapPeak = Math.max(wHeapPeak, await wHeapMB(wCdp));
    await page.waitForTimeout(300);
  }
  const wHash1 = await canvasHash(page);
  wHookO = await page.evaluate(() => window.__estaCompare);
  check('w. overlay composites all 3 included photos (ready === wanted), canvas pixels changed, ZERO console/page errors',
    wHookO.photos.ready === 3 && wHash1 !== wHash0 &&
      pageErrors.length === wErrB && consoleErrors.length === wConB,
    JSON.stringify({ photos: wHookO.photos, hashChanged: wHash1 !== wHash0,
      newPageErrors: pageErrors.slice(wErrB), newConsoleErrors: consoleErrors.slice(wConB) }));
  check('w. overlay heap bounded with 3 large photos (incl. two 4080x3072): peak < 512 MB',
    wHeapPeak > 0 && wHeapPeak < 512, 'peak JS heap ' + wHeapPeak.toFixed(1) + ' MB');
  console.log('w. JS heap with overlay: peak ' + wHeapPeak.toFixed(1) + ' MB (limit 512)');

  // ---- w7: settings survive page.reload() (origin: file://) ---------------
  const wLSBefore = await page.evaluate(() => localStorage.getItem('esta.tabs.compare.v1'));
  console.log('w. compare settings BEFORE reload (' + PAGE_URL + '): ' + wLSBefore);
  // fixture state for the reload: B excluded, reference = C, overlay ON, opacity 0.3
  await page.click('#cmp-inc-' + idB);
  await page.selectOption('#cmpRef', idC);
  await page.evaluate(() => {
    const s = document.getElementById('cmpOpacity');
    s.value = '0.3';
    s.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForTimeout(300);
  const wLSConfigured = await page.evaluate(() => localStorage.getItem('esta.tabs.compare.v1'));
  check('w. settings written immediately to the round-11 LS key esta.tabs.compare.v1 (included excludes B, reference = C, opacity 0.3)',
    wLSBefore !== wLSConfigured && /"reference":"[^"]+"/.test(wLSConfigured || '') &&
      wLSConfigured.indexOf(idC) >= 0 && wLSConfigured.indexOf('"opacity":0.3') >= 0 &&
      wLSConfigured.indexOf(idB) < 0,
    wLSConfigured);
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(1600);
  const wLSAfter = await page.evaluate(() => localStorage.getItem('esta.tabs.compare.v1'));
  console.log('w. compare settings AFTER reload: ' + wLSAfter);
  check('w. reload: compare settings byte-identical in localStorage (raw evidence above)',
    wLSAfter === wLSConfigured && wLSAfter !== null, JSON.stringify({ before: wLSConfigured, after: wLSAfter }));
  wTabs = await readTabStrip(page);
  check('w. reload: 4 bike tabs restored in order (Compare is not persistent state itself)',
    wTabs.length === 4 &&
      wTabs.map(t => t.label.split(' - ')[0]).join(',') ===
        'wphoto-a,PXL_20261020_172714014,wphoto-c,wphoto-d', JSON.stringify(wTabs));
  await page.click('#btnCompare');
  await page.waitForTimeout(400);
  const wHook7 = await page.evaluate(() => window.__estaCompare);
  const wUi7 = await page.evaluate(() => ({
    ref: document.getElementById('cmpRef').value,
    inc: Array.from(document.querySelectorAll('#cmpBikes input[type=checkbox]'))
      .map(cb => [cb.getAttribute('data-tab-id'), cb.checked]),
    overlay: document.getElementById('cmpOverlay').selected,
    opacity: document.getElementById('cmpOpacity').value,
    colors: window.__estaCompare.bikes.map(b => [b.id, b.color]) }));
  check('w. after reload + reopen: reference = C, B still unchecked, overlay ON, opacity 0.3 restored (tol 1e-6)',
    wHook7.refId === idC && wHook7.overlay === true &&
      Math.abs(wHook7.opacity - 0.3) < 1e-6 &&
      wHook7.bikes.find(b => b.id === idB).included === false &&
      wHook7.bikes.find(b => b.id === idA).included === true &&
      wUi7.ref === idC &&
      wUi7.inc.every(([id, on]) => on === (id === idA || id === idC)) &&
      wUi7.overlay === true && Math.abs(parseFloat(wUi7.opacity) - 0.3) < 1e-6,
    JSON.stringify({ hook: { ref: wHook7.refId, overlay: wHook7.overlay, opacity: wHook7.opacity },
      ui: wUi7, excluded: wHook7.excluded }));
  check('w. after reload: colour <-> tab mapping unchanged (position-palette stability across reload)',
    JSON.stringify(wUi7.colors) === JSON.stringify(Object.entries(wColors0)),
    JSON.stringify({ now: wUi7.colors, before: wColors0 }));

  // ---- w8: switching back restores single-bike editing exactly ------------
  await page.click('#bikeTabs md-primary-tab[data-tab-id="' + idA + '"]');
  await page.waitForFunction((t) =>
    document.getElementById('outE').textContent === t,
    W_FIX.wphoto_a.e.toFixed(1) + '\u00b0', { timeout: 15000 });
  await page.waitForTimeout(300);
  const wExit = await page.evaluate(() => ({
    active: window.__estaCompare.active,
    panelHidden: document.getElementById('comparePanel').hidden,
    compareTabGone: !document.querySelector('#bikeTabs md-primary-tab[data-tab-id="compare"]'),
    photoEnabled: !document.getElementById('btnPhoto').disabled,
    thetaEnabled: !document.getElementById('thetaSlider').disabled,
    rearChipEnabled: !document.getElementById('btnRear').disabled,
    drop: document.getElementById('drop').style.display }));
  const wOutA = await readOut(page);
  check('w. back on wphoto-a: Compare tab + panel gone, editing controls re-enabled, the last bike\'s scene NOT lost (eSTA 77.8, photo shown)',
    wExit.active === false && wExit.panelHidden && wExit.compareTabGone &&
      wExit.photoEnabled && wExit.thetaEnabled && wExit.rearChipEnabled &&
      wExit.drop === 'none' && Math.abs(num(wOutA.e) - W_FIX.wphoto_a.e) < 0.1,
    JSON.stringify({ exit: wExit, out: wOutA }));
  // clicking with a marking tool places a point again (v2-style)
  const wExp0 = await exportJSONTo(page, '/tmp/esta-w-edit-before.json');
  await page.click('#btnFront');
  const wRect = await getRect(page);
  await clickXY(page, wRect.x + wRect.w * 0.62, wRect.y + wRect.h * 0.35);
  await page.waitForTimeout(300);
  const wExp1 = await exportJSONTo(page, '/tmp/esta-w-edit-after.json');
  check('w. editing restored after compare: a canvas click with the Front tool MOVED the front marker (scene was editable again)',
    !!wExp1.points.front &&
      Math.hypot(wExp1.points.front.x - wExp0.points.front.x,
        wExp1.points.front.y - wExp0.points.front.y) > 30,
    JSON.stringify({ before: wExp0.points.front, after: wExp1.points.front }));
  const wPh0 = await canvasHash(page);
  await page.click('#btnProtractor');
  await page.waitForTimeout(200);
  const wPh1 = await canvasHash(page);
  await page.click('#btnProtractor');
  await page.waitForTimeout(200);
  check('w. protractor switch works again after compare (canvas pixels change)',
    wPh0 !== wPh1, wPh0 + ' vs ' + wPh1);

  await chartDraftWorkflows(page);
  await chartAndMigrationWorkflows(page);
  await rootStorageAndDecodeWorkflows(page);

  // ---- (a) console/page errors over the WHOLE run; (j) summary
  check('a. zero console errors', consoleErrors.length === 0, consoleErrors.join(' || '));
  check('a. zero pageerror events', pageErrors.length === 0, pageErrors.join(' || '));
  check('a. zero runtime network attempts while offline', networkAttempts.length === 0, networkAttempts.join(' || '));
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
