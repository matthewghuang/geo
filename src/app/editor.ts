import type { AppSnapshot, AppStore } from "./store";
import { emptyPoints, compareSettings } from "./store";
import { POINT_KEYS, type BikeScene, type PhotoRecord, type Point, type PointKey, type Points, type ScaleSource, type WheelPreset, type WheelTarget } from "../domain/types";
import { fitWheelCircle, WHEEL_PRESETS } from "../domain/measurements";
import type { PointHistoryEntry } from "./runtime";
import { importScene, stripExt } from "../domain/scenes";
import { decodeBundle, type Bundle } from "../persistence/bundle";
import { newTab } from "../persistence/tabs";
import { bitmapSize } from "./runtime";
import { applyPhotoScene, fitView, loadPhotoFile, rotateScene, levelScene, resetRotation } from "../canvas/images";
import { activeRectify } from "../canvas/rectify";
import { rawToRectified, rectifiedToRaw } from "../domain/rectify";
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
    const pa = a[key], pb = b[key];
    if (pa === pb) continue;
    if (!pa || !pb || pa.x !== pb.x || pa.y !== pb.y) return false;
  }
  return true;
}
function pushPointHistory(draft: AppSnapshot, tabId: string, entry: PointHistoryEntry): void {
  draft.pointHistory[tabId] = [...(draft.pointHistory[tabId] ?? []).slice(1 - MAX_POINT_HISTORY), entry];
}
export function clearPointHistory(draft: AppSnapshot, tabId: string | null): void {
  if (tabId) delete draft.pointHistory[tabId];
}
export function createEditorCommands(store: AppStore) {
  const editable = () => { const s = store.getSnapshot(); return !s.compare.active && !s.editor.chartScene && !s.chartForm.open; };
  const snapshotPoints = (s: AppSnapshot): PointHistoryEntry => ({ points: clonePoints(s.editor.points), selected: s.editor.selected });
  const recordHistory = (draft: AppSnapshot, entry: PointHistoryEntry) => { if (draft.activeId) pushPointHistory(draft, draft.activeId, entry); };
  const resetPointMenu = (d: AppSnapshot) => Object.assign(d.menu, { tool: false, point: null, tabId: null });
  const writePoint = (d: AppSnapshot, key: PointKey, point: Point | null) => { d.editor.points = { ...d.editor.points, [key]: point }; };
  function installImportedTab(name: string, scene: BikeScene, photo: PhotoRecord | null): void {
    store.flushSave();
    let targetId = "";
    store.update((d) => {
      const idx = d.tabs.findIndex((t) => t.id === d.activeId);
      const current = idx >= 0 ? d.tabs[idx] : null;
      const empty = !!current && !current.scene && !current.photo && !current.pendingScene && !store.runtime.img;
      if (empty && current) {
        d.tabs[idx] = { ...current, name, scene, photo, pendingScene: null, updatedAt: Date.now() };
        targetId = current.id;
      } else {
        const tab = { ...newTab(name), scene, photo };
        d.tabs.push(tab);
        targetId = tab.id;
      }
      d.activeId = targetId;
      d.compare.active = false;
      if (d.compare.included !== null && !d.compare.included.includes(targetId)) d.compare.included.push(targetId);
    });
    store.persistence.compare(compareSettings(store.getSnapshot()));
    store.restoreTab(targetId);
    store.flushSave();
  }
  function importText(text: string): void {
    const s = store.getSnapshot();
    if (s.compare.active || s.chartForm.open) return;
    const result = importScene(text, {
      hasPhoto: !!store.runtime.img && !s.editor.chartScene, photoName: s.editor.photoName,
      rotationDeg: s.editor.rotationDeg,
      ...(store.runtime.img ? bitmapSize(store.runtime.img) : {}),
    });
    if (!result.ok) {
      store.update((d) => {
        d.warning = s.editor.chartScene && result.notice === "Import: load the matching photo first"
          ? "Switch to a photo bike and load the matching photo before importing photo measurements." : result.notice;
      });
      return;
    }
    if (result.kind === "chart") {
      installImportedTab(result.name, result.scene, null);
      return;
    }
    if (s.editor.chartScene) {
      store.update((d) => { d.warning = "Switch to a photo bike and load the matching photo before importing photo measurements."; });
      return;
    }
    // Reuse the same validation/application path as tab restoration; raw text retains the file rotation.
    let data: unknown;
    try { data = JSON.parse(text); } catch { return; }
    if (applyPhotoScene(store, data)) { store.runtime.pointDrag = null; store.update((d) => clearPointHistory(d, d.activeId)); store.scheduleSave(); }
  }
  return {
    setTheta(value: number) {
      if (!Number.isFinite(value) || store.getSnapshot().compare.active) return;
      store.update((s) => { s.protractor.theta = Math.max(60, Math.min(90, value)); });
    },
    setProtractor(on: boolean) {
      if (!store.getSnapshot().compare.active) store.update((s) => { s.protractor.on = on; });
    },
    selectPoint(key: PointKey | null) {
      if (editable()) store.update((s) => { s.editor.selected = key; });
    },
    placePoint(key: PointKey, point: Point) {
      if (!editable() || !store.runtime.img) return;
      const before = store.getSnapshot(), prev = before.editor.points[key];
      const entry = !prev || prev.x !== point.x || prev.y !== point.y ? snapshotPoints(before) : null;
      store.update((s) => {
        if (entry) recordHistory(s, entry);
        writePoint(s, key, { ...point });
        Object.assign(s.editor, { selected: key });
        Object.assign(s.menu, { tool: false, point: null });
        s.warning = "";
      }, true);
    },
    startHeadTubeGuide() {
      const { img, view, logicalWidth: w, logicalHeight: h } = store.runtime;
      const s = store.getSnapshot();
      if (!editable() || !img || s.editor.wheelCalPoints !== null) return;
      const rect = activeRectify(s, img);
      const display = (p: Point | null) => p && (rect ? rawToRectified(p, rect) : p);
      const top = display(s.editor.points.headtube), bottom = display(s.editor.points.headbottom);
      const half = Math.min(w, h) * 0.2 / view.zoom;
      const rear = s.editor.points.rear, front = s.editor.points.front;
      let angle = (rear && front && front.x < rear.x ? 107 : 73) * Math.PI / 180;
      let center = { x: (w / 2 - view.x) / view.zoom, y: (h / 2 - view.y) / view.zoom };
      if (top && bottom && (top.x !== bottom.x || top.y !== bottom.y)) {
        angle = Math.atan2(bottom.y - top.y, bottom.x - top.x);
        center = { x: (top.x + bottom.x) / 2, y: (top.y + bottom.y) / 2 };
      } else if (top) {
        center = { x: top.x + Math.cos(angle) * half / 2, y: top.y + Math.sin(angle) * half / 2 };
      }
      store.update((d) => {
        resetPointMenu(d);
        d.headTubeGuide = { center, angle, half, picking: false, top: null };
      });
    },
    placeHeadTubeEnds(top: Point, bottom: Point) {
      const s = store.getSnapshot();
      if (!editable() || !s.headTubeGuide?.top) return;
      const entry = snapshotPoints(s);
      store.update((d) => {
        d.editor.points = { ...d.editor.points, headtube: top, headbottom: bottom };
        if (!pointsEqual(entry.points, d.editor.points)) recordHistory(d, entry);
        d.editor.selected = "headbottom";
        d.headTubeGuide = null;
        d.warning = "";
      }, true);
    },
    beginPointDrag() {
      const s = store.getSnapshot();
      if (!editable() || !store.runtime.img || !s.activeId) return;
      if (store.runtime.pointDrag) store.commands.endPointDrag();
      store.runtime.pointDrag = { tabId: s.activeId, entry: snapshotPoints(s) };
    },
    endPointDrag() {
      const drag = store.runtime.pointDrag, s = store.getSnapshot();
      if (!drag) return;
      store.runtime.pointDrag = null;
      if (!editable() || !store.runtime.img || s.activeId !== drag.tabId || pointsEqual(drag.entry.points, s.editor.points)) return;
      store.update((d) => { if (d.activeId === drag.tabId) pushPointHistory(d, drag.tabId, drag.entry); });
    },
    movePoint(key: PointKey, point: Point) {
      const before = store.getSnapshot(), prev = before.editor.points[key];
      if (!editable() || !store.runtime.img || !prev || (prev.x === point.x && prev.y === point.y)) return;
      const drag = store.runtime.pointDrag;
      const entry = drag && drag.tabId === before.activeId ? null : snapshotPoints(before);
      store.update((s) => { if (entry) recordHistory(s, entry); writePoint(s, key, { ...point }); s.warning = ""; }, true);
    },
    nudgeSelected(dx: number, dy: number) {
      const s = store.getSnapshot(), key = s.editor.selected, point = key && s.editor.points[key];
      if (!editable() || !key || !point || (dx === 0 && dy === 0)) return;
      const rect = activeRectify(s, store.runtime.img);
      const shifted = rect ? (() => {
        const rp = rawToRectified(point, rect);
        return rp ? rectifiedToRaw({ x: rp.x + dx, y: rp.y + dy }, rect) : null;
      })() : null;
      const nextPt = shifted ?? { x: point.x + dx, y: point.y + dy };
      const entry = snapshotPoints(s);
      store.update((d) => { recordHistory(d, entry); writePoint(d, key, nextPt); d.warning = ""; }, true);
    },
    deleteSelected() {
      const s = store.getSnapshot(), key = s.editor.selected;
      if (!editable() || !key) return;
      const entry = s.editor.points[key] ? snapshotPoints(s) : null;
      store.update((d) => {
        if (entry) recordHistory(d, entry);
        writePoint(d, key, null);
        d.editor.selected = null;
      }, true);
    },
    clearPoints() {
      if (!editable()) return;
      const s = store.getSnapshot();
      const entry = POINT_KEYS.some((key) => s.editor.points[key] !== null) ? snapshotPoints(s) : null;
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
      const restore = (d: AppSnapshot, entry: PointHistoryEntry) => {
        d.editor.points = clonePoints(entry.points);
        d.editor.selected = entry.selected;
        resetPointMenu(d);
        d.warning = "";
      };
      const drag = store.runtime.pointDrag;
      if (drag) {
        store.runtime.pointDrag = null;
        store.runtime.drag = null;
        if (drag.tabId === s.activeId && !pointsEqual(drag.entry.points, s.editor.points)) {
          store.update((d) => restore(d, drag.entry), true);
          return;
        }
      }
      const stack = s.pointHistory[s.activeId];
      if (!stack?.length) return;
      const entry = stack[stack.length - 1];
      store.update((d) => { if (d.activeId) d.pointHistory[d.activeId] = stack.slice(0, -1); restore(d, entry); }, true);
    },
    setDiagonal(raw: string) {
      if (!editable()) return;
      const value = Number(raw), valid = raw.trim() === "" || (Number.isFinite(value) && value > 0);
      store.update((s) => {
        s.editor.diagonalRaw = raw;
        if (valid) { s.editor.diagonalMm = raw.trim() === "" ? null : value; s.warning = ""; }
        else s.warning = "saddle diagonal must be a number > 0";
      }, valid);
    },
    setReferenceInput(field: "referenceLengthRaw" | "referenceOffsetRaw" | "referenceDistanceRaw", raw: string) {
      if (editable()) store.update((s) => { s.editor[field] = raw; s.warning = ""; }, true);
    },
    setScaleSource(source: ScaleSource) {
      if (!editable()) return;
      store.update((s) => {
        s.editor.scaleSource = source;
        if (source !== "wheel") { s.editor.wheelCalPoints = null; s.editor.wheelCalTarget = null; s.editor.wheelCalSelected = null; }
        s.warning = "";
      }, true);
    },
    setWheelPreset(preset: WheelPreset) {
      if (!editable()) return;
      const found = WHEEL_PRESETS.find((p) => p.id === preset);
      store.update((s) => {
        s.editor.wheelPreset = preset;
        if (found) {
          s.editor.wheelBsdMm = found.bsdMm;
          s.editor.wheelBsdRaw = String(found.bsdMm);
          s.warning = "";
        }
      }, !!found);
    },
    setWheelBsd(raw: string) {
      if (!editable()) return;
      const value = Number(raw), valid = raw.trim() !== "" && Number.isFinite(value) && value > 0;
      store.update((s) => {
        s.editor.wheelPreset = "custom";
        s.editor.wheelBsdRaw = raw;
        if (valid) { s.editor.wheelBsdMm = value; s.warning = ""; }
        else { s.editor.wheelBsdMm = null; s.warning = "wheel BSD must be a number > 0"; }
      }, valid);
    },
    setWheelGHeight(raw: string) {
      if (!editable()) return;
      const value = Number(raw), valid = raw.trim() !== "" && Number.isFinite(value) && value >= 0;
      store.update((s) => {
        s.editor.wheelGHeightRaw = raw;
        if (valid) { s.editor.wheelGHeightMm = value; s.warning = ""; }
        else { s.editor.wheelGHeightMm = null; s.warning = "rim G height must be a number ≥ 0"; }
      }, valid);
    },
    startWheelCalibration(target: WheelTarget) {
      if (!editable() || !store.runtime.img) return;
      store.update((s) => {
        s.editor.scaleSource = "wheel";
        s.editor.wheelCalTarget = target;
        const existing = target === "front" ? s.editor.frontWheelCircle?.points : s.editor.wheelCircle?.points;
        s.editor.wheelCalPoints = existing?.length ? existing.map((pt) => ({ x: pt.x, y: pt.y })) : [];
        s.editor.wheelCalSelected = null;
        resetPointMenu(s);
        s.warning = "";
      });
    },
    cancelWheelCalibration() {
      store.update((s) => { s.editor.wheelCalPoints = null; s.editor.wheelCalTarget = null; s.editor.wheelCalSelected = null; });
    },
    addWheelCalPoint(point: Point) {
      if (!editable()) return;
      store.update((s) => {
        if (s.editor.wheelCalPoints === null) return;
        const next = [...s.editor.wheelCalPoints, { x: point.x, y: point.y }];
        s.editor.wheelCalPoints = next;
        s.editor.wheelCalSelected = next.length - 1;
      });
    },
    selectWheelCalPoint(index: number | null) {
      if (!editable()) return;
      store.update((s) => {
        const pts = s.editor.wheelCalPoints;
        if (!pts || index == null || index < 0 || index >= pts.length) s.editor.wheelCalSelected = null;
        else s.editor.wheelCalSelected = index;
      });
    },
    moveWheelCalPoint(index: number, point: Point) {
      if (!editable()) return;
      store.update((s) => {
        const pts = s.editor.wheelCalPoints;
        if (!pts || index < 0 || index >= pts.length) return;
        const next = pts.slice();
        next[index] = { x: point.x, y: point.y };
        s.editor.wheelCalPoints = next;
        s.editor.wheelCalSelected = index;
      });
    },
    nudgeWheelCalPoint(dx: number, dy: number) {
      if (!editable() || (dx === 0 && dy === 0)) return;
      const snap = store.getSnapshot();
      const rect = activeRectify(snap, store.runtime.img);
      store.update((s) => {
        const pts = s.editor.wheelCalPoints, idx = s.editor.wheelCalSelected;
        if (!pts || idx == null || idx < 0 || idx >= pts.length) return;
        const cur = pts[idx];
        const shifted = rect ? (() => {
          const rp = rawToRectified(cur, rect);
          return rp ? rectifiedToRaw({ x: rp.x + dx, y: rp.y + dy }, rect) : null;
        })() : null;
        const next = pts.slice();
        next[idx] = shifted ?? { x: cur.x + dx, y: cur.y + dy };
        s.editor.wheelCalPoints = next;
      });
    },
    deleteWheelCalPoint(index?: number) {
      if (!editable()) return;
      store.update((s) => {
        const pts = s.editor.wheelCalPoints;
        const idx = index ?? s.editor.wheelCalSelected;
        if (!pts || idx == null || idx < 0 || idx >= pts.length) return;
        const next = pts.filter((_, i) => i !== idx);
        s.editor.wheelCalPoints = next;
        s.editor.wheelCalSelected = next.length ? Math.min(idx, next.length - 1) : null;
      });
    },
    clearWheelCalPoints() {
      if (!editable()) return;
      store.update((s) => {
        if (s.editor.wheelCalPoints === null) return;
        s.editor.wheelCalPoints = [];
        s.editor.wheelCalSelected = null;
      });
    },
    undoWheelCalPoint() {
      if (!editable()) return;
      store.update((s) => {
        if (!s.editor.wheelCalPoints?.length) return;
        const next = s.editor.wheelCalPoints.slice(0, -1);
        s.editor.wheelCalPoints = next;
        if (s.editor.wheelCalSelected != null && s.editor.wheelCalSelected >= next.length) {
          s.editor.wheelCalSelected = next.length ? next.length - 1 : null;
        }
      });
    },
    finishWheelCalibration() {
      if (!editable()) return;
      const snap = store.getSnapshot().editor;
      const pts = snap.wheelCalPoints;
      if (!pts) return;
      const fitted = fitWheelCircle(pts);
      if (!fitted) return;
      const target = snap.wheelCalTarget ?? "rear";
      store.update((s) => {
        if (target === "front") s.editor.frontWheelCircle = fitted;
        else s.editor.wheelCircle = fitted;
        s.editor.wheelCalPoints = null;
        s.editor.wheelCalTarget = null;
        s.editor.wheelCalSelected = null;
        s.warning = "";
      }, true);
    },
    setParallaxGrid(on: boolean) {
      store.update((s) => { s.editor.parallaxGrid = on; });
    },
    setFlattenImage(on: boolean) {
      if (!editable()) return;
      store.update((s) => { s.editor.flattenImage = on; }, true);
      fitView(store);
    },
    loadPhoto(file: File) { loadPhotoFile(store, file); },
    rotateScene(deg: number) { rotateScene(store, deg); },
    levelScene() { levelScene(store); },
    resetRotation() { resetRotation(store); },
    importJSON(file: File | string) {
      if (typeof file === "string") { importText(file); return; }
      const r = store.runtime, generation = r.generation, id = store.getSnapshot().activeId;
      const stale = () => r.disposed || r.generation !== generation || store.getSnapshot().activeId !== id;
      void file.text().then(
        (text) => { if (!stale()) importText(text); },
        () => { if (!stale()) store.update((s) => { s.warning = "Import failed: could not read file"; }); });
    },
    async importBundle(file: File) {
      const first = store.getSnapshot();
      if (first.compare.active || first.chartForm.open) return;
      let decoded: Bundle | null = null;
      try { decoded = decodeBundle(await file.arrayBuffer()); } catch { decoded = null; }
      if (!decoded) {
        store.update((d) => { d.warning = "Import failed: not an eSTA bundle (.esta) file"; });
        return;
      }
      const { scene, photo } = decoded;
      if (scene.version === 7) {
        installImportedTab(decoded.tabName || scene.name || "Bike", scene, null);
        return;
      }
      if (!photo) { importText(JSON.stringify(scene)); return; }
      const name = decoded.tabName || stripExt(photo.name) || "Bike";
      installImportedTab(name, scene, {
        blob: new Blob([photo.data], { type: photo.type }), type: photo.type,
        name: photo.name, width: photo.width, height: photo.height,
      });
      store.notice("tab", "Imported “" + name + "” — photo and measurements restored from bundle");
    },
  };
}
