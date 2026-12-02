import type { AppStore } from "../app/store";
import { emptyPoints, resumeChartForm } from "../app/store";
import { clearPointHistory } from "../app/editor";
import {
  bitmapSize,
  invalidateDecodes,
  type SceneBitmap,
} from "../app/runtime";
import type { CompareModel, Points } from "../domain/types";
import { normalizePhotoScene, norm180, stripExt } from "../domain/scenes";
import { getCal } from "../domain/measurements";
import { build } from "../domain/chart-geometry";
import { chartCanvas } from "./chart-renderer";
import { publishPhotoSequence } from "../app/browser-hooks";
export { norm180 } from "../domain/scenes";
export function fitView(store: AppStore): void {
  if (store.getSnapshot().compare.active) return;
  const r = store.runtime;
  if (!r.img) {
    r.pendingFit = false;
    r.view = { zoom: 1, x: 0, y: 0 };
    store.redraw();
    return;
  }
  if (r.wrapper) {
    const bounds = r.wrapper.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) {
      // Defer fitting until the hidden canvas wrapper becomes visible and lays out.
      r.pendingFit = true;
      return;
    }
    r.logicalWidth = Math.max(1, bounds.width);
    r.logicalHeight = Math.max(1, bounds.height);
  }
  r.pendingFit = false;
  const size = bitmapSize(r.img);
  const width = r.logicalWidth,
    height = r.logicalHeight;
  const zoom = Math.max(
    0.05,
    Math.min(40, Math.min(width / size.width, height / size.height) * 0.98),
  );
  r.view = {
    zoom: Math.max(0.05, Math.min(40, zoom)),
    x: (width - size.width * zoom) / 2,
    y: (height - size.height * zoom) / 2,
  };
  store.redraw();
}
export function applyPhotoScene(
  store: AppStore,
  data: unknown,
  allowNoPhoto = false,
): boolean {
  const s = store.getSnapshot(),
    r = store.runtime;
  const size = r.img ? bitmapSize(r.img) : {};
  const result = normalizePhotoScene(data, {
    hasPhoto: !!r.img,
    allowNoPhoto,
    photoName: s.editor.photoName,
    rotationDeg: s.editor.rotationDeg,
    wheelbaseMm: s.editor.wheelbaseMm,
    ...size,
  });
  if (!result.ok) {
    store.update((d) => {
      d.warning = result.notice;
    });
    return false;
  }
  const scene = result.scene;
  store.update((d) => {
    d.editor.points = scene.points;
    d.editor.wheelbaseMm = scene.wheelbaseMm;
    d.editor.wheelbaseRaw = String(scene.wheelbaseMm);
    d.editor.scaleSource = scene.calibration.source;
    d.editor.diagonalMm = scene.calibration.diagonalMm;
    d.editor.diagonalRaw =
      scene.calibration.diagonalMm == null
        ? ""
        : String(scene.calibration.diagonalMm);
    d.editor.selected = null;
    d.menu.tool = false;
    d.menu.point = null;
    d.warning = result.notice;
  });
  return true;
}
export function installBitmap(
  store: AppStore,
  img: SceneBitmap,
  blob: Blob | null,
  name: string,
  user = false,
  preserveHistory = false,
): void {
  const r = store.runtime,
    before = store.getSnapshot();
  if (
    r.disposed ||
    before.compare.active ||
    before.editor.chartScene ||
    before.chartForm.open
  )
    return;
  const id = before.activeId;
  invalidateDecodes(r);
  const generation = r.generation;
  r.img = img;
  r.originalImg = img;
  r.originalBlob = blob;
  r.levelSnap = null;
  r.drag = null;
  r.pointDrag = null;
  const photoName = stripExt(name);
  const pending = before.tabs.find((t) => t.id === id)?.pendingScene;
  store.update((s) => {
    if (!preserveHistory) clearPointHistory(s, id);
    s.editor = {
      ...s.editor,
      points: emptyPoints(),
      selected: null,
      rotationDeg: 0,
      photoName,
      chartScene: null,
    };
    s.menu.tool = false;
    s.menu.point = null;
    s.warning = "";
    s.selfCheck = "";
    const tab = s.tabs.find((t) => t.id === id);
    if (tab) {
      if (!tab.scene && !tab.photo && photoName) tab.name = photoName;
      tab.pendingScene = null;
    }
  });
  store.notice("nophoto", "");
  if (
    pending &&
    pending.version === 6 &&
    pending.photoName &&
    stripExt(pending.photoName) === photoName
  ) {
    applyPhotoScene(store, pending);
    store.update((s) => {
      const tab = s.tabs.find((t) => t.id === id);
      s.warning =
        "Restored saved markers for “" + (tab?.name || photoName) + "”";
    });
  }
  if (user) {
    r.photoSeq++;
    publishPhotoSequence(store, r.photoSeq);
  }
  if (!blob && img instanceof HTMLCanvasElement) {
    try {
      img.toBlob((result) => {
        if (
          !result ||
          r.disposed ||
          r.generation !== generation ||
          store.getSnapshot().activeId !== id ||
          r.originalImg !== img ||
          r.originalBlob
        )
          return;
        r.originalBlob = result;
        store.scheduleSave();
      }, "image/png");
    } catch {
      /* Numeric mirrors do not depend on a canvas blob. */
    }
  }
  fitView(store);
  store.scheduleSave();
}
function decodeBlob(
  store: AppStore,
  blob: Blob,
  dataURL: boolean,
  callback: (image: HTMLImageElement | null, phase?: "read" | "decode") => void,
): void {
  const r = store.runtime;
  let reader: FileReader | null = null,
    image: HTMLImageElement | null = null,
    url: string | null = null,
    settled = false;
  function cleanup() {
    r.decodeCleanups.delete(cancel);
    if (reader) {
      reader.onload = null;
      reader.onerror = null;
      reader.onabort = null;
    }
    if (image) {
      image.onload = null;
      image.onerror = null;
    }
    if (url) {
      URL.revokeObjectURL(url);
      url = null;
    }
  }
  function cancel() {
    if (settled) return;
    settled = true;
    if (reader?.readyState === FileReader.LOADING) reader.abort();
    if (image) image.removeAttribute("src");
    cleanup();
  }
  function finish(
    result: HTMLImageElement | null,
    phase: "read" | "decode" = "decode",
  ) {
    if (settled) return;
    settled = true;
    cleanup();
    callback(result, phase);
  }
  function src(value: string) {
    image = new Image();
    image.onload = () => finish(image);
    image.onerror = () => finish(null);
    image.src = value;
  }
  r.decodeCleanups.add(cancel);
  try {
    if (dataURL) {
      reader = new FileReader();
      reader.onload = () => {
        if (typeof reader?.result === "string") src(reader.result);
        else finish(null, "read");
      };
      reader.onerror = () => finish(null, "read");
      reader.onabort = () => finish(null, "read");
      reader.readAsDataURL(blob);
    } else {
      url = URL.createObjectURL(blob);
      src(url);
    }
  } catch {
    finish(null);
  }
}
export function loadPhotoFile(store: AppStore, file: File): void {
  const s = store.getSnapshot(),
    r = store.runtime;
  if (s.compare.active || s.editor.chartScene || s.chartForm.open || r.disposed)
    return;
  if (!file.type.startsWith("image/")) {
    store.update((d) => {
      d.warning = "Not an image file: " + file.name;
    });
    return;
  }
  const generation = r.generation,
    id = s.activeId;
  decodeBlob(store, file, true, (img, phase) => {
    if (
      r.disposed ||
      generation !== r.generation ||
      store.getSnapshot().activeId !== id ||
      store.getSnapshot().compare.active ||
      store.getSnapshot().editor.chartScene
    )
      return;
    if (!img) {
      store.update((d) => {
        d.warning =
          (phase === "read"
            ? "Could not read file: "
            : "Could not decode image: ") + file.name;
      });
      return;
    }
    // Installation increments the generation: concurrent requests retain first-successful-install semantics.
    installBitmap(store, img, file, file.name, true);
  });
}
export function rotateScene(
  store: AppStore,
  deg: number,
  preserveHistory = false,
): void {
  const r = store.runtime,
    s = store.getSnapshot();
  if (
    !r.img ||
    !Number.isFinite(deg) ||
    !deg ||
    s.compare.active ||
    s.editor.chartScene ||
    s.chartForm.open
  )
    return;
  const size = bitmapSize(r.img);
  if (!(size.width > 0 && size.height > 0)) return;
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = "#23262a";
  ctx.fillRect(0, 0, size.width, size.height);
  ctx.translate(size.width / 2, size.height / 2);
  ctx.rotate((deg * Math.PI) / 180);
  ctx.drawImage(r.img, -size.width / 2, -size.height / 2);
  const rad = (deg * Math.PI) / 180,
    cs = Math.cos(rad),
    sn = Math.sin(rad);
  const points = { ...s.editor.points };
  for (const key of Object.keys(points) as (keyof Points)[]) {
    const point = points[key];
    if (!point) continue;
    const dx = point.x - size.width / 2,
      dy = point.y - size.height / 2;
    points[key] = {
      x: size.width / 2 + dx * cs - dy * sn,
      y: size.height / 2 + dx * sn + dy * cs,
    };
  }
  r.img = canvas;
  r.pointDrag = null;
  store.update((d) => {
    if (!preserveHistory) clearPointHistory(d, d.activeId);
    d.editor.points = points;
    d.editor.rotationDeg = norm180(d.editor.rotationDeg + deg);
    d.menu.tool = false;
    d.menu.point = null;
  }, true);
}
export function levelScene(store: AppStore): void {
  const s = store.getSnapshot(),
    r = store.runtime;
  if (!r.img || s.compare.active || s.editor.chartScene || s.chartForm.open)
    return;
  const cal = getCal({
    points: s.editor.points,
    wheelbaseMm: s.editor.wheelbaseMm,
    calibration: {
      source: s.editor.scaleSource,
      diagonalMm: s.editor.diagonalMm,
    },
  });
  if (!cal) return;
  r.levelSnap = {
    img: r.img,
    points: structuredClone(s.editor.points),
    rotationDeg: s.editor.rotationDeg,
  };
  rotateScene(store, -cal.rollDeg);
}
export function resetRotation(store: AppStore): void {
  const s = store.getSnapshot(),
    r = store.runtime;
  if (
    !r.levelSnap ||
    s.compare.active ||
    s.editor.chartScene ||
    s.chartForm.open
  )
    return;
  const snap = r.levelSnap;
  r.img = snap.img;
  r.levelSnap = null;
  r.pointDrag = null;
  store.update((d) => {
    clearPointHistory(d, d.activeId);
    d.editor.points = snap.points;
    d.editor.rotationDeg = norm180(snap.rotationDeg);
    d.menu.tool = false;
    d.menu.point = null;
  }, true);
}
function sceneOnly(store: AppStore, id: string): void {
  const tab = store.getSnapshot().tabs.find((t) => t.id === id);
  if (!tab) return;
  const name = tab.photo
    ? stripExt(tab.photo.name)
    : tab.scene?.photoName || "";
  store.update((s) => {
    s.editor = {
      ...s.editor,
      points: emptyPoints(),
      selected: null,
      rotationDeg: 0,
      photoName: name,
      chartScene: null,
    };
    s.warning = "";
    s.selfCheck = "";
  });
  if (tab.scene && tab.scene.version === 6) {
    applyPhotoScene(store, tab.scene, true);
    store.update((s) => {
      const live = s.tabs.find((t) => t.id === id);
      if (live) live.pendingScene = tab.scene;
      s.warning = "";
    });
  }
  store.notice(
    "nophoto",
    tab.scene || tab.photo
      ? "Photo for “" +
          tab.name +
          "” is not stored — load it again to see it (its numbers are restored)"
      : "",
  );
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
  // Clear ownership synchronously, before an asynchronous restore can permit an outgoing capture.
  r.img = null;
  r.pendingFit = false;
  r.originalImg = null;
  r.originalBlob = null;
  r.levelSnap = null;
  r.drag = null;
  r.pointDrag = null;
  store.update((s) => {
    resumeChartForm(s, id);
    s.editor.chartScene = null;
    s.editor.points = emptyPoints();
    s.editor.photoName = "";
    s.editor.rotationDeg = 0;
    s.editor.selected = null;
    s.menu.tool = false;
    s.menu.point = null;
    s.warning = "";
    s.selfCheck = "";
  });
  if (tab.scene?.version === 7) {
    try {
      const scene = { ...build(tab.scene.geometry), name: tab.name };
      r.img = chartCanvas(scene);
      store.update((s) => {
        s.editor = {
          ...s.editor,
          points: scene.points,
          wheelbaseMm: scene.wheelbaseMm,
          wheelbaseRaw: String(scene.wheelbaseMm),
          scaleSource: "wheelbase",
          diagonalMm: null,
          diagonalRaw: "",
          rotationDeg: 0,
          selected: null,
          chartScene: scene,
          photoName: tab.name,
        };
        const live = s.tabs.find((t) => t.id === id);
        if (live) {
          live.scene = scene;
          live.photo = null;
          live.pendingScene = null;
        }
      });
      store.notice("nophoto", "");
      fitView(store);
    } catch (error) {
      sceneOnly(store, id);
      store.update((s) => {
        s.warning = error instanceof Error ? error.message : String(error);
      });
    }
    return;
  }
  const blob = tab.photo?.blob;
  if (!blob) {
    sceneOnly(store, id);
    return;
  }
  decodeBlob(store, blob, false, (image) => {
    if (
      r.disposed ||
      generation !== r.generation ||
      store.getSnapshot().activeId !== id ||
      store.getSnapshot().compare.active
    )
      return;
    store.cancelSave();
    r.restoringPhoto = false;
    if (!image) {
      sceneOnly(store, id);
      return;
    }
    // Install the original, bake saved bitmap rotation exactly once, then map saved points at zero delta.
    store.update((s) => {
      const live = s.tabs.find((t) => t.id === id);
      if (live) live.pendingScene = null;
    });
    installBitmap(store, image, blob, tab.photo?.name || tab.name, false, true);
    const scene = tab.scene;
    if (scene?.version === 6) {
      if (Math.abs(scene.imageRotationDeg) > 1e-12)
        rotateScene(store, scene.imageRotationDeg, true);
      applyPhotoScene(store, scene);
      store.update((s) => {
        s.warning = "";
      });
    }
    fitView(store);
    store.notice("nophoto", "");
  });
}
const overlayFailures = new WeakMap<AppStore, Map<string, Blob>>();
export function syncComparePhotos(store: AppStore, model: CompareModel): void {
  const s = store.getSnapshot(),
    r = store.runtime;
  for (const [id, cached] of r.overlays) {
    const tab = s.tabs.find((t) => t.id === id);
    if (
      !tab ||
      tab.photo?.blob !== cached.blob ||
      norm180(tab.scene?.imageRotationDeg || 0) !== cached.rotationDeg
    )
      r.overlays.delete(id);
  }
  if (!s.compare.active || !s.compare.overlay || r.overlayBusy || r.disposed)
    return;
  let failures = overlayFailures.get(store);
  if (!failures) {
    failures = new Map();
    overlayFailures.set(store, failures);
  }
  const bike = model.drawn.find(
    (b) =>
      b.scene?.version !== 7 &&
      b.tab.photo?.blob &&
      !r.overlays.has(b.id) &&
      failures?.get(b.id) !== b.tab.photo.blob,
  );
  if (!bike?.tab.photo?.blob) return;
  const blob = bike.tab.photo.blob,
    id = bike.id,
    generation = r.generation;
  r.overlayBusy = true;
  const clearBusy = () => {
    r.overlayBusy = false;
  };
  r.decodeCleanups.add(clearBusy);
  decodeBlob(store, blob, true, (image) => {
    r.decodeCleanups.delete(clearBusy);
    r.overlayBusy = false;
    if (
      r.disposed ||
      generation !== r.generation ||
      !store.getSnapshot().compare.active
    )
      return;
    if (!image) {
      failures?.set(id, blob);
      store.redraw();
      return;
    }
    const iw = image.naturalWidth,
      ih = image.naturalHeight,
      scale = Math.min(1, 2048 / Math.max(iw, ih));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(iw * scale));
    canvas.height = Math.max(1, Math.round(ih * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) failures?.set(id, blob);
    else {
      try {
        const rotationDeg = norm180(bike.scene?.imageRotationDeg || 0);
        ctx.fillStyle = "#23262a";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.translate(canvas.width / 2, canvas.height / 2);
        if (rotationDeg) ctx.rotate((rotationDeg * Math.PI) / 180);
        ctx.scale(scale, scale);
        ctx.drawImage(image, -iw / 2, -ih / 2);
        r.overlays.set(id, { blob, cnv: canvas, iw, ih, rotationDeg });
      } catch {
        failures?.set(id, blob);
      }
    }
    store.redraw();
  });
}
