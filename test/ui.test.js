'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const entry = path.resolve(__dirname, '../dist/index.html');
if (!fs.existsSync(entry)) throw new Error('Build missing: run npm run build before UI smoke.');

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ acceptDownloads: true, offline: true });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.goto(pathToFileURL(entry).href, { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Demo' }).click();
    await page.waitForFunction(() => document.querySelector('#outE').textContent.trim() !== '—');
    assert.equal(await page.getByRole('tab', { selected: true }).innerText(), '📷 demo');
    await page.getByRole('button', { name: '+ New bike' }).click();
    await page.getByRole('button', { name: 'Enter measurements' }).click();
    const axleY = Number(await page.locator('.chart-datum line').first().getAttribute('y1'));
    const assertOnAxlePlane = async (field) => {
      assert.equal(await page.locator(`[data-angle="${field}"] .chart-angle-wedge`).count(), 1, `${field} renders angle wedge`);
      assert.equal(await page.locator(`[data-angle="${field}"] .chart-measure-line`).count(), 1, `${field} renders angle arc`);
      const refY = Number(await page.locator(`[data-angle="${field}"] .chart-angle-ref`).first().getAttribute('y1'));
      assert.ok(Math.abs(refY - axleY) < 1e-6, `${field} reference axis lies on axle plane (${refY} vs ${axleY})`);
    };
    for (const field of ['seatTubeAngleDeg', 'headTubeAngleDeg']) await assertOnAxlePlane(field);
    await page.getByRole('button', { name: 'Bike fit' }).click();
    await assertOnAxlePlane('saddleAngleDeg');
    assert.equal(await page.locator('[data-angle="stemAngleDeg"] .chart-angle-wedge').count(), 1, 'stemAngleDeg renders angle wedge');
    assert.equal(await page.locator('[data-angle="stemAngleDeg"] .chart-measure-line').count(), 1, 'stemAngleDeg renders angle arc');
    await page.getByRole('button', { name: 'Frame geometry' }).click();
    await page.getByLabel('Bike name / frame size').fill('Smoke frame');
    await page.locator('[name="stackMm"]').fill('560');
    await page.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await page.getByRole('button', { name: 'Enter measurements' }).isVisible(), true);

    await page.getByRole('button', { name: 'Enter measurements' }).click();
    await page.getByRole('button', { name: 'Add chart bike' }).click();
    assert.notEqual((await page.getByRole('alert').innerText()).trim(), '');
    await page.getByLabel('Bike name / frame size').fill('Smoke frame');
    for (const [name, value] of Object.entries({
      stackMm: '560', reachMm: '385', wheelbaseMm: '1000',
      chainstayMm: '410', bbDropMm: '70',
    })) await page.locator(`[name="${name}"]`).fill(value);
    await page.locator('[name="bbDropMm"]').press('Enter');
    await page.getByRole('button', { name: 'Add chart bike' }).waitFor({ state: 'hidden' });
    assert.equal(await page.getByRole('tab', { selected: true }).innerText(), 'Smoke frame');
    const assertChartFitsViewport = async (label) => {
      await page.locator('#canvas').waitFor({ state: 'visible' });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const box = await page.locator('#canvas').evaluate(canvas => {
        const ctx = canvas.getContext('2d');
        const { width, height } = canvas;
        const data = ctx.getImageData(0, 0, width, height).data;
        let minX = width, minY = height, maxX = -1, maxY = -1;
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 4;
            if (Math.abs(data[i] - 35) > 8 || Math.abs(data[i + 1] - 38) > 8 || Math.abs(data[i + 2] - 42) > 8) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }
        return { width, height, minX, minY, maxX, maxY };
      });
      assert.ok(box.maxX >= box.minX && box.maxY >= box.minY, `${label}: chart pixels must be visible on canvas`);
      assert.ok(box.minX > 0 && box.maxX < box.width - 1, `${label}: chart must fit inside canvas horizontally (${box.minX}..${box.maxX} of ${box.width})`);
      assert.ok(box.minY > 0 && box.maxY >= box.height * 0.6, `${label}: chart must span vertically inside canvas (${box.minY}..${box.maxY} of ${box.height})`);
      const spanX = box.maxX - box.minX;
      const spanY = box.maxY - box.minY;
      assert.ok(spanX >= box.width * 0.5 || spanY >= box.height * 0.5, `${label}: chart must zoom to fill viewport (${spanX}x${spanY} in ${box.width}x${box.height})`);
      const centerX = (box.minX + box.maxX) / 2;
      const centerY = (box.minY + box.maxY) / 2;
      assert.ok(Math.abs(centerX - box.width / 2) <= box.width * 0.15, `${label}: chart must be centered horizontally (${centerX} vs ${box.width / 2})`);
      assert.ok(Math.abs(centerY - box.height / 2) <= box.height * 0.15, `${label}: chart must be centered vertically (${centerY} vs ${box.height / 2})`);
    };
    await assertChartFitsViewport('after Add chart bike');
    assert.equal(await page.getByRole('tab').first().innerText(), '📷 demo');
    await page.getByRole('tab').first().evaluate(node => {
      window.photoTabLabels = [node.textContent];
      window.photoTabObserver = new MutationObserver(() => {
        window.photoTabLabels.push(node.textContent);
      });
      window.photoTabObserver.observe(node, {
        childList: true, characterData: true, subtree: true,
      });
    });
    const previousFrame = await page.locator('#canvas').evaluate(canvas => canvas.toDataURL());
    await page.evaluate(() => {
      const prototype = HTMLImageElement.prototype;
      const src = Object.getOwnPropertyDescriptor(prototype, 'src');
      Object.defineProperty(prototype, 'src', {
        ...src,
        set(value) {
          Object.defineProperty(prototype, 'src', src);
          window.resumePhotoLoad = () => src.set.call(this, value);
        },
      });
    });
    await page.getByRole('tab').first().click();
    await page.waitForFunction(() => typeof window.resumePhotoLoad === 'function');
    assert.equal(await page.locator('#canvas').evaluate(canvas => canvas.toDataURL()),
      previousFrame, 'keep the previous frame visible while the next photo decodes');
    assert.equal(await page.getByText('Drop a photo here, or use Load photo above').isVisible(), false,
      'do not flash the empty-photo prompt while restoring a saved photo');
    await page.evaluate(() => window.resumePhotoLoad());
    await page.waitForFunction(() => document.querySelector('#outE').textContent.trim() !== '—');
    assert.equal(await page.getByRole('tab', { selected: true }).innerText(), '📷 demo');
    const photoTabLabels = await page.evaluate(() => {
      window.photoTabObserver.disconnect();
      return window.photoTabLabels;
    });
    assert.deepEqual([...new Set(photoTabLabels)], ['📷 demo'],
      'photo tab keeps its camera prefix while its image is restored');
    assert.notEqual(await page.locator('#canvas').evaluate(canvas => canvas.toDataURL()),
      previousFrame, 'replace the previous frame when the photo is ready');
    const tabFocusStyle = () => page.getByRole('tab', { selected: true }).evaluate(node => {
      const style = getComputedStyle(node);
      return {
        border: style.borderWidth,
        outline: style.outlineStyle,
        shadow: style.boxShadow,
        textDecoration: style.textDecorationLine,
      };
    });
    const borderlessTab = { border: '0px', outline: 'none', shadow: 'none', textDecoration: 'none' };
    assert.deepEqual(await tabFocusStyle(), borderlessTab, 'clicking a tab must not add a border, focus ring, or text underline');

    const exportPoints = async () => {
      const [download] = await Promise.all([
        page.waitForEvent('download'), page.getByRole('button', { name: 'JSON' }).click(),
      ]);
      return JSON.parse(fs.readFileSync(await download.path(), 'utf8')).points;
    };
    const pointsBefore = await exportPoints();
    await page.getByRole('button', { name: '76°' }).click();
    const angle = page.getByRole('slider', { name: 'Protractor angle' });
    await angle.focus();
    const initialAngle = Number(await angle.getAttribute('aria-valuenow'));
    await angle.press('ArrowRight');
    assert.equal(Number(await angle.getAttribute('aria-valuenow')), initialAngle + 0.5);
    assert.deepEqual(await exportPoints(), pointsBefore, 'slider ArrowRight must not nudge canvas points');
    const angleTrack = await page.locator('#thetaSlider').boundingBox();
    await page.mouse.click(angleTrack.x + angleTrack.width * 2 / 3, angleTrack.y + angleTrack.height / 2);
    assert.deepEqual(await exportPoints(), pointsBefore, 'slider pointer input must not nudge canvas points');
    await page.getByRole('button', { name: '80°' }).click();
    assert.equal(await page.getByRole('button', { name: '80°' }).getAttribute('aria-pressed'), 'true');
    assert.equal(Number(await angle.getAttribute('aria-valuenow')), 80);
    const protractor = page.getByRole('switch', { name: 'Protractor' });
    await protractor.focus();
    await page.keyboard.press('Space');
    assert.equal(await protractor.getAttribute('aria-checked'), 'false', 'Space toggles switch off');
    assert.equal(await protractor.evaluate(node => node === document.activeElement), true, 'Space keeps keyboard focus on switch');
    await page.keyboard.press('Space');
    assert.equal(await protractor.getAttribute('aria-checked'), 'true', 'Space toggles switch on');
    await page.getByRole('spinbutton', { name: 'saddle diagonal (mm)', exact: true }).fill('630');
    assert.match(await page.locator('#calOut').innerText(), /^630 mm/);
    await page.getByRole('button', { name: '+ New bike' }).click();

    await page.getByRole('button', { name: '+ Compare' }).click();
    assert.equal(await page.locator('#btnProtractor').isDisabled(), true);
    assert.equal(await page.locator('#thetaSlider').getAttribute('aria-disabled'), 'true');
    assert.equal(await page.locator('#btnTabMenu').count(), 0);
    assert.equal(await page.getByRole('checkbox').last().isDisabled(), true);
    for (const name of [/demo/, /Smoke frame/]) {
      const bikeId = await page.getByRole('checkbox', { name }).getAttribute('data-tab-id');
      const row = page.locator(`#cmpCards article[data-tab-id="${bikeId}"]`);
      const color = await row.getAttribute('data-color');
      const rgb = `rgb(${[1, 3, 5].map(start => parseInt(color.slice(start, start + 2), 16)).join(', ')})`;
      for (const swatch of [
        page.locator(`label[for="cmp-inc-${bikeId}"] .cmp-sw`),
        row.locator('.cmp-sw'),
      ]) {
        const bounds = await swatch.boundingBox();
        assert.ok(bounds && bounds.width >= 12 && bounds.height >= 12,
          'each bike has a visible color square beside its name in the list and card');
        assert.equal(await swatch.evaluate(node => getComputedStyle(node).backgroundColor), rgb,
          'each color square matches its bike color');
      }
    }
    const reference = page.locator('#cmpRef');
    await reference.selectOption({ label: 'Smoke frame' });
    assert.equal(await reference.locator('option:checked').innerText(), 'Smoke frame');
    const overlay = page.getByRole('switch', { name: 'Photo overlay' });
    await overlay.click();
    assert.equal(await overlay.getAttribute('aria-checked'), 'true');
    const opacity = page.getByRole('slider', { name: 'Overlay opacity' });
    await opacity.focus();
    const initialOpacity = Number(await opacity.getAttribute('aria-valuenow'));
    await opacity.press('ArrowLeft');
    assert.ok(Math.abs(Number(await opacity.getAttribute('aria-valuenow')) - (initialOpacity - 0.05)) < 1e-9);
    const include = page.getByRole('checkbox').first();
    const includedId = await include.getAttribute('data-tab-id');
    await include.click();
    assert.equal(await include.getAttribute('aria-checked'), 'false');
    assert.equal(await page.locator(`#cmpCards article[data-tab-id="${includedId}"]`).count(), 0);
    assert.equal(await page.locator(`label[for="cmp-inc-${includedId}"] .cmp-sw`).isVisible(), true,
      'the color key stays visible when its bike is excluded');
    await include.click();
    assert.equal(await page.locator(`#cmpCards article[data-tab-id="${includedId}"]`).count(), 1);

    const tabs = page.getByRole('tab');
    await tabs.first().focus();
    await page.keyboard.press('ArrowRight');
    await page.getByRole('tab', { name: /Smoke frame/, selected: true }).waitFor({ timeout: 2000 });
    assert.deepEqual(await tabFocusStyle(), borderlessTab, 'keyboard focus must not add a border, focus ring, or text underline');
    assert.equal(await page.getByRole('tab', { selected: true }).evaluate(node =>
      node === document.activeElement
    ), true, 'keyboard navigation must focus the selected tab');
    const compareTab = page.getByRole('tab', { name: 'Compare', exact: true });
    assert.equal(await compareTab.isVisible(), true, 'Compare stays available after switching to a bike');
    assert.equal(await compareTab.getAttribute('aria-selected'), 'false');
    await compareTab.click();
    assert.equal(await compareTab.getAttribute('aria-selected'), 'true');
    assert.equal(await reference.locator('option:checked').innerText(), 'Smoke frame',
      'returning through the Compare tab keeps the comparison settings');
    assert.equal(await overlay.getAttribute('aria-checked'), 'true');
    await tabs.nth(1).click();
    await page.getByRole('button', { name: 'Edit geometry' }).click();
    await page.getByLabel('Bike name / frame size').fill('Updated smoke frame');
    await page.getByRole('button', { name: 'Save geometry' }).click();
    assert.match(await page.getByRole('tab', { selected: true }).innerText(), /Updated smoke frame/);
    await assertChartFitsViewport('after Save geometry');
    const [download] = await Promise.all([
      page.waitForEvent('download'), page.getByRole('button', { name: 'PNG' }).click(),
    ]);
    assert.match(download.suggestedFilename(), /\.png$/i);
    const bikeTabs = tabs.filter({ hasNotText: /^Compare$/ });
    const originalOrder = await bikeTabs.allTextContents();
    const chartTab = page.getByRole('tab', { name: 'Updated smoke frame', exact: true });
    const demoTab = page.getByRole('tab', { name: '📷 demo', exact: true });
    await chartTab.dragTo(demoTab, { targetPosition: { x: 4, y: 16 } });
    const chartFirst = [originalOrder[1], originalOrder[0], ...originalOrder.slice(2)];
    assert.deepEqual(await bikeTabs.allTextContents(), chartFirst, 'dropping on the left inserts before the target');
    assert.equal(await chartTab.getAttribute('aria-selected'), 'true');

    const lastTab = bikeTabs.last();
    const lastBounds = await lastTab.boundingBox();
    await chartTab.dragTo(lastTab, { targetPosition: { x: lastBounds.width - 4, y: 16 } });
    const chartLast = [...originalOrder.filter(name => name !== originalOrder[1]), originalOrder[1]];
    assert.deepEqual(await bikeTabs.allTextContents(), chartLast, 'dropping on the right inserts after the target');
    await chartTab.dragTo(chartTab);
    assert.deepEqual(await bikeTabs.allTextContents(), chartLast, 'dropping on the source leaves the order unchanged');

    await chartTab.focus();
    await chartTab.press('Alt+ArrowLeft');
    const savedOrder = await bikeTabs.allTextContents();
    assert.deepEqual(await tabs.allTextContents(), [...savedOrder, 'Compare'],
      'Compare stays at the end while bike tabs are reordered');
    assert.deepEqual(savedOrder, [chartLast[0], chartLast[2], chartLast[1]]);
    assert.equal(await chartTab.evaluate(node => node === document.activeElement), true);
    await page.reload();
    await chartTab.waitFor();
    assert.deepEqual(await bikeTabs.allTextContents(), savedOrder, 'tab order survives reload');
    assert.equal(await chartTab.getAttribute('aria-selected'), 'true');
    await page.getByRole('button', { name: 'Edit geometry' }).click();
    assert.equal(await page.getByLabel('Bike name / frame size').inputValue(), 'Updated smoke frame');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: '+ New bike' }).click();
    await page.getByRole('button', { name: 'Enter measurements' }).click();
    await chartTab.click();
    await assertChartFitsViewport('after switching from chart form to chart tab');
    await bikeTabs.last().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await chartTab.waitFor();
    await page.getByRole('button', { name: '+ Compare' }).click();
    assert.deepEqual(await tabs.allTextContents(), [...savedOrder, 'Compare']);
    assert.equal(await page.getByRole('tab', { name: 'Compare', exact: true }).getAttribute('draggable'), null);

    const rename = page.getByRole('textbox', { name: 'Bike name', exact: true });
    await page.getByRole('tab', { name: 'Compare', exact: true }).dblclick();
    assert.equal(await rename.isVisible(), false, 'Compare is not a bike and cannot be renamed');
    await demoTab.dblclick();
    await rename.waitFor({ state: 'visible' });
    assert.equal(await demoTab.getAttribute('aria-selected'), 'true', 'double-click activates an inactive bike');
    assert.equal(await rename.inputValue(), 'demo');
    assert.equal(await page.getByRole('menu', { name: 'Bike actions' }).isVisible(), false, 'double-click must not open the menu');
    const tabBounds = await demoTab.boundingBox();
    const renameBounds = await rename.boundingBox();
    assert.ok(renameBounds.x >= tabBounds.x && renameBounds.y >= tabBounds.y &&
      renameBounds.x + renameBounds.width <= tabBounds.x + tabBounds.width &&
      renameBounds.y + renameBounds.height <= tabBounds.y + tabBounds.height,
    'rename input must stay inside the tab bounds');
    assert.equal(await rename.evaluate(node =>
      node === document.activeElement && node.selectionStart === 0 && node.selectionEnd === node.value.length
    ), true, 'double-click focuses and selects the current bike name');
    await rename.press('ArrowLeft');
    assert.equal(await rename.evaluate(node => node === document.activeElement), true, 'arrow keys edit the name instead of switching tabs');
    assert.equal(await demoTab.getAttribute('aria-selected'), 'true');
    await rename.fill('Renamed photo');
    await rename.press('Enter');
    const renamedPhoto = page.getByRole('tab', { name: '📷 Renamed photo', exact: true });
    await renamedPhoto.waitFor();
    await chartTab.dblclick();
    assert.equal(await rename.inputValue(), 'Updated smoke frame', 'chart name remains editable');
    await rename.fill('Discarded name');
    await rename.press('Escape');
    assert.equal(await chartTab.innerText(), 'Updated smoke frame', 'Escape cancels the rename');
    await chartTab.dblclick();
    await rename.fill('Renamed chart');
    await page.getByRole('button', { name: 'Edit geometry' }).click();
    const renamedChart = page.getByRole('tab', { name: 'Renamed chart', exact: true });
    await renamedChart.waitFor();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.reload();
    await renamedChart.waitFor();
    assert.equal(await renamedPhoto.isVisible(), true, 'photo tab rename survives reload');
    assert.equal(await renamedChart.getAttribute('aria-selected'), 'true', 'chart tab rename on blur survives reload');
    assert.equal(await page.getByRole('button', { name: 'Bike tab menu' }).count(), 0);
    await renamedChart.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
    assert.equal(await page.getByRole('menu', { name: 'Bike actions' }).isVisible(), false, 'menu Rename closes the menu');
    assert.equal(await rename.inputValue(), 'Renamed chart', 'menu Rename uses the tab editor');
    await rename.press('Escape');
    assert.deepEqual(errors, [], 'browser must have no page or console errors');
    console.log('UI smoke passed: offline forms, controls, comparison, tabs and export.');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
