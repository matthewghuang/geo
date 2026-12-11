// Unit tests for per-tab point undo behavior. Run: npm test.
import assert from "node:assert/strict";
import { createAppStore, emptyPoints } from "../src/app/store";
import { buildScene } from "../src/domain/scenes";
import { applyPhotoScene } from "../src/canvas/images";
import { newTab } from "../src/persistence/tabs";

let passed = 0;
function ok(name: string, fn: () => void) {
  fn();
  passed++;
  console.log("PASS " + name);
}

function setupPhotoStore() {
  const store = createAppStore();
  const tab = newTab("Bike 1");
  store.update((d) => {
    d.tabs = [tab];
    d.activeId = tab.id;
  });
  store.runtime.img = { width: 1200, height: 800 } as unknown as HTMLCanvasElement;
  return { store, tab };
}

ok("placePoint pushes undo history and undoPoint restores prior point and selection", () => {
  const { store, tab } = setupPhotoStore();
  store.commands.placePoint("rear", { x: 100, y: 700 });
  store.commands.placePoint("front", { x: 1100, y: 700 });
  store.commands.placePoint("rear", { x: 120, y: 705 });

  let s = store.getSnapshot();
  assert.equal(s.pointHistory[tab.id]?.length, 3);
  assert.deepEqual(s.editor.points.rear, { x: 120, y: 705 });
  assert.equal(s.editor.selected, "rear");

  store.commands.undoPoint();
  s = store.getSnapshot();
  assert.deepEqual(s.editor.points.rear, { x: 100, y: 700 });
  assert.equal(s.editor.selected, "front");
  assert.equal(s.pointHistory[tab.id]?.length, 2);

  store.commands.undoPoint();
  s = store.getSnapshot();
  assert.equal(s.editor.points.front, null);
  assert.equal(s.editor.selected, "rear");

  store.commands.undoPoint();
  s = store.getSnapshot();
  assert.equal(s.editor.points.rear, null);
  assert.equal(s.editor.selected, null);
  assert.equal(s.pointHistory[tab.id]?.length, 0);
});

ok("drag batching collapses multiple movePoint updates into one undo step", () => {
  const { store, tab } = setupPhotoStore();
  store.commands.placePoint("saddle", { x: 360, y: 50 });
  store.commands.selectPoint("saddle");

  store.commands.beginPointDrag();
  store.commands.movePoint("saddle", { x: 365, y: 52 });
  store.commands.movePoint("saddle", { x: 375, y: 58 });
  store.commands.movePoint("saddle", { x: 390, y: 65 });
  store.commands.endPointDrag();

  let s = store.getSnapshot();
  assert.equal(s.pointHistory[tab.id]?.length, 2);
  assert.deepEqual(s.editor.points.saddle, { x: 390, y: 65 });

  store.commands.undoPoint();
  s = store.getSnapshot();
  assert.deepEqual(s.editor.points.saddle, { x: 360, y: 50 });
  assert.equal(s.editor.selected, "saddle");
  assert.equal(s.pointHistory[tab.id]?.length, 1);
});

ok("no-op drag and no-op placePoint do not add undo entries", () => {
  const { store, tab } = setupPhotoStore();
  store.commands.placePoint("bb", { x: 500, y: 700 });
  store.commands.placePoint("bb", { x: 500, y: 700 });
  store.commands.beginPointDrag();
  store.commands.movePoint("bb", { x: 510, y: 710 });
  store.commands.movePoint("bb", { x: 500, y: 700 });
  store.commands.endPointDrag();

  assert.equal(store.getSnapshot().pointHistory[tab.id]?.length, 1);
});

