'use strict';
// UI round trip for the .esta bundle (image + measurements) and image caching.
// Run: npm run test:bundle (needs a build and a Chromium binary).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const entry = path.resolve(__dirname, '../dist/index.html');
if (!fs.existsSync(entry)) throw new Error('Build missing: run npm run build before bundle UI test.');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'esta-bundle-'));
const photoPath = path.join(work, 'cached-bike.png');
const bundlePath = path.join(work, 'cached-bike.esta');
const launch = { headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
  ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}) };

const sceneJSON = {
  version: 6, tool: 'esta-photo-tool', photoName: 'cached-bike', imageRotationDeg: 0,
  wheelbaseMm: 1000, calibration: { source: 'wheelbase', diagonalMm: null },
  points: { rear: { x: 100, y: 300 }, front: { x: 500, y: 300 }, bb: { x: 300, y: 300 },
    saddle: { x: 240, y: 120 }, tip: null, headtube: null, bar: null, headbottom: null,
    seattop: null, toprear: null, topfront: null },
  results: {},
};

const canvasPixels = (page) => page.evaluate(() => {
  const canvas = document.querySelector('#canvas');
  const context = canvas.getContext('2d');
  const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
  let painted = 0;
  for (let i = 0; i < data.length; i += 40)
    if (Math.abs(data[i] - 35) > 8 || Math.abs(data[i + 1] - 38) > 8) painted++;
  return painted;
});
const waitForPhoto = (page) => page.waitForFunction(() => {
  const canvas = document.querySelector('#canvas');
  if (!canvas) return false;
  const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  for (let i = 0; i < data.length; i += 40)
    if (Math.abs(data[i] - 35) > 8 || Math.abs(data[i + 1] - 38) > 8) return true;
  return false;
}, null, { timeout: 8000 });
const readout = (page) => page.evaluate(() => document.getElementById('outE').textContent.trim());
const storePhoto = (page) => page.evaluate(() => new Promise((resolve) => {
  const request = indexedDB.open('esta-photo-tool');
  request.onsuccess = () => {
    const db = request.result;
    const all = db.transaction('tabs').objectStore('tabs').getAll();
    all.onsuccess = () => {
      db.close();
      resolve((all.result || []).map((row) => ({
        name: row.name, scene: !!row.scene,
        blob: !!(row.photo && row.photo.blob), size: (row.photo && row.photo.blob && row.photo.blob.size) || 0,
      })));
    };
    all.onerror = () => { db.close(); resolve('read failed'); };
  };
  request.onerror = () => resolve('open failed');
}));

function readBundle(file) {
  const bytes = fs.readFileSync(file);
  assert.equal(bytes.subarray(0, 4).toString('latin1'), 'ESTA', 'bundle magic');
  const version = bytes[4];
  const manifestLength = bytes.readUInt32LE(5);
  const imageLength = bytes.readUInt32LE(9);
  const manifest = JSON.parse(bytes.subarray(13, 13 + manifestLength).toString('utf8'));
  return { bytes, version, manifest, imageLength,
    image: bytes.subarray(13 + manifestLength, 13 + manifestLength + imageLength) };
}

