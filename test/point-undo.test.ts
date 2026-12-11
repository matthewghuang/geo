// Unit tests for per-tab point undo behavior. Run: npm test.
import assert from "node:assert/strict";
import { createAppStore } from "../src/app/store";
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

console.log(`All ${passed} point-undo tests passed.`);