ok("nudgeSelected, deleteSelected, and clearPoints are undoable", () => {
  const { store } = setupPhotoStore();
  store.commands.placePoint("bb", { x: 500, y: 700 });
  store.commands.nudgeSelected(5, -5);
  assert.deepEqual(store.getSnapshot().editor.points.bb, { x: 505, y: 695 });

  store.commands.deleteSelected();
  assert.equal(store.getSnapshot().editor.points.bb, null);
  assert.equal(store.getSnapshot().editor.selected, null);

  store.commands.undoPoint();
  assert.deepEqual(store.getSnapshot().editor.points.bb, { x: 505, y: 695 });
  assert.equal(store.getSnapshot().editor.selected, "bb");

  store.commands.placePoint("tip", { x: 410, y: 60 });
  store.commands.clearPoints();
  assert.equal(store.getSnapshot().editor.points.bb, null);
  assert.equal(store.getSnapshot().editor.points.tip, null);

  store.commands.undoPoint();
  assert.deepEqual(store.getSnapshot().editor.points.bb, { x: 505, y: 695 });
  assert.deepEqual(store.getSnapshot().editor.points.tip, { x: 410, y: 60 });
  assert.equal(store.getSnapshot().editor.selected, "tip");

  store.commands.undoPoint();
  assert.equal(store.getSnapshot().editor.points.tip, null);
  store.commands.undoPoint();
  assert.deepEqual(store.getSnapshot().editor.points.bb, { x: 500, y: 700 });
});

ok("undoPoint cancels an in-progress marker drag and restores pre-drag state", () => {
  const { store } = setupPhotoStore();
  store.commands.placePoint("rear", { x: 100, y: 700 });
  store.commands.beginPointDrag();
  store.runtime.drag = { mode: "marker", key: "rear", x: 100, y: 700, startX: 0, startY: 0 };
  store.commands.movePoint("rear", { x: 140, y: 720 });
  store.commands.undoPoint();

  const s = store.getSnapshot();
  assert.equal(store.runtime.drag, null);
  assert.equal(store.runtime.pointDrag, null);
  assert.deepEqual(s.editor.points.rear, { x: 100, y: 700 });
});

ok("history is scoped per tab and cleared on deleteTab", () => {
  const { store, tab: tab1 } = setupPhotoStore();
  const tab2 = newTab("Bike 2");
  store.update((d) => {
    d.tabs.push(tab2);
  });
  store.commands.placePoint("rear", { x: 100, y: 700 });
  assert.equal(store.getSnapshot().pointHistory[tab1.id]?.length, 1);

  store.update((d) => {
    d.activeId = tab2.id;
    d.editor.points.rear = null;
    d.editor.selected = null;
  });
  store.commands.placePoint("front", { x: 900, y: 600 });
  assert.equal(store.getSnapshot().pointHistory[tab2.id]?.length, 1);
  assert.equal(store.getSnapshot().pointHistory[tab1.id]?.length, 1);

  store.commands.deleteTab(tab1.id);
  assert.equal(store.getSnapshot().pointHistory[tab1.id], undefined);
});

ok("undo history is capped at 100 entries and ignored when no photo or in compare/chart", () => {
  const { store, tab } = setupPhotoStore();
  store.commands.placePoint("rear", { x: 100, y: 700 });
  for (let i = 1; i <= 110; i++) store.commands.nudgeSelected(1, 0);

  assert.equal(store.getSnapshot().pointHistory[tab.id]?.length, 100);
  assert.deepEqual(store.getSnapshot().editor.points.rear, { x: 210, y: 700 });

  store.update((d) => {
    d.compare.active = true;
  });
  store.commands.undoPoint();
  assert.deepEqual(store.getSnapshot().editor.points.rear, { x: 210, y: 700 });

  store.update((d) => {
    d.compare.active = false;
  });
  store.runtime.img = null;
  store.commands.undoPoint();
  assert.deepEqual(store.getSnapshot().editor.points.rear, { x: 210, y: 700 });
});

