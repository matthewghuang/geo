'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const entry = path.resolve(__dirname, '../dist/index.html');
if (!fs.existsSync(entry)) throw new Error('Build missing: run npm run build before UI undo test.');

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 1400, height: 1000 },
      acceptDownloads: true,
      offline: true,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text());
    });

    const modKey = process.platform === 'darwin' ? 'Meta' : 'Control';
    const exportScene = async () => {
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'JSON', exact: true }).click(),
      ]);
      return JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
    };

    await page.goto(pathToFileURL(entry).href, { waitUntil: 'load' });

    const undoButton = page.getByRole('button', { name: 'Undo', exact: true });
    assert.equal(await undoButton.isDisabled(), true, 'Undo starts disabled on an empty tab');

    await page.getByRole('button', { name: 'Demo', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#outE').textContent.trim() !== '—');
    assert.equal(await undoButton.isDisabled(), true, 'Demo fixture starts with empty undo history');

    const baseline = await exportScene();
    const canvas = page.locator('#canvas');
    const box = await canvas.boundingBox();
    assert.ok(box);

    // 1. Place a new optional point via canvas click + menu, then undo via button.
    assert.equal((await page.locator('#outSeatTubeLength .val').innerText()).trim(), '—');
    await page.mouse.click(box.x + box.width * 0.45, box.y + box.height * 0.45);
    await page.getByRole('menuitemcheckbox', { name: 'Seat tube top' }).click();
    assert.equal(await undoButton.isEnabled(), true, 'placing a point enables Undo');
    assert.notEqual((await page.locator('#outSeatTubeLength .val').innerText()).trim(), '—', 'seattop readout appears');

    await undoButton.click();
    assert.equal(await undoButton.isDisabled(), true, 'Undo returns to empty history after single edit');
    assert.equal((await page.locator('#outSeatTubeLength .val').innerText()).trim(), '—', 'Undo removes the placed point readout');

    // 2. Replace an existing point via canvas click + menu, then nudge with Arrow keys.
    const replacedX = box.x + box.width * 0.55;
    const replacedY = box.y + box.height * 0.35;
    await page.mouse.click(replacedX, replacedY);
    await page.getByRole('menuitemcheckbox', { name: 'Saddle 80 mm point' }).click();
    const afterReplace = await exportScene();
    assert.notDeepEqual(afterReplace.points.saddle, baseline.points.saddle);

    // Clear focus from the JSON export button and nudge the selected saddle point twice.
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowDown');
    const afterNudge = await exportScene();
    assert.equal(Math.round(afterNudge.points.saddle.x - afterReplace.points.saddle.x), 1);
    assert.equal(Math.round(afterNudge.points.saddle.y - afterReplace.points.saddle.y), 5);

    // 3. Undo one nudge via button, then remaining nudge + replacement via Ctrl/Cmd+Z
    // (verifying shortcut works even while Undo button has focus).
    await undoButton.click();
    let current = await exportScene();
    assert.equal(Math.round(current.points.saddle.x - afterReplace.points.saddle.x), 1);
    assert.equal(Math.round(current.points.saddle.y - afterReplace.points.saddle.y), 0);

    await undoButton.focus();
    await page.keyboard.press(`${modKey}+z`);
    await page.keyboard.press(`${modKey}+z`);
    current = await exportScene();
    assert.deepEqual(current.points.saddle, baseline.points.saddle);
    assert.equal(await undoButton.isDisabled(), true);

    // 4. Dragging a marker is a single undo step.
    const saddleScreen = await page.evaluate(() => {
      const c = document.getElementById('canvas');
      const rect = c.getBoundingClientRect();
      // Demo image is 1200x800 centered via fitView (0.98 * min(w/1200, h/800)).
      const zoom = Math.min(rect.width / 1200, rect.height / 800) * 0.98;
      const x = rect.left + (rect.width - 1200 * zoom) / 2 + 360 * zoom;
      const y = rect.top + (rect.height - 800 * zoom) / 2 + 50 * zoom;
      return { x, y };
    });
    const baselineE = (await page.locator('#outE').innerText()).trim();
    await page.mouse.move(saddleScreen.x, saddleScreen.y);
    await page.mouse.down();
    await page.mouse.move(saddleScreen.x + 24, saddleScreen.y + 18, { steps: 6 });
    await page.mouse.up();

    assert.notEqual((await page.locator('#outE').innerText()).trim(), baselineE, 'drag updates eSTA');
    assert.equal(await undoButton.isEnabled(), true);

    await page.keyboard.press(`${modKey}+z`);
    const afterUndoDrag = await exportScene();
    assert.deepEqual(afterUndoDrag.points, baseline.points, 'one Undo reverts the entire drag');
    assert.equal(await undoButton.isDisabled(), true, 'drag created exactly one undo entry');

    // Align the guide, then measure two off-axis clicks without changing the draft photo.
    const measureTube = page.getByRole('button', { name: 'Measure head tube', exact: true });
    const selectEnds = page.getByRole('button', { name: 'Select tube ends', exact: true });
    const length = page.locator('#outHeadTubeLength .val');
    const liveAngle = page.getByText(/^Live head angle:/);
    await measureTube.click();
    assert.equal(await liveAngle.innerText(), 'Live head angle: 73.0°');
    await selectEnds.click();
    await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.3);
    await page.getByText('Click the bottom of the head tube.', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await liveAngle.count(), 0);
    assert.deepEqual((await exportScene()).points, baseline.points, 'cancel leaves both points intact');

    await measureTube.click();
    const zoom = Math.min(box.width / 1200, box.height / 800) * 0.98;
    const half = Math.min(box.width, box.height) * 0.2;
    const hx = saddleScreen.x + (880 - 360) * zoom + Math.cos(73 * Math.PI / 180) * half / 2;
    const hy = saddleScreen.y + (160 - 50) * zoom + Math.sin(73 * Math.PI / 180) * half / 2;
    const handleX = hx - Math.cos(73 * Math.PI / 180) * half;
    const handleY = hy - Math.sin(73 * Math.PI / 180) * half;
    const handleColor = await canvas.evaluate((element, { x, y }) => {
      const bounds = element.getBoundingClientRect();
      const pixel = element.getContext('2d').getImageData(
        Math.round((x - bounds.left) * element.width / bounds.width),
        Math.round((y - bounds.top) * element.height / bounds.height), 1, 1,
      );
      return [...pixel.data];
    }, { x: handleX, y: handleY });
    assert.deepEqual(handleColor, [94, 234, 212, 255], 'guide handle is visible on the photo');
    const drag = async (x, y, toX, toY) => {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(toX, toY, { steps: 4 });
      await page.mouse.up();
    };
    await drag(hx, hy, hx + 30, hy);
    const axisX = hx + 30;
    await drag(handleX + 30, handleY, axisX, hy - half);
    assert.equal(await liveAngle.innerText(), 'Live head angle: 90.0°');
    await selectEnds.click();
    assert.equal(await liveAngle.innerText(), 'Live head angle: 90.0°');
    const topY = Math.round(hy - 40);
    await page.mouse.click(axisX + 20, topY);
    await page.mouse.click(axisX + 20, topY);
    assert.equal((await length.innerText()).trim(), '—', 'coincident clicks do not finish the measurement');
    await page.mouse.click(axisX - 20, topY + 100);
    await measureTube.waitFor();
    assert.equal(await liveAngle.count(), 0);
    const measured = await exportScene();
    assert.ok(Math.abs(measured.points.headtube.x - measured.points.headbottom.x) * zoom < 2);
    assert.ok(Math.abs((measured.points.headbottom.y - measured.points.headtube.y) * zoom - 100) < 2);
    assert.ok(Math.abs(saddleScreen.x + (measured.points.headtube.x - 360) * zoom - axisX) < 2);
    assert.ok(Number((await page.locator('#outHeadAngle .val').innerText()).trim()) > 89);
    assert.ok(Number((await length.innerText()).trim()) > 0);
    await undoButton.click();
    assert.deepEqual((await exportScene()).points, baseline.points, 'one undo restores both landmarks');

    // 5. Ctrl/Cmd+Z inside a numeric input must not undo canvas points.
    await page.mouse.click(box.x + box.width * 0.45, box.y + box.height * 0.45);
    await page.getByRole('menuitemcheckbox', { name: 'Head tube bottom' }).click();
    assert.notEqual((await page.locator('#outForkLength .val').innerText()).trim(), '—');
    const diagInput = page.getByRole('spinbutton', { name: 'saddle diagonal (mm)', exact: true });
    await diagInput.focus();
    await page.keyboard.press(`${modKey}+z`);
    assert.notEqual((await page.locator('#outForkLength .val').innerText()).trim(), '—', 'Ctrl/Cmd+Z inside an input leaves points intact');

    // 6. Switching tabs preserves the photo tab's undo stack.
    await page.getByRole('button', { name: '+ New bike' }).click();
    assert.equal(await undoButton.isDisabled(), true, 'new empty tab has Undo disabled');
    await page.getByRole('tab', { name: '📷 demo', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#outE').textContent.trim() !== '—');
    assert.equal(await undoButton.isEnabled(), true, 'switching back restores the photo tab undo stack');
    await undoButton.click();
    assert.equal((await page.locator('#outForkLength .val').innerText()).trim(), '—', 'undo still works after returning to the photo tab');

    // 7. Rotating/leveling clears point undo history so coordinates stay aligned with the bitmap.
    await page.evaluate(() => window.rotateScene(3));
    await page.mouse.click(box.x + box.width * 0.45, box.y + box.height * 0.45);
    await page.getByRole('menuitemcheckbox', { name: 'Head tube bottom' }).click();
    assert.equal(await undoButton.isEnabled(), true);
    await page.getByRole('button', { name: 'Level image', exact: true }).click();
    assert.equal(await undoButton.isDisabled(), true, 'Level image clears point undo history');

    assert.deepEqual(errors, [], 'browser must have no page or console errors');
    console.log('PASS point undo UI: button, keyboard shortcut, drag batching, nudge, input isolation, tab switch, and level reset.');
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