(async () => {
  const browser = await chromium.launch(launch);
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(pathToFileURL(entry).href, { waitUntil: 'load' });
    await page.waitForTimeout(500);

    // Synthetic photo file so the tab holds a real image blob.
    const dataURL = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 640; canvas.height = 480;
      const context = canvas.getContext('2d');
      context.fillStyle = '#334d66'; context.fillRect(0, 0, 640, 480);
      context.fillStyle = '#f4f4f1'; context.fillRect(100, 280, 420, 8);
      return canvas.toDataURL('image/png');
    });
    fs.writeFileSync(photoPath, Buffer.from(dataURL.split(',')[1], 'base64'));
    fs.writeFileSync(path.join(work, 'scene.json'), JSON.stringify(sceneJSON));

    await page.setInputFiles('#fileInput', photoPath);
    await waitForPhoto(page);
    await page.setInputFiles('#importInput', path.join(work, 'scene.json'));
    await page.waitForFunction(() => document.getElementById('outE').textContent.includes('71.6'));
    const before = { e: await readout(page), pixels: await canvasPixels(page) };
    await page.waitForTimeout(700);

    // Image caching: the loaded photo is in IndexedDB with its bytes.
    const stored = await storePhoto(page);
    assert.ok(Array.isArray(stored) && stored.some((row) => row.blob && row.size > 0 && row.scene),
      'loaded photo blob is cached in IndexedDB: ' + JSON.stringify(stored));

    // Bundle export carries the image and the measurements.
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Bundle', exact: true }).click(),
    ]);
    assert.match(download.suggestedFilename(), /\.esta$/);
    await download.saveAs(bundlePath);
    const bundle = readBundle(bundlePath);
    assert.equal(bundle.version, 1);
    assert.equal(bundle.manifest.format, 'esta-bundle');
    assert.equal(bundle.manifest.tabName, 'cached-bike');
    assert.equal(bundle.manifest.scene.photoName, 'cached-bike');
    assert.deepEqual(bundle.manifest.scene.points.bb, { x: 300, y: 300 });
    assert.equal(bundle.manifest.photo.name, 'cached-bike.png');
    assert.equal(bundle.manifest.photo.width, 640);
    assert.equal(bundle.manifest.photo.height, 480);
    assert.equal(bundle.imageLength, fs.statSync(photoPath).size, 'bundle embeds the exact source image bytes');
    assert.ok(bundle.image.subarray(1, 4).toString('latin1') === 'PNG', 'embedded image is PNG');

    // Wipe browser storage, reload: the photo is gone from the cache.
    await page.evaluate(() => window.__estaStorageWipe());
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(500);
    assert.equal(await storePhoto(page).then((rows) => Array.isArray(rows) ? rows.length : rows), 0,
      'storage wipe clears the tab records');
    assert.equal(await canvasPixels(page), 0, 'no photo after wipe');

    // Import the bundle on the empty default tab: replaces it instead of leaving "Bike 1".
    await page.setInputFiles('#importInput', bundlePath);
    await waitForPhoto(page);
    await page.waitForFunction(() => document.getElementById('outE').textContent.includes('71.6'));
    assert.equal(await readout(page), before.e, 'imported bundle restores the same eSTA readout');
    const importedTabs = await page.getByRole('tab').allInnerTexts();
    assert.equal(importedTabs.length, 1, 'bundle import replaces the empty tab: ' + importedTabs);
    assert.ok(importedTabs[0].includes('cached-bike'), 'bundle import populates the active tab: ' + importedTabs);

    // Click "+ New bike" and import again: replaces the new empty tab instead of adding a third.
    await page.getByRole('button', { name: '+ New bike' }).click();
    assert.equal((await page.getByRole('tab').allInnerTexts()).length, 2, 'new bike creates an empty second tab');
    await page.setInputFiles('#importInput', bundlePath);
    await waitForPhoto(page);
    const afterNewBikeImport = await page.getByRole('tab').allInnerTexts();
    assert.equal(afterNewBikeImport.length, 2, 'import replaces the new empty tab: ' + afterNewBikeImport);
    assert.ok(afterNewBikeImport.every((label) => label.includes('cached-bike')),
      'no default Bike N tab left behind: ' + afterNewBikeImport);
    // The imported photo is cached again: a reload keeps showing it.
    await page.waitForTimeout(700);
    const cached = await storePhoto(page);
    assert.ok(Array.isArray(cached) && cached.some((row) => row.blob && row.size > 0),
      'imported photo is cached in IndexedDB: ' + JSON.stringify(cached));
    await page.reload({ waitUntil: 'load' });
    await waitForPhoto(page);
    assert.equal(await readout(page), before.e, 'revisit after bundle import still shows photo and measurements');
    assert.deepEqual(errors, []);
    console.log('PASS bundle UI: export embeds image+measurements; import restores both; photo cached across visits');
  } finally {
    await browser.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