ok("wheel calibration preloads existing rim points and supports move, nudge, delete, and clear", () => {
  const { store } = setupPhotoStore();
  store.commands.startWheelCalibration("rear");
  store.commands.addWheelCalPoint({ x: 300, y: 400 });
  store.commands.addWheelCalPoint({ x: 500, y: 200 });
  store.commands.addWheelCalPoint({ x: 700, y: 400 });
  store.commands.finishWheelCalibration();
  assert.equal(store.getSnapshot().editor.wheelCircle?.points?.length, 3);

  // Recalibrate preloads prior rim points instead of wiping them
  store.commands.startWheelCalibration("rear");
  assert.equal(store.getSnapshot().editor.wheelCalPoints?.length, 3);
  assert.equal(store.getSnapshot().editor.wheelCalSelected, null);

  // Select, move, nudge, and delete individual point
  store.commands.selectWheelCalPoint(1);
  assert.equal(store.getSnapshot().editor.wheelCalSelected, 1);
  store.commands.moveWheelCalPoint(1, { x: 510, y: 205 });
  assert.deepEqual(store.getSnapshot().editor.wheelCalPoints?.[1], { x: 510, y: 205 });
  store.commands.nudgeWheelCalPoint(-5, 3);
  assert.deepEqual(store.getSnapshot().editor.wheelCalPoints?.[1], { x: 505, y: 208 });
  store.commands.deleteWheelCalPoint();
  assert.equal(store.getSnapshot().editor.wheelCalPoints?.length, 2);
  assert.deepEqual(store.getSnapshot().editor.wheelCalPoints?.[1], { x: 700, y: 400 });

  // Clear wipes all active rim points
  store.commands.clearWheelCalPoints();
  assert.deepEqual(store.getSnapshot().editor.wheelCalPoints, []);
  assert.equal(store.getSnapshot().editor.wheelCalSelected, null);
});

ok("installing a new photo resets calibration inputs from the previous photo", () => {
  const { store } = setupPhotoStore();
  store.update((d) => {
    d.editor.scaleSource = "diagonal";
    d.editor.diagonalMm = 650; d.editor.diagonalRaw = "650";
    d.editor.wheelPreset = "650b"; d.editor.wheelBsdMm = 584; d.editor.wheelBsdRaw = "584";
    d.editor.wheelGHeightMm = 7; d.editor.wheelGHeightRaw = "7";
    d.editor.wheelCircle = { center: { x: 300, y: 400 }, radiusPx: 290 };
    d.editor.focalLength35mm = 50;
    d.editor.flattenImage = true;
    d.editor.rotationDeg = 5;
  });
  store.installBitmap(
    { width: 1200, height: 800 } as unknown as HTMLCanvasElement,
    new Blob(["not an image"]), "fresh.jpg", false,
  );
  const editor = store.getSnapshot().editor;
  assert.equal(editor.scaleSource, "wheel");
  assert.equal(editor.diagonalMm, null);
  assert.equal(editor.diagonalRaw, "");
  assert.equal(editor.wheelPreset, "700c");
  assert.equal(editor.wheelBsdMm, 622);
  assert.equal(editor.wheelBsdRaw, "622");
  assert.equal(editor.wheelGHeightMm, 5.5);
  assert.equal(editor.wheelGHeightRaw, "5.5");
  assert.equal(editor.wheelCircle, null);
  assert.equal(editor.frontWheelCircle, null);
  assert.equal(editor.focalLength35mm, null);
  assert.equal(editor.flattenImage, false);
  assert.equal(editor.rotationDeg, 0);
  assert.deepEqual(editor.imageSize, { width: 1200, height: 800 });
  assert.equal(editor.photoName, "fresh");
});

ok("applying a scene clears calibration inputs the scene does not carry", () => {
  const { store } = setupPhotoStore();
  store.update((d) => {
    d.editor.scaleSource = "diagonal";
    d.editor.diagonalMm = 650; d.editor.diagonalRaw = "650";
    d.editor.wheelPreset = "650b"; d.editor.wheelBsdMm = 584; d.editor.wheelBsdRaw = "584";
    d.editor.wheelGHeightMm = 7; d.editor.wheelGHeightRaw = "7";
    d.editor.wheelCircle = { center: { x: 300, y: 400 }, radiusPx: 290 };
    d.editor.focalLength35mm = 50;
    d.editor.flattenImage = true;
  });
  const scene = buildScene({
    points: emptyPoints(),
    calibration: { source: "wheel", diagonalMm: null },
    photoName: "fresh", rotationDeg: 0,
  });
  store.update((d) => {
    d.tabs[0].scene = scene;
  });
  assert.equal(applyPhotoScene(store, scene, true), true);
  const editor = store.getSnapshot().editor;
  assert.equal(editor.scaleSource, "wheel");
  assert.equal(editor.diagonalMm, null);
  assert.equal(editor.wheelPreset, "700c");
  assert.equal(editor.wheelBsdMm, 622);
  assert.equal(editor.wheelCircle, null);
  assert.equal(editor.frontWheelCircle, null);
  assert.equal(editor.flattenImage, false);
});

