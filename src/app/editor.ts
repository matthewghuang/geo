import type { AppCommands, AppSnapshot, AppStore } from "./store";
import { emptyPoints, compareSettings } from "./store";
import { POINT_KEYS, type Points } from "../domain/types";
import type { PointHistoryEntry } from "./runtime";
import { importScene } from "../domain/scenes";
import { newTab } from "../persistence/tabs";
import { bitmapSize } from "./runtime";
import {
  applyPhotoScene,
  loadPhotoFile,
  rotateScene,
  levelScene,
  resetRotation,
} from "../canvas/images";

const MAX_POINT_HISTORY = 100;

export function clonePoints(points: Points): Points {
  const copy = emptyPoints();
  for (const key of POINT_KEYS) {
    const point = points[key];
    if (point) copy[key] = { x: point.x, y: point.y };
  }
  return copy;
}

function pointsEqual(a: Points, b: Points): boolean {
  for (const key of POINT_KEYS) {
    const pa = a[key];
    const pb = b[key];
    if (pa === pb) continue;
    if (!pa || !pb || pa.x !== pb.x || pa.y !== pb.y) return false;
  }
  return true;
}

function pushPointHistory(
  draft: AppSnapshot,
  tabId: string,
  entry: PointHistoryEntry,
): void {
  const stack = draft.pointHistory[tabId] ?? [];
  const next =
    stack.length >= MAX_POINT_HISTORY
      ? stack.slice(stack.length - MAX_POINT_HISTORY + 1)
      : stack.slice();
  next.push(entry);
  draft.pointHistory[tabId] = next;
}

export function clearPointHistory(
  draft: AppSnapshot,
  tabId: string | null,
): void {
  if (tabId) delete draft.pointHistory[tabId];
}

export function createEditorCommands(
  store: AppStore,
): Pick<
  AppCommands,
  | "setTheta"
  | "setProtractor"
  | "selectPoint"
  | "placePoint"
  | "movePoint"
  | "beginPointDrag"
  | "endPointDrag"
  | "nudgeSelected"
  | "deleteSelected"
  | "clearPoints"
  | "undoPoint"
  | "setWheelbase"
  | "setDiagonal"
  | "setScaleSource"
  | "loadPhoto"
  | "rotateScene"
  | "levelScene"
  | "resetRotation"
  | "importJSON"
