import type { AppCommands, AppStore } from "./store";
import { emptyPoints, compareSettings } from "./store";
import type { PointKey } from "../domain/types";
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
const NEXT: Record<PointKey, PointKey | null> = {
  rear: "front",
  front: "bb",
  bb: "saddle",
  saddle: "tip",
  tip: "headtube",
  headtube: "bar",
  bar: null,
};
export function createEditorCommands(
  store: AppStore,
): Pick<
  AppCommands,
  | "setTheta"
  | "setProtractor"
  | "setActiveStep"
  | "selectPoint"
  | "placePoint"
  | "movePoint"
  | "nudgeSelected"
  | "deleteSelected"
  | "clearPoints"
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
    if (applyPhotoScene(store, data)) store.scheduleSave();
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
    setActiveStep(key) {
      if (!editable() || (!store.runtime.img && key !== null)) return;
      store.update((s) => {
        s.editor.activeStep = s.editor.activeStep === key ? null : key;
        s.menu.tool = false;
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
      store.update((s) => {
        s.editor.points[key] = { ...point };
        s.editor.selected = key;
        s.editor.activeStep = NEXT[key];
        s.warning = "";
      }, true);
    },
    movePoint(key, point) {
      if (
        !editable() ||
        !store.runtime.img ||
        !store.getSnapshot().editor.points[key]
      )
        return;
      store.update((s) => {
        s.editor.points[key] = { ...point };
        s.warning = "";
      }, true);
    },
    nudgeSelected(dx, dy) {
      const s = store.getSnapshot(),
        key = s.editor.selected;
      if (!editable() || !key) return;
      const point = s.editor.points[key];
      if (!point) return;
      store.update((d) => {
        d.editor.points[key] = { x: point.x + dx, y: point.y + dy };
        d.warning = "";
      }, true);
    },
    deleteSelected() {
      const key = store.getSnapshot().editor.selected;
      if (!editable() || !key) return;
      store.update((s) => {
        s.editor.points[key] = null;
        s.editor.selected = null;
      }, true);
    },
    clearPoints() {
      if (!editable()) return;
      store.update((s) => {
        s.editor.points = emptyPoints();
        s.editor.selected = null;
        s.editor.activeStep = "rear";
        s.warning = "";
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
