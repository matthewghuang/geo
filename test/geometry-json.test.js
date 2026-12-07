'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const geometry = {
  stackMm: 523, reachMm: 381, wheelbaseMm: 977, chainstayMm: 410,
  bbDropMm: 72, seatTubeAngleDeg: 74, seatTubeLengthMm: 456,
  headTubeAngleDeg: 73, headTubeLengthMm: 120, effectiveTopTubeMm: 531,
  headsetTopStackMm: null, headsetSpacerStackMm: null,
  stemStackMm: null, stemAngleDeg: null, stemLengthMm: null,
  saddleDiagonalMm: null, saddleAngleDeg: null, barStackMm: null, barReachMm: null,
};

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(pathToFileURL(path.resolve(__dirname, '../dist/index.html')).href);
    await page.getByRole('button', { name: 'Enter measurements', exact: true }).click();
    const name = page.getByRole('textbox', { name: 'Bike name / frame size', exact: true });
    await name.fill('Demo — size S');
    await page.getByText('Dev: import geometry JSON', { exact: true }).click();
    const json = page.getByRole('textbox', { name: 'Geometry JSON', exact: true });
    const load = page.getByRole('button', { name: 'Load JSON into form', exact: true });
    const stack = page.getByRole('spinbutton', { name: 'Stack (mm) *', exact: true });
    const alert = page.getByRole('alert', { includeHidden: true });
    await stack.fill('560');

    for (const raw of [
      '{', 'null', '[]',
      JSON.stringify({ geometry: { ...geometry, stackMm: '523' } }),
      JSON.stringify({ geometry: { ...geometry, bbDropMm: 410 } }),
      JSON.stringify({ geometry: { ...geometry, stackMm: null } }),
    ]) {
      await json.fill(raw);
      await load.click();
      assert.notEqual((await alert.textContent()).trim(), '');
      assert.equal(await stack.inputValue(), '560', 'invalid input preserves the draft');
      assert.equal(await name.inputValue(), 'Demo — size S');
    }

    await json.fill(JSON.stringify({
      frameSize: 'S', geometry,
      evidence: { stackMm: { label: 'L', valueText: '523' } },
      warnings: ['Units inferred by the extraction model.'],
    }, null, 2));
    await load.click();
    assert.equal((await alert.textContent()).trim(), '');
    for (const [key, value] of Object.entries(geometry)) {
      assert.equal(await page.locator(`[name="${key}"]`).inputValue(), value == null ? '' : String(value));
    }
    assert.equal(await name.inputValue(), 'Demo — size S');
    await page.screenshot({ path: '/tmp/geo-json-import.png', fullPage: true });

    await page.getByRole('button', { name: 'Add chart bike', exact: true }).click();
    const edit = page.getByRole('button', { name: 'Edit geometry', exact: true });
    await edit.waitFor();
    const exportGeometry = async () => {
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'JSON', exact: true }).click(),
      ]);
      return JSON.parse(await fs.readFile(await download.path(), 'utf8'));
    };
    let saved = await exportGeometry();
    assert.equal(saved.source, 'geometry-chart');
    assert.equal(saved.name, 'Demo — size S');
    assert.deepEqual(saved.geometry, geometry);
    assert.equal(saved.results.headtubeStackMm, 523);
    assert.equal(saved.results.headtubeReachMm, 381);
    assert.equal(saved.results.eSTA, null);
    assert.equal(saved.points.saddle, null);
    assert.equal(saved.points.bar, null);

    await page.reload();
    await edit.click();
    await page.getByRole('spinbutton', { name: 'Handlebar stack (mm)', exact: true }).fill('620');
    await page.getByRole('spinbutton', { name: 'Handlebar reach (mm)', exact: true }).fill('475');
    if (!await json.isVisible())
      await page.getByText('Dev: import geometry JSON', { exact: true }).click();
    await json.fill(JSON.stringify({ ...geometry, stackMm: 524 }));
    await load.click();
    assert.equal(await page.getByRole('spinbutton', { name: 'Handlebar stack (mm)', exact: true }).inputValue(), '');
    assert.equal(await page.getByRole('spinbutton', { name: 'Handlebar reach (mm)', exact: true }).inputValue(), '');
    await page.getByRole('button', { name: 'Save geometry', exact: true }).click();
    await edit.waitFor();
    saved = await exportGeometry();
    assert.deepEqual(saved.geometry, { ...geometry, stackMm: 524 });
    assert.deepEqual(errors, []);
    console.log('PASS geometry JSON: invalid input preserves draft; extraction and raw objects create, persist and edit a manual bike');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