> {
  function editable() {
    const s = store.getSnapshot();
    return !s.compare.active && !s.editor.chartScene && !s.chartForm.open;
  }
  function snapshotPoints(s: AppSnapshot): PointHistoryEntry {
    return {
      points: clonePoints(s.editor.points),
      selected: s.editor.selected,
    };
  }
  function recordHistory(draft: AppSnapshot, entry: PointHistoryEntry): void {
    if (draft.activeId) pushPointHistory(draft, draft.activeId, entry);
  }
  function importText(text: string): void {
    const s = store.getSnapshot();
    if (s.compare.active || s.chartForm.open) return;
    const result = importScene(text, {
      hasPhoto: !!store.runtime.img && !s.editor.chartScene,
      photoName: s.editor.photoName,
      rotationDeg: s.editor.rotationDeg,
      wheelbaseMm: s.editor.wheelbaseMm,
      ...(store.runtime.img ? bitmapSize(store.runtime.img) : {}),
    });
    if (!result.ok) {
      store.update((d) => {
        d.warning =
          s.editor.chartScene &&
          result.notice === "Import: load the matching photo first"
            ? "Switch to a photo bike and load the matching photo before importing photo measurements."
            : result.notice;
      });
      return;
    }
    if (result.kind === "chart") {
      store.flushSave();
      const tab = { ...newTab(result.name), scene: result.scene };
      store.update((d) => {
        d.tabs.push(tab);
        d.activeId = tab.id;
        d.compare.active = false;
        if (d.compare.included !== null) d.compare.included.push(tab.id);
      });
      store.persistence.compare(compareSettings(store.getSnapshot()));
      store.restoreTab(tab.id);
      store.flushSave();
      return;
    }
    if (s.editor.chartScene) {
      store.update((d) => {
        d.warning =
          "Switch to a photo bike and load the matching photo before importing photo measurements.";
      });
      return;
    }
    // Reuse the same validation/application path as tab restoration; raw text retains the file rotation.
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return;
    }
    if (applyPhotoScene(store, data)) {
      store.runtime.pointDrag = null;
      store.update((d) => clearPointHistory(d, d.activeId));
      store.scheduleSave();
    }
  }
  return {
    setTheta(value) {
      if (!Number.isFinite(value) || store.getSnapshot().compare.active) return;
      store.update((s) => {
        s.protractor.theta = Math.max(60, Math.min(90, value));
      });
    },
    setProtractor(on) {
      if (store.getSnapshot().compare.active) return;
      store.update((s) => {
        s.protractor.on = on;
      });
    },
    selectPoint(key) {
      if (!editable()) return;
      store.update((s) => {
        s.editor.selected = key;
      });
    },
    placePoint(key, point) {
      if (!editable() || !store.runtime.img) return;
      const before = store.getSnapshot();
      const prev = before.editor.points[key];
      const changed = !prev || prev.x !== point.x || prev.y !== point.y;
      const entry = changed ? snapshotPoints(before) : null;
      store.update((s) => {
        if (entry) recordHistory(s, entry);
        s.editor.points[key] = { ...point };
        s.editor.selected = key;
        s.menu.tool = false;
        s.menu.point = null;
        s.warning = "";
      }, true);
    },
    beginPointDrag() {
      const s = store.getSnapshot();
      if (!editable() || !store.runtime.img || !s.activeId) return;
      if (store.runtime.pointDrag) store.commands.endPointDrag();
      store.runtime.pointDrag = {
        tabId: s.activeId,
        entry: snapshotPoints(s),
      };
    },
    endPointDrag() {
      const drag = store.runtime.pointDrag;
      if (!drag) return;
      store.runtime.pointDrag = null;
      const s = store.getSnapshot();
      if (
        !editable() ||
        !store.runtime.img ||
        s.activeId !== drag.tabId ||
        pointsEqual(drag.entry.points, s.editor.points)
      )
        return;
      store.update((d) => {
        if (d.activeId === drag.tabId)
          pushPointHistory(d, drag.tabId, drag.entry);
      });
    },
    movePoint(key, point) {
      const before = store.getSnapshot();
      const prev = before.editor.points[key];
      if (!editable() || !store.runtime.img || !prev) return;
      if (prev.x === point.x && prev.y === point.y) return;
      const drag = store.runtime.pointDrag;
      const entry =
        drag && drag.tabId === before.activeId ? null : snapshotPoints(before);
      store.update((s) => {
        if (entry) recordHistory(s, entry);
        s.editor.points[key] = { ...point };
        s.warning = "";
      }, true);
    },
    nudgeSelected(dx, dy) {
      const s = store.getSnapshot(),
        key = s.editor.selected;
      if (!editable() || !key || (dx === 0 && dy === 0)) return;
      const point = s.editor.points[key];
      if (!point) return;
      const entry = snapshotPoints(s);
      store.update((d) => {
        recordHistory(d, entry);
        d.editor.points[key] = { x: point.x + dx, y: point.y + dy };
        d.warning = "";
      }, true);
    },
    deleteSelected() {
      const s = store.getSnapshot(),
        key = s.editor.selected;
      if (!editable() || !key) return;
      const entry = s.editor.points[key] ? snapshotPoints(s) : null;
      store.update((d) => {
        if (entry) recordHistory(d, entry);
        d.editor.points[key] = null;
        d.editor.selected = null;
      }, true);
    },
    clearPoints() {
      if (!editable()) return;
      const s = store.getSnapshot();
      const entry = POINT_KEYS.some((key) => s.editor.points[key] !== null)
        ? snapshotPoints(s)
        : null;
      store.update((d) => {
        if (entry) recordHistory(d, entry);
        d.editor.points = emptyPoints();
        d.editor.selected = null;
        d.warning = "";
      }, true);
    },
    undoPoint() {
      const s = store.getSnapshot();
      if (!editable() || !store.runtime.img || !s.activeId) return;
      const drag = store.runtime.pointDrag;
      if (drag) {
        store.runtime.pointDrag = null;
        store.runtime.drag = null;
        if (
          drag.tabId === s.activeId &&
          !pointsEqual(drag.entry.points, s.editor.points)
        ) {
          store.update((d) => {
            d.editor.points = clonePoints(drag.entry.points);
            d.editor.selected = drag.entry.selected;
            d.menu.tool = false;
            d.menu.point = null;
            d.menu.tabId = null;
            d.warning = "";
          }, true);
          return;
        }
      }
      const stack = s.pointHistory[s.activeId];
      if (!stack?.length) return;
      const entry = stack[stack.length - 1];
      store.update((d) => {
        if (d.activeId) d.pointHistory[d.activeId] = stack.slice(0, -1);
        d.editor.points = clonePoints(entry.points);
        d.editor.selected = entry.selected;
        d.menu.tool = false;
        d.menu.point = null;
        d.menu.tabId = null;
        d.warning = "";
      }, true);
    },
    setWheelbase(raw) {
      if (!editable()) return;
      const value = Number(raw);
      const valid = Number.isFinite(value) && value > 0;
      store.update((s) => {
        s.editor.wheelbaseRaw = raw;
        if (valid) {
          s.editor.wheelbaseMm = value;
          s.warning = "";
        } else s.warning = "wheelbase must be a number > 0";
      }, valid);
    },
    setDiagonal(raw) {
      if (!editable()) return;
      const value = Number(raw);
      const valid = raw.trim() === "" || (Number.isFinite(value) && value > 0);
      store.update((s) => {
        s.editor.diagonalRaw = raw;
        if (valid) {
          s.editor.diagonalMm = raw.trim() === "" ? null : value;
          s.warning = "";
        } else s.warning = "saddle diagonal must be a number > 0";
      }, valid);
    },
    setScaleSource(source) {
      if (!editable()) return;
      store.update((s) => {
        s.editor.scaleSource = source;
        s.warning = "";
      }, true);
    },
    loadPhoto(file) {
      loadPhotoFile(store, file);
    },
    rotateScene(deg) {
      rotateScene(store, deg);
    },
    levelScene() {
      levelScene(store);
    },
    resetRotation() {
      resetRotation(store);
    },
    importJSON(file) {
      if (typeof file === "string") {
        importText(file);
        return;
      }
      const r = store.runtime,
        generation = r.generation,
        id = store.getSnapshot().activeId;
      void file.text().then(
        (text) => {
          if (
            !r.disposed &&
            r.generation === generation &&
            store.getSnapshot().activeId === id
          )
            importText(text);
        },
        () => {
          if (
            !r.disposed &&
            r.generation === generation &&
            store.getSnapshot().activeId === id
          )
            store.update((s) => {
              s.warning = "Import failed: could not read file";
            });
        },
      );
    },
  };
}
