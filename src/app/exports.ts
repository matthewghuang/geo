import type { AppStore } from "./store";
import { safeName } from "../domain/scenes";
import { drawScene } from "../canvas/scene-renderer";
import { paintCompare } from "../canvas/compare-renderer";
import { activeRectify } from "../canvas/rectify";
import { encodeBundle, BUNDLE_MIME, type BundlePhoto } from "../persistence/bundle";
import { bitmapSize } from "./runtime";
interface ExportResources { active: boolean; downloads: Map<string, ReturnType<typeof setTimeout>> }
const resources = new WeakMap<AppStore, ExportResources>();
function exportResources(store: AppStore): ExportResources {
  let owned = resources.get(store);
  if (!owned) resources.set(store, (owned = { active: true, downloads: new Map() }));
  return owned;
}
export function cleanupExports(store: AppStore): void {
  const owned = resources.get(store);
  if (!owned) return;
  owned.active = false;
  for (const [url, timer] of owned.downloads) { clearTimeout(timer); URL.revokeObjectURL(url); }
  owned.downloads.clear();
  resources.delete(store);
}
function download(owned: ExportResources, blob: Blob, name: string): void {
  if (!owned.active) return;
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(link);
  try { link.click(); } finally {
    link.remove();
    const timer = setTimeout(() => { owned.downloads.delete(url); URL.revokeObjectURL(url); }, 4000);
    owned.downloads.set(url, timer);
  }
}
export function createExportCommands(store: AppStore) {
  function exportJSON(id?: string): void {
    store.captureActiveTab();
    const snapshot = store.getSnapshot(), tab = snapshot.tabs.find((t) => t.id === (id || snapshot.activeId));
    if (!tab?.scene) { store.notice("tab", tab ? "Nothing saved for “" + tab.name + "” yet" : "Load a photo first"); return; }
    const blob = new Blob([JSON.stringify(tab.scene, null, 2) + "\n"], { type: "application/json" });
    download(exportResources(store), blob, safeName(tab.id === snapshot.activeId ? snapshot.editor.photoName : tab.name) + "-esta.json");
  }
  function exportPNG(id?: string): void {
    const snapshot = store.getSnapshot(), runtime = store.runtime;
    if (id && id !== snapshot.activeId) {
      const tab = snapshot.tabs.find((t) => t.id === id);
      store.notice("tab", "Switch to “" + (tab?.name || "bike") + "” to export its annotated PNG");
      return;
    }
    if (!snapshot.compare.active && !runtime.img) { store.notice("export", "Load a photo first"); return; }
    const owned = exportResources(store);
    const filename = snapshot.compare.active ? "compare-esta.png" : safeName(snapshot.editor.photoName) + "-esta.png";
    try {
      const canvas = document.createElement("canvas");
      let width: number, height: number, scale = 1;
      if (snapshot.compare.active) {
        width = runtime.logicalWidth || 800; height = runtime.logicalHeight || 600;
        canvas.width = Math.max(1, Math.round(width * runtime.dpr));
        canvas.height = Math.max(1, Math.round(height * runtime.dpr));
      } else {
        const image = runtime.img!;
        const rect = activeRectify(snapshot, image);
        const iw = rect ? rect.width : (image instanceof HTMLImageElement ? image.naturalWidth : image.width);
        const ih = rect ? rect.height : (image instanceof HTMLImageElement ? image.naturalHeight : image.height);
        if (!(iw > 0 && ih > 0)) throw new Error("Photo has no size");
        scale = Math.min(1, Math.sqrt(3e7 / (iw * ih)));
        width = Math.max(1, Math.round(iw * scale)); height = Math.max(1, Math.round(ih * scale));
        canvas.width = width; canvas.height = height;
      }
      const context = canvas.getContext("2d");
      if (!context) throw new Error("no 2d context");
      if (snapshot.compare.active) {
        context.setTransform(runtime.dpr, 0, 0, runtime.dpr, 0, 0);
        paintCompare(context, width, height, store);
      } else {
        context.fillStyle = "#23262a"; context.fillRect(0, 0, width, height);
        drawScene(context, { tx: 0, ty: 0, zoom: scale, w: width, h: height, image: runtime.img!, legend: true, loupe: false, L: Math.max(1, height / 900), forExport: true }, store);
      }
      canvas.toBlob((blob) => {
        if (!owned.active) return;
        if (!blob) { store.notice("export", "PNG export failed"); return; }
        download(owned, blob, filename);
      }, "image/png");
    } catch (error) {
      store.notice("export", "PNG export failed: " + (error instanceof Error ? error.message : String(error)));
    }
  }
  async function exportBundle(id?: string): Promise<void> {
    const snapshot0 = store.getSnapshot();
    const activeId = id || snapshot0.activeId;
    if (activeId === snapshot0.activeId) store.captureActiveTab();
    const snapshot = store.getSnapshot();
    const tab = snapshot.tabs.find((t) => t.id === activeId);
    if (!tab?.scene) { store.notice("tab", tab ? "Nothing saved for “" + tab.name + "” yet" : "Load a photo first"); return; }
    const owned = exportResources(store);
    const runtime = store.runtime, isActive = tab.id === snapshot.activeId;
    try {
      let blob: Blob | null = tab.photo?.blob ?? (isActive ? runtime.originalBlob : null);
      if (!blob && isActive && runtime.originalImg instanceof HTMLCanvasElement) {
        const { promise, resolve } = Promise.withResolvers<Blob | null>();
        runtime.originalImg.toBlob(resolve, "image/png");
        blob = await promise;
      }
      let photo: BundlePhoto | null = null;
      if (blob) {
        const size = tab.photo?.width && tab.photo?.height
          ? { width: tab.photo.width, height: tab.photo.height }
          : isActive && runtime.originalImg ? bitmapSize(runtime.originalImg) : { width: 0, height: 0 };
        const type = blob.type || tab.photo?.type || "application/octet-stream";
        const bare = tab.photo?.name || (tab.scene.version === 6 ? tab.scene.photoName : tab.name) || tab.name;
        const ext = type === "image/jpeg" ? ".jpg" : type === "image/png" ? ".png"
          : type === "image/webp" ? ".webp" : "";
        photo = {
          name: /\.[^.]*$/.test(bare) || !ext ? bare : bare + ext,
          type, width: size.width, height: size.height, data: await blob.arrayBuffer(),
        };
      } else if (tab.scene.version === 6) {
        store.notice("export", "Photo for “" + tab.name + "” is not stored in this browser, so its .esta bundle cannot include the image — load the photo again first");
        return;
      }
      const bytes = encodeBundle({ tabName: tab.name, scene: tab.scene, photo });
      download(owned, new Blob([bytes], { type: BUNDLE_MIME }),
        safeName(photo?.name || tab.name) + ".esta");
    } catch (error) {
      store.notice("export", "Bundle export failed: " + (error instanceof Error ? error.message : String(error)));
    }
  }
  return { exportJSON, exportPNG, exportBundle };
}