ok("view refits when the displayed bitmap bounds change", () => {
  const { store } = setupPhotoStore();
  store.fitView();
  assert.ok(store.runtime.fitKey.startsWith("raw:1200x800"));
  store.runtime.view = { zoom: 1, x: 999, y: 999 };
  store.runtime.img = { width: 600, height: 600 } as unknown as HTMLCanvasElement;
  store.update((d) => { d.editor.selected = null; });
  assert.notEqual(store.runtime.view.x, 999);
  assert.ok(store.runtime.fitKey.startsWith("raw:600x600"));
  store.runtime.view = { zoom: 1, x: 999, y: 999 };
  store.update((d) => { d.editor.rotationDeg = 90; });
  assert.notEqual(store.runtime.view.x, 999);
  assert.ok(store.runtime.fitKey.endsWith(":90"));
});

console.log(`All ${passed} point-undo tests passed.`);

function jpegWithFocal35mm(focal35: number): ArrayBuffer {
  // SOI + APP1 Exif with a little-endian TIFF and FocalLengthIn35mmFilm.
  const buf = new ArrayBuffer(2 + 2 + 2 + 6 + 44);
  const v = new DataView(buf);
  v.setUint16(0, 0xffd8, false);
  v.setUint16(2, 0xffe1, false);
  v.setUint16(4, 2 + 6 + 44, false);
  v.setUint32(6, 0x45786966, false);
  v.setUint16(10, 0, false);
  const t = 12;
  v.setUint16(t, 0x4949, false);
  v.setUint16(t + 2, 42, true);
  v.setUint32(t + 4, 8, true);
  v.setUint16(t + 8, 1, true);
  v.setUint16(t + 10, 0x8769, true);
  v.setUint16(t + 12, 4, true);
  v.setUint32(t + 14, 1, true);
  v.setUint32(t + 18, 26, true);
  v.setUint32(t + 22, 0, true);
  v.setUint16(t + 26, 1, true);
  v.setUint16(t + 28, 0xa405, true);
  v.setUint16(t + 30, 3, true);
  v.setUint32(t + 32, 1, true);
  v.setUint16(t + 36, focal35, true);
  v.setUint32(t + 40, 0, true);
  return buf;
}

(async () => {
  const fakeImage = { width: 1200, height: 800 } as unknown as HTMLCanvasElement;

  const discovered = setupPhotoStore();
  await discovered.store.installBitmap(fakeImage, new Blob([jpegWithFocal35mm(50)]), "photo.jpg", false);
  assert.equal(discovered.store.getSnapshot().editor.focalLength35mm, 50);

  const preserved = setupPhotoStore();
  const saved = buildScene({
    points: emptyPoints(),
    calibration: { source: "wheel", diagonalMm: null, wheelBsdMm: 622, focalLength35mm: 35 },
    photoName: "photo", rotationDeg: 0,
  });
  preserved.store.update((d) => {
    const live = d.tabs.find((tab) => tab.id === preserved.tab.id);
    if (live) live.pendingScene = saved;
  });
  await preserved.store.installBitmap(fakeImage, new Blob([jpegWithFocal35mm(50)]), "photo.jpg", false);
  assert.equal(preserved.store.getSnapshot().editor.focalLength35mm, 35);
  console.log("All EXIF focal regression tests passed.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
