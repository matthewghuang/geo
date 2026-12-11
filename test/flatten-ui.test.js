'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const entry = path.resolve(__dirname, '../dist/index.html');
if (!fs.existsSync(entry)) throw new Error('Build missing: run npm run build first.');

async function launchBrowser() {
  if (fs.existsSync(chromium.executablePath())) {
    return chromium.launch({ headless: true });
  }
  const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (fs.existsSync(chromePath)) {
    return chromium.launch({ headless: true, executablePath: chromePath });
  }
  return chromium.launch({ headless: true, channel: 'chrome' });
}

(async () => {
  const browser = await launchBrowser();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esta-flatten-'));
  try {
    const context = await browser.newContext({ acceptDownloads: true, offline: true, viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

    await page.goto(pathToFileURL(entry).href, { waitUntil: 'load' });

    // Generate a perspective-tilted synthetic bike PNG (yaw=18°, pitch=14°, roll=8°) directly in-browser
    const synth = await page.evaluate(() => {
      const W = 1000, H = 640, f = 920, z0 = 2600;
      const yaw = 18 * Math.PI / 180, pitch = 14 * Math.PI / 180, roll = 8 * Math.PI / 180;
      const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
      const cr = Math.cos(roll), sr = Math.sin(roll);
      const proj = (X, Y, Z = 0) => {
        const x1 = (X - 500) * cy - Z * sy, y1 = Y, z1 = -(X - 500) * sy - Z * cy;
        const y2 = y1 * cp - z1 * sp, z2 = y1 * sp + z1 * cp + z0;
        const u = (f * x1) / z2, v = -(f * y2) / z2;
        return { x: W / 2 + u * cr - v * sr, y: H / 2 + u * sr + v * cr };
      };
      const R = 633 / 2;
      const cnv = document.createElement('canvas');
      cnv.width = W; cnv.height = H;
      const ctx = cnv.getContext('2d');
      ctx.fillStyle = '#181a1d';
      ctx.fillRect(0, 0, W, H);
      // Draw bright red rear rim and bright cyan front rim
      const drawRim = (cxW, color) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 6;
        ctx.beginPath();
        for (let i = 0; i <= 180; i++) {
          const a = (i / 180) * Math.PI * 2;
          const p = proj(cxW + R * Math.cos(a), R * Math.sin(a), 0);
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.closePath();
        ctx.stroke();
      };
      drawRim(0, '#ff00d4');
      drawRim(1000, '#00ff66');
      // Draw simple frame triangle in bright yellow
      const rear = proj(0, 0, 0), front = proj(1000, 0, 0);
      const bb = proj(400, -70, 0), saddle = proj(260, 580, 0), ht = proj(820, 480, 0);
      ctx.strokeStyle = '#ffd500';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(rear.x, rear.y); ctx.lineTo(bb.x, bb.y); ctx.lineTo(ht.x, ht.y);
      ctx.moveTo(bb.x, bb.y); ctx.lineTo(saddle.x, saddle.y);
      ctx.stroke();

      const angs = [0, 60, 120, 180, 240, 300];
      const rearRimPts = angs.map((d) => proj(R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180), 0));
      const frontRimPts = angs.map((d) => proj(1000 + R * Math.cos(d * Math.PI / 180), R * Math.sin(d * Math.PI / 180), 0));
      const scene = {
        version: 6,
        tool: 'esta-photo-tool',
        photoName: 'oblique-bike',
        imageRotationDeg: 0,
        imageSize: { width: W, height: H },
        calibration: {
          source: 'wheel',
          diagonalMm: null,
          wheelBsdMm: 622,
          wheelGHeightMm: 5.5,
          wheelCircle: { center: rear, radiusPx: 110, points: rearRimPts },
          frontWheelCircle: { center: front, radiusPx: 120, points: frontRimPts },
        },
        points: {
          rear: proj(0, 0, 75),
          front: proj(1000, 0, 55),
          bb: proj(400, -70, 75),
          saddle,
          tip: null, headtube: ht, bar: null,
          headbottom: null, seattop: null, toprear: null, topfront: null,
        },
        results: {},
      };
      return {
        pngBase64: cnv.toDataURL('image/png').replace(/^data:image\/png;base64,/, ''),
        sceneJson: JSON.stringify(scene),
      };
    });

    const pngPath = path.join(tmpDir, 'oblique-bike.png');
    const jsonPath = path.join(tmpDir, 'oblique-bike.json');
    fs.writeFileSync(pngPath, Buffer.from(synth.pngBase64, 'base64'));
    fs.writeFileSync(jsonPath, synth.sceneJson);

    // Load photo and import 2D calibrated scene
    await page.locator('#fileInput').setInputFiles(pngPath);
    await page.waitForFunction(() => window.__estaPhotoSeq >= 1);
    await page.locator('#importInput').setInputFiles(jsonPath);
    await page.locator('#btnParallaxFlatten').waitFor({ state: 'visible' });
    const centerHeight = Number(await page.locator('#outH').innerText());
    const spindleHeight = Number(await page.locator('#outSpindleHeight').innerText());
    assert.ok(Math.abs(centerHeight - Math.hypot(140, 650)) < 1.5, `centerline saddle height: ${centerHeight}`);
    assert.ok(Math.abs(spindleHeight - Math.hypot(140, 650, 75)) < 1.5, `spindle saddle height: ${spindleHeight}`);
    assert.equal(await page.locator('#btnScaleWheelbase').count(), 0, 'wheelbase scale toggle removed');
    assert.equal(await page.locator('#wheelbaseInput').count(), 0, 'wheelbase input removed');

    // Enter on a focused wheel-calibration button must activate that button,
    // not the global shortcut that finishes calibration.
    await page.locator('#btnCalibrateRearWheel').click();
    await page.locator('#btnFinishWheelCal').waitFor({ state: 'visible' });
    await page.locator('#btnClearWheelCal').click();
    await page.locator('#btnCalibrateWheel').focus();
    await page.keyboard.press('Enter');
    await page.locator('#btnFinishWheelCal').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#btnCalibrateRearWheel').isVisible(), true, 'Enter activated Cancel instead of finishing calibration');

    // Escape still cancels calibration when a calibration button has focus.
    await page.locator('#btnCalibrateRearWheel').click();
    await page.locator('#btnFinishWheelCal').waitFor({ state: 'visible' });
    await page.locator('#btnCalibrateWheel').focus();
    await page.keyboard.press('Escape');
    await page.locator('#btnFinishWheelCal').waitFor({ state: 'hidden' });

    const measureCanvasRims = () => page.locator('#canvas').evaluate((canvas) => {
      const ctx = canvas.getContext('2d');
      const { width, height } = canvas;
      const data = ctx.getImageData(0, 0, width, height).data;
      const stats = (match) => {
        let minX = width, maxX = -1, minY = height, maxY = -1, count = 0;
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 4;
            if (match(data[i], data[i + 1], data[i + 2])) {
              if (x < minX) minX = x; if (x > maxX) maxX = x;
              if (y < minY) minY = y; if (y > maxY) maxY = y;
              count++;
            }
          }
        }
        return {
          count,
          cx: (minX + maxX) / 2,
          cy: (minY + maxY) / 2,
          w: maxX - minX,
          h: maxY - minY,
        };
      };
      const rear = stats((r, g, b) => r > 220 && g < 40 && b > 180);
      const front = stats((r, g, b) => r < 40 && g > 220 && b > 70 && b < 140);
      return { rear, front };
    });

    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const before = await measureCanvasRims();
    assert.ok(before.rear.count > 100 && before.front.count > 100, 'raw rims rendered');
    const beforeRollPx = Math.abs(before.front.cy - before.rear.cy);
    assert.ok(beforeRollPx > 15, `expected raw photo to be visibly tilted, got Δy=${beforeRollPx.toFixed(1)} px`);
    const beforeSizeRatio = before.front.w / before.rear.w;
    assert.ok(Math.abs(beforeSizeRatio - 1) > 0.05, `expected raw wheel size difference from yaw, got ratio=${beforeSizeRatio.toFixed(3)}`);

    if (process.env.CAPTURE_DIR) {
      await page.screenshot({ path: path.join(process.env.CAPTURE_DIR, 'before-flatten.png') });
    }

    // Toggle Flatten perspective ON
    await page.locator('#btnParallaxFlatten').click();
    await page.waitForFunction(() => document.querySelector('#btnParallaxFlatten')?.getAttribute('aria-pressed') === 'true');
    assert.equal(await page.locator('#btnLevel').isDisabled(), true, 'Level image disabled when flattened');
    const caption = await page.locator('#calCaption').innerText();
    assert.match(caption, /Perspective flattened/i);

    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const after = await measureCanvasRims();
    assert.ok(after.rear.count > 100 && after.front.count > 100, 'flattened rims rendered');

    // Verify auto-leveling (front & rear rim centers share Y)
    const afterRollPx = Math.abs(after.front.cy - after.rear.cy);
    assert.ok(afterRollPx < 4, `expected flattened rims to be horizontally leveled, got Δy=${afterRollPx.toFixed(1)} px`);
    // Verify both rims are round (w ≈ h) and equal diameter (front.w ≈ rear.w)
    const rearAspect = after.rear.w / after.rear.h;
    const frontAspect = after.front.w / after.front.h;
    const afterSizeRatio = after.front.w / after.rear.w;
    assert.ok(Math.abs(rearAspect - 1) < 0.05, `rear rim should be round, got w/h=${rearAspect.toFixed(3)}`);
    assert.ok(Math.abs(frontAspect - 1) < 0.05, `front rim should be round, got w/h=${frontAspect.toFixed(3)}`);
    assert.ok(Math.abs(afterSizeRatio - 1) < 0.05, `front & rear rims should match size, got ratio=${afterSizeRatio.toFixed(3)}`);
    if (process.env.CAPTURE_DIR) {
      await page.screenshot({ path: path.join(process.env.CAPTURE_DIR, 'after-flatten.png') });
    }

    // Verify clicking on flattened canvas opens point menu and places Saddle tip
    const canvasBox = await page.locator('#canvas').boundingBox();
    await page.mouse.click(canvasBox.x + canvasBox.width * 0.45, canvasBox.y + canvasBox.height * 0.25);
    await page.locator('#toolMenu').waitFor({ state: 'visible' });
    await page.locator('#toolMenu').getByRole('menuitemcheckbox', { name: /Saddle tip/i }).click();
    await page.waitForFunction(() => document.querySelector('#outTipS')?.textContent.trim() !== '—');

    // Verify Parallax debug grid works alongside flattened mode
    await page.locator('#btnParallaxGrid').click();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.locator('#btnParallaxGrid').click();

    // Verify PNG export works with flattened image
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'PNG', exact: true }).click(),
    ]);
    const exportPath = path.join(tmpDir, 'export.png');
    await download.saveAs(exportPath);
    const exportedBytes = fs.readFileSync(exportPath);
    assert.equal(exportedBytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'exported valid PNG');

    // Verify Compare mode photo overlay renders the flattened photo alongside a second bike
    await page.getByRole('button', { name: '+ New bike' }).click();
    await page.getByRole('button', { name: 'Demo' }).click();
    await page.waitForFunction(() => document.querySelector('#outE')?.textContent.trim() !== '—');
    await page.locator('#btnCompare').click();
    await page.locator('#cmpOverlay').click();
    await page.waitForFunction(() => window.__estaCompare && window.__estaCompare.photos.ready >= 2);
    const cmpPhotos = await page.evaluate(() => window.__estaCompare.photos);
    assert.equal(cmpPhotos.ready, cmpPhotos.wanted, 'all compare photos including flattened bike rendered');

    // Leave compare, switch back to oblique-bike tab, verify flatten state persisted, then toggle OFF
    await page.locator('#btnCompare').click();
    await page.getByRole('tab', { name: /oblique-bike/i }).click();
    await page.waitForFunction(() => document.querySelector('#btnParallaxFlatten')?.getAttribute('aria-pressed') === 'true');
    await page.locator('#btnParallaxFlatten').click();
    await page.waitForFunction(() => document.querySelector('#btnParallaxFlatten')?.getAttribute('aria-pressed') === 'false');
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const restored = await measureCanvasRims();
    assert.ok(Math.abs(restored.front.cy - restored.rear.cy) > 15, `toggling off restores raw tilted photo, got ${JSON.stringify(restored)}`);

    // Flatten disables reset rotation the same way it disables level.
    await page.locator('#btnLevel').click();
    await page.waitForFunction(() => !document.querySelector('#btnResetRot')?.disabled);
    assert.equal(await page.locator('#btnLevel').isDisabled(), true, 'Level image disabled after leveling');
    await page.locator('#btnParallaxFlatten').click();
    await page.waitForFunction(() => document.querySelector('#btnParallaxFlatten')?.getAttribute('aria-pressed') === 'true');
    assert.equal(await page.locator('#btnResetRot').isDisabled(), true, 'Reset rotation disabled when flattened');
    assert.equal(await page.locator('#btnLevel').isDisabled(), true, 'Level image disabled when flattened');

    assert.deepEqual(errors, [], 'no console or page errors');
    console.log('PASS flatten UI test', {
      before: { rollPx: beforeRollPx.toFixed(1), sizeRatio: beforeSizeRatio.toFixed(3) },
      after: { rollPx: afterRollPx.toFixed(1), rearAspect: rearAspect.toFixed(3), frontAspect: frontAspect.toFixed(3), sizeRatio: afterSizeRatio.toFixed(3) },
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
