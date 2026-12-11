import type { AppStore, AppSnapshot } from "../app/store";
import { emptyPoints, resumeChartForm } from "../app/store";
import { clearPointHistory } from "../app/editor";
import { bitmapSize, invalidateDecodes, type SceneBitmap } from "../app/runtime";
import type { CompareModel, Points } from "../domain/types";
import { normalizePhotoScene, norm180, stripExt } from "../domain/scenes";
import { readExifFocalLength35mm } from "../domain/exif";
import { getCal, WHEEL_G_HEIGHT_MM, WHEEL_PRESETS } from "../domain/measurements";
import { build } from "../domain/chart-geometry";
import { chartCanvas } from "./chart-renderer";
import { publishPhotoSequence } from "../app/browser-hooks";
import { buildRectifyTransform, homographyKey, type RectifyTransform } from "../domain/rectify";
import { activeRectify, warpBitmap } from "./rectify";
export { norm180 } from "../domain/scenes";
const locked = (s: AppSnapshot) => s.compare.active || !!s.editor.chartScene || s.chartForm.open;
const DEFAULT_WHEEL_PRESET = WHEEL_PRESETS[0];
function resetCalibration(d: AppSnapshot): void {
  d.editor.scaleSource = "wheel";
  d.editor.diagonalMm = null;
  d.editor.diagonalRaw = "";
  d.editor.wheelPreset = DEFAULT_WHEEL_PRESET.id;
  d.editor.wheelBsdMm = DEFAULT_WHEEL_PRESET.bsdMm;
  d.editor.wheelBsdRaw = String(DEFAULT_WHEEL_PRESET.bsdMm);
  d.editor.wheelGHeightMm = WHEEL_G_HEIGHT_MM;
  d.editor.wheelGHeightRaw = String(WHEEL_G_HEIGHT_MM);
  d.editor.parallaxGrid = false;
  d.editor.wheelCircle = null;
  d.editor.frontWheelCircle = null;
  d.editor.wheelCalPoints = null;
  d.editor.wheelCalTarget = null;
  d.editor.wheelCalSelected = null;
}
function resetEditor(d: AppSnapshot, patch: Partial<AppSnapshot["editor"]>): void {
  d.headTubeGuide = null;
  resetCalibration(d);
  d.editor = { ...d.editor, points: emptyPoints(), selected: null, imageSize: null, focalLength35mm: null, flattenImage: false, rotationDeg: 0, photoName: "", chartScene: null, ...patch };
  d.warning = ""; d.selfCheck = "";
}
function rotated(img: SceneBitmap, iw: number, ih: number, deg: number, scale: number,
  cw = Math.max(1, Math.round(iw * scale)), ch = Math.max(1, Math.round(ih * scale))): HTMLCanvasElement | null {
  const canvas = document.createElement("canvas"); canvas.width = cw; canvas.height = ch;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#23262a"; ctx.fillRect(0, 0, cw, ch);
  ctx.translate(cw / 2, ch / 2);
  if (deg) ctx.rotate((deg * Math.PI) / 180);
  ctx.scale(scale, scale); ctx.drawImage(img, -iw / 2, -ih / 2);
  return canvas;
}
function decodeBlob(store: AppStore, blob: Blob, dataURL: boolean,
  callback: (image: HTMLImageElement | null, phase?: "read" | "decode") => void): void {
  const r = store.runtime;
  let reader: FileReader | null = null, image: HTMLImageElement | null = null,
    url: string | null = null, settled = false;
  function cleanup() {
    r.decodeCleanups.delete(cancel);
    if (reader) { reader.onload = null; reader.onerror = null; reader.onabort = null; }
    if (image) { image.onload = null; image.onerror = null; }
    if (url) { URL.revokeObjectURL(url); url = null; }
  }
  function cancel() {
    if (settled) return;
    settled = true;
    if (reader?.readyState === FileReader.LOADING) reader.abort();
    if (image) image.removeAttribute("src");
    cleanup();
  }
  function finish(result: HTMLImageElement | null, phase: "read" | "decode" = "decode") {
    if (settled) return;
    settled = true; cleanup(); callback(result, phase);
  }
  function load(value: string) {
    image = new Image();
    image.onload = () => finish(image); image.onerror = () => finish(null);
    image.src = value;
  }
  r.decodeCleanups.add(cancel);
  try {
    if (!dataURL) { url = URL.createObjectURL(blob); load(url); return; }
    reader = new FileReader();
    reader.onload = () => { if (typeof reader?.result === "string") load(reader.result); else finish(null, "read"); };
    reader.onerror = () => finish(null, "read");
    reader.onabort = () => finish(null, "read");
    reader.readAsDataURL(blob);
  } catch { finish(null); }
}
export function fitView(store: AppStore): void {
  if (store.getSnapshot().compare.active) return;
  const r = store.runtime;
  if (!r.img) { r.pendingFit = false; r.view = { zoom: 1, x: 0, y: 0 }; r.fitKey = ""; store.redraw(); return; }
  if (r.wrapper) {
    const bounds = r.wrapper.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) { r.pendingFit = true; return; }
    r.logicalWidth = Math.max(1, bounds.width); r.logicalHeight = Math.max(1, bounds.height);
  }
  r.pendingFit = false;
  const rect = activeRectify(store.getSnapshot(), r.img);
  const size = rect ? { width: rect.width, height: rect.height } : bitmapSize(r.img), width = r.logicalWidth, height = r.logicalHeight;
  const zoom = Math.max(0.05, Math.min(40, Math.min(width / size.width, height / size.height) * 0.98));
  r.view = { zoom, x: (width - size.width * zoom) / 2, y: (height - size.height * zoom) / 2 };
  r.fitKey = viewFitKey(store.getSnapshot(), size, rect);
  store.redraw();
}
function viewFitKey(s: AppSnapshot, size: { width: number; height: number }, rect: RectifyTransform | null): string {
  return (rect ? rect.key : "raw:" + size.width + "x" + size.height) + ":" + norm180(s.editor.rotationDeg);
}
// The rectified bitmap changes size when flattening becomes available or calibration,
// rotation, or the homography fit changes. Refit so the image stays fully visible.
export function refitIfFitBoundsChanged(store: AppStore): boolean {
  const r = store.runtime, s = store.getSnapshot();
  if (!r.img || r.disposed || s.compare.active) return false;
  const rect = activeRectify(s, r.img);
  const size = rect ? { width: rect.width, height: rect.height } : bitmapSize(r.img);
  if (r.fitKey === viewFitKey(s, size, rect)) return false;
  fitView(store);
  return true;
}
export function applyPhotoScene(store: AppStore, data: unknown, allowNoPhoto = false): boolean {
  const s = store.getSnapshot(), r = store.runtime;
  const result = normalizePhotoScene(data, {
    hasPhoto: !!r.img, allowNoPhoto, photoName: s.editor.photoName,
    rotationDeg: s.editor.rotationDeg,
    ...(r.img ? bitmapSize(r.img) : {}),
  });
  if (!result.ok) { store.update((d) => { d.warning = result.notice; }); return false; }
  const scene = result.scene;
  store.update((d) => {
    resetCalibration(d);
    d.editor.points = scene.points;
    d.editor.scaleSource = scene.calibration.source;
    d.editor.diagonalMm = scene.calibration.diagonalMm;
    d.editor.diagonalRaw = scene.calibration.diagonalMm == null ? "" : String(scene.calibration.diagonalMm);
    const bsd = scene.calibration.wheelBsdMm ?? null;
    if (bsd != null && bsd > 0) {
      const preset = WHEEL_PRESETS.find((p) => p.bsdMm === bsd);
      d.editor.wheelPreset = preset ? preset.id : "custom";
      d.editor.wheelBsdMm = bsd;
      d.editor.wheelBsdRaw = String(bsd);
    }
    const gHeight = scene.calibration.wheelGHeightMm ?? WHEEL_G_HEIGHT_MM;
    d.editor.wheelGHeightMm = gHeight;
    d.editor.wheelGHeightRaw = String(gHeight);
    d.editor.wheelCircle = scene.calibration.wheelCircle ?? null;
    d.editor.frontWheelCircle = scene.calibration.frontWheelCircle ?? null;
    d.editor.imageSize = r.img ? bitmapSize(r.img) : (scene.imageSize ?? null);
    if (scene.calibration.focalLength35mm != null) d.editor.focalLength35mm = scene.calibration.focalLength35mm;
    d.editor.flattenImage = !!scene.calibration.flattenImage;
    d.editor.selected = null; d.menu.tool = false; d.menu.point = null; d.warning = result.notice;
  });
  return true;
}
export function installBitmap(store: AppStore, img: SceneBitmap, blob: Blob | null, name: string,
  user = false, preserveHistory = false): Promise<void> {
  const r = store.runtime, before = store.getSnapshot();
  if (r.disposed || locked(before)) return Promise.resolve();
  const id = before.activeId;
  invalidateDecodes(r);
  const generation = r.generation;
  r.img = img; r.originalImg = img; r.originalBlob = blob; r.rectified = null;
  r.levelSnap = null; r.drag = null; r.pointDrag = null;
  const photoName = stripExt(name);
  const pending = before.tabs.find((t) => t.id === id)?.pendingScene;
  const size = bitmapSize(img);
  store.update((s) => {
    if (!preserveHistory) clearPointHistory(s, id);
    resetEditor(s, { photoName, imageSize: size.width > 0 && size.height > 0 ? size : null });
    s.menu.tool = false; s.menu.point = null;
    const tab = s.tabs.find((t) => t.id === id);
    if (tab) {
      if (!tab.scene && !tab.photo && photoName) tab.name = photoName;
      tab.pendingScene = null;
    }
  });
  store.notice("nophoto", "");
  if (pending && pending.version === 6 && pending.photoName && stripExt(pending.photoName) === photoName) {
    applyPhotoScene(store, pending);
    store.update((s) => {
      const tab = s.tabs.find((t) => t.id === id);
      s.warning = "Restored saved markers for “" + (tab?.name || photoName) + "”";
    });
  }
  let exif = Promise.resolve();
  if (blob) {
    exif = blob.arrayBuffer().then((buf) => {
      if (r.disposed || r.generation !== generation || store.getSnapshot().activeId !== id) return;
      const f35 = readExifFocalLength35mm(buf);
      // A focal length restored from the saved scene wins over the freshly read EXIF value.
      if (f35 == null || store.getSnapshot().editor.focalLength35mm != null) return;
      store.update((s) => { s.editor.focalLength35mm = f35; }, true);
    }).catch(() => { /* EXIF metadata is optional. */ });
  }
  if (user) { r.photoSeq++; publishPhotoSequence(store, r.photoSeq); }
  if (!blob && img instanceof HTMLCanvasElement) {
    try {
      img.toBlob((result) => {
        if (!result || r.disposed || r.generation !== generation || store.getSnapshot().activeId !== id || r.originalImg !== img || r.originalBlob)
          return;
        r.originalBlob = result; store.scheduleSave();
      }, "image/png");
    } catch { /* Numeric mirrors do not depend on a canvas blob. */ }
  }
  fitView(store);
  // A user-chosen photo is persisted at once, not after the debounce: closing or
  // revisiting the page right after loading must still find the image.
  if (user && blob) store.flushSave(); else store.scheduleSave();
  return exif;
}
export function loadPhotoFile(store: AppStore, file: File): void {
  const s = store.getSnapshot(), r = store.runtime;
  if (r.disposed || locked(s)) return;
  if (!file.type.startsWith("image/")) {
    store.update((d) => { d.warning = "Not an image file: " + file.name; });
    return;
  }
  const generation = r.generation, id = s.activeId;
  decodeBlob(store, file, true, (img, phase) => {
    if (r.disposed || generation !== r.generation || store.getSnapshot().activeId !== id || store.getSnapshot().compare.active || store.getSnapshot().editor.chartScene)
      return;
    if (!img) {
      store.update((d) => {
        d.warning = (phase === "read" ? "Could not read file: " : "Could not decode image: ") + file.name;
      });
      return;
    }
    installBitmap(store, img, file, file.name, true);
  });
}
export function rotateScene(store: AppStore, deg: number, preserveHistory = false): void {
  const r = store.runtime, s = store.getSnapshot();
  if (!r.img || !Number.isFinite(deg) || !deg || locked(s)) return;
  const size = bitmapSize(r.img);
  if (!(size.width > 0 && size.height > 0)) return;
  const canvas = rotated(r.img, size.width, size.height, deg, 1, size.width, size.height);
  if (!canvas) return;
  const rad = (deg * Math.PI) / 180, cs = Math.cos(rad), sn = Math.sin(rad);
  const points = { ...s.editor.points };
  for (const key of Object.keys(points) as (keyof Points)[]) {
    const point = points[key];
    if (!point) continue;
    const dx = point.x - size.width / 2, dy = point.y - size.height / 2;
    points[key] = { x: size.width / 2 + dx * cs - dy * sn, y: size.height / 2 + dx * sn + dy * cs };
  }
  r.img = canvas; r.pointDrag = null; r.rectified = null;
  const rotPt = (pt: { x: number; y: number }) => {
    const dx = pt.x - size.width / 2, dy = pt.y - size.height / 2;
    return { x: size.width / 2 + dx * cs - dy * sn, y: size.height / 2 + dx * sn + dy * cs };
  };
  const rotCircle = (wc: typeof s.editor.wheelCircle) => wc ? {
    ...wc,
    center: rotPt(wc.center),
    ...(wc.points ? { points: wc.points.map(rotPt) } : {}),
    ...(wc.ellipse ? { ellipse: { ...wc.ellipse, angleRad: wc.ellipse.angleRad + rad } } : {}),
  } : null;
  const wheelCircle = rotCircle(s.editor.wheelCircle);
  const frontWheelCircle = rotCircle(s.editor.frontWheelCircle);
  store.update((d) => {
    if (!preserveHistory) clearPointHistory(d, d.activeId);
    d.editor.points = points;
    d.editor.wheelCircle = wheelCircle;
    d.editor.frontWheelCircle = frontWheelCircle;
    d.editor.wheelCalPoints = null;
    d.editor.wheelCalTarget = null;
    d.editor.wheelCalSelected = null;
    d.editor.rotationDeg = norm180(d.editor.rotationDeg + deg);
    d.menu.tool = false; d.menu.point = null;
  }, true);
}
export function levelScene(store: AppStore): void {
  const s = store.getSnapshot(), r = store.runtime;
  if (!r.img || locked(s)) return;
  const cal = getCal({
    points: s.editor.points,
    ...(s.editor.imageSize ? { imageSize: s.editor.imageSize } : {}),
    calibration: {
      source: s.editor.scaleSource, diagonalMm: s.editor.diagonalMm,
      wheelBsdMm: s.editor.wheelBsdMm, wheelGHeightMm: s.editor.wheelGHeightMm,
      ...(s.editor.focalLength35mm != null ? { focalLength35mm: s.editor.focalLength35mm } : {}),
      wheelCircle: s.editor.wheelCircle, frontWheelCircle: s.editor.frontWheelCircle,
    },
  });
  if (!cal) return;
  r.levelSnap = {
    img: r.img, points: structuredClone(s.editor.points),
    rotationDeg: s.editor.rotationDeg,
    wheelCircle: s.editor.wheelCircle ? structuredClone(s.editor.wheelCircle) : null,
    frontWheelCircle: s.editor.frontWheelCircle ? structuredClone(s.editor.frontWheelCircle) : null,
  };
  rotateScene(store, -cal.rollDeg);
}
export function resetRotation(store: AppStore): void {
  const s = store.getSnapshot(), r = store.runtime;
  if (!r.levelSnap || locked(s)) return;
  const snap = r.levelSnap;
  r.img = snap.img; r.levelSnap = null; r.pointDrag = null; r.rectified = null;
  store.update((d) => {
    clearPointHistory(d, d.activeId);
    d.editor.points = snap.points;
    d.editor.wheelCircle = snap.wheelCircle;
    d.editor.frontWheelCircle = snap.frontWheelCircle;
    d.editor.wheelCalPoints = null;
    d.editor.wheelCalTarget = null;
    d.editor.wheelCalSelected = null;
    d.editor.imageSize = bitmapSize(snap.img);
    d.editor.rotationDeg = norm180(snap.rotationDeg);
    d.menu.tool = false; d.menu.point = null;
  }, true);
}
function sceneOnly(store: AppStore, id: string): void {
  const tab = store.getSnapshot().tabs.find((t) => t.id === id);
  if (!tab) return;
  const name = tab.photo ? stripExt(tab.photo.name) : tab.scene?.photoName || "";
  store.update((s) => resetEditor(s, { photoName: name }));
  if (tab.scene && tab.scene.version === 6) {
    applyPhotoScene(store, tab.scene, true);
    store.update((s) => {
      const live = s.tabs.find((t) => t.id === id);
      if (live) live.pendingScene = tab.scene;
      s.warning = "";
    });
  }
  store.notice("nophoto", tab.scene || tab.photo
    ? "Photo for “" + tab.name + "” is not stored — load it again to see it (its numbers are restored)" : "");
  store.redraw();
}
export function restoreTab(store: AppStore, id: string): void {
  const tab = store.getSnapshot().tabs.find((t) => t.id === id);
  if (!tab || store.getSnapshot().activeId !== id) return;
  store.cancelSave();
  const r = store.runtime;
  invalidateDecodes(r);
  const generation = r.generation;
  r.restoringPhoto = tab.scene?.version !== 7 && !!tab.photo?.blob;
  r.img = null; r.pendingFit = false; r.originalImg = null; r.originalBlob = null; r.rectified = null;
  r.levelSnap = null; r.drag = null; r.pointDrag = null;
  store.update((s) => {
    resumeChartForm(s, id); resetEditor(s, {});
    s.menu.tool = false; s.menu.point = null;
  });
  if (tab.scene?.version === 7) {
    try {
      const scene = { ...build(tab.scene.geometry), name: tab.name };
      r.img = chartCanvas(scene);
      store.update((s) => {
        s.editor = {
          ...s.editor, points: scene.points,
          diagonalMm: null, diagonalRaw: "", rotationDeg: 0, selected: null,
          chartScene: scene, photoName: tab.name,
        };
        const live = s.tabs.find((t) => t.id === id);
        if (live) { live.scene = scene; live.photo = null; live.pendingScene = null; }
      });
      store.notice("nophoto", ""); fitView(store);
    } catch (error) {
      sceneOnly(store, id);
      store.update((s) => { s.warning = error instanceof Error ? error.message : String(error); });
    }
    return;
  }
  const blob = tab.photo?.blob;
  if (!blob) { sceneOnly(store, id); return; }
  decodeBlob(store, blob, false, (image) => {
    if (r.disposed || generation !== r.generation || store.getSnapshot().activeId !== id || store.getSnapshot().compare.active)
      return;
    store.cancelSave(); r.restoringPhoto = false;
    if (!image) { sceneOnly(store, id); return; }
    store.update((s) => {
      const live = s.tabs.find((t) => t.id === id);
      if (live) live.pendingScene = null;
    });
    installBitmap(store, image, blob, tab.photo?.name || tab.name, false, true);
    const scene = tab.scene;
    if (scene?.version === 6) {
      if (Math.abs(scene.imageRotationDeg) > 1e-12) rotateScene(store, scene.imageRotationDeg, true);
      applyPhotoScene(store, scene);
      store.update((s) => { s.warning = ""; });
    }
    fitView(store); store.notice("nophoto", "");
  });
}
const overlayFailures = new WeakMap<AppStore, Map<string, Blob>>();
export function syncComparePhotos(store: AppStore, model: CompareModel): void {
  const s = store.getSnapshot(), r = store.runtime;
  const bikeById = new Map(model.bikes.map((b) => [b.id, b]));
  const wantedKeyFor = (id: string, tab: (typeof s.tabs)[number], cached: { sourceWidth: number; sourceHeight: number }): string | null => {
    const bike = bikeById.get(id);
    if (!tab.photo || !tab.scene || tab.scene.version !== 6 || !tab.scene.calibration.flattenImage || !bike?.cal?.homography) {
      return null;
    }
    const size = { width: cached.sourceWidth, height: cached.sourceHeight };
    return homographyKey(bike.cal.homography, size, bike.cal.pxPerMm);
  };
  for (const [id, cached] of r.overlays) {
    const tab = s.tabs.find((t) => t.id === id);
    if (
      !tab || tab.photo?.blob !== cached.blob ||
      norm180(tab.scene?.imageRotationDeg || 0) !== cached.rotationDeg ||
      (cached.homographyKey ?? null) !== wantedKeyFor(id, tab, cached)
    ) {
      r.overlays.delete(id);
    }
  }
  if (!s.compare.active || !s.compare.overlay || r.overlayBusy || r.disposed) return;
  let failures = overlayFailures.get(store);
  if (!failures) { failures = new Map(); overlayFailures.set(store, failures); }
  const bike = model.drawn.find((b) =>
    b.scene?.version !== 7 && b.tab.photo?.blob && !r.overlays.has(b.id) && failures?.get(b.id) !== b.tab.photo.blob);
  if (!bike?.tab.photo?.blob) return;
  const blob = bike.tab.photo.blob, id = bike.id, generation = r.generation;
  const shouldFlatten = bike.scene?.version === 6 && !!bike.scene.calibration.flattenImage && !!bike.cal?.homography;
  const bikeCal = bike.cal;
  r.overlayBusy = true;
  const clearBusy = () => { r.overlayBusy = false; };
  r.decodeCleanups.add(clearBusy);
  decodeBlob(store, blob, true, (image) => {
    r.decodeCleanups.delete(clearBusy); r.overlayBusy = false;
    if (r.disposed || generation !== r.generation || !store.getSnapshot().compare.active) return;
    if (!image) { failures?.set(id, blob); store.redraw(); return; }
    const iw = image.naturalWidth, ih = image.naturalHeight,
      scale = Math.min(1, 2048 / Math.max(iw, ih)),
      rotationDeg = norm180(bike.scene?.imageRotationDeg || 0);
    try {
      const cnv = rotated(image, iw, ih, rotationDeg, scale);
      if (!cnv) { failures?.set(id, blob); store.redraw(); return; }
      let attemptedKey: string | null = null;
      if (shouldFlatten && bikeCal?.homography) {
        const rect = buildRectifyTransform(bikeCal, { width: iw, height: ih });
        attemptedKey = rect?.key ?? homographyKey(bikeCal.homography, { width: iw, height: ih }, bikeCal.pxPerMm);
        const warped = rect ? warpBitmap(cnv, rect, 2048 * 2048, { width: iw, height: ih }) : null;
        if (rect && warped) {
          r.overlays.set(id, { blob, cnv: warped, iw: rect.width, ih: rect.height, sourceWidth: iw, sourceHeight: ih, rotationDeg, rect, homographyKey: rect.key });
          store.redraw();
          return;
        }
      }
      r.overlays.set(id, { blob, cnv, iw, ih, sourceWidth: iw, sourceHeight: ih, rotationDeg, rect: null, homographyKey: attemptedKey });
    } catch { failures?.set(id, blob); }
    store.redraw();
  });
}
