import type { AppStore } from "./store";
import { safeName } from "../domain/scenes";
import { drawScene } from "../canvas/scene-renderer";
import { paintCompare } from "../canvas/compare-renderer";

interface ExportResources {
  active: boolean;
  downloads: Map<string, ReturnType<typeof setTimeout>>;
}
const resources = new WeakMap<AppStore, ExportResources>();

function exportResources(store: AppStore): ExportResources {
  let owned = resources.get(store);
  if (!owned) {
    owned = { active: true, downloads: new Map() };
    resources.set(store, owned);
  }
  return owned;
}

export function cleanupExports(store: AppStore): void {
  const owned = resources.get(store);
  if (!owned) return;
  owned.active = false;
  for (const [url, timer] of owned.downloads) {
    clearTimeout(timer);
    URL.revokeObjectURL(url);
  }
  owned.downloads.clear();
  resources.delete(store);
}

function download(owned: ExportResources, blob: Blob, name: string): void {
  if (!owned.active) return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    const timer = setTimeout(() => {
      owned.downloads.delete(url);
      URL.revokeObjectURL(url);
    }, 4000);
    owned.downloads.set(url, timer);
  }
}

export function createExportCommands(store: AppStore) {
  function exportJSON(id?: string): void {
    store.captureActiveTab();
    const snapshot = store.getSnapshot();
    const tab = snapshot.tabs.find(
      (tab) => tab.id === (id || snapshot.activeId),
    );
    if (!tab?.scene) {
      store.notice(
        "tab",
        tab ? "Nothing saved for “" + tab.name + "” yet" : "Load a photo first",
      );
      return;
    }
    const blob = new Blob(
      [JSON.stringify(tab.scene, null, 2) + String.fromCharCode(10)],
      {
        type: "application/json",
      },
    );
    const name =
      tab.id === snapshot.activeId ? snapshot.editor.photoName : tab.name;
    download(exportResources(store), blob, safeName(name) + "-esta.json");
  }

  function exportPNG(id?: string): void {
    const snapshot = store.getSnapshot();
    const runtime = store.runtime;
    if (id && id !== snapshot.activeId) {
      const tab = snapshot.tabs.find((tab) => tab.id === id);
      store.notice(
        "tab",
        "Switch to “" + (tab?.name || "bike") + "” to export its annotated PNG",
      );
      return;
    }
    if (!snapshot.compare.active && !runtime.img) {
      store.notice("export", "Load a photo first");
      return;
    }
    const owned = exportResources(store);
    const filename = snapshot.compare.active
      ? "compare-esta.png"
      : safeName(snapshot.editor.photoName) + "-esta.png";
    try {
      const canvas = document.createElement("canvas");
      let width: number;
      let height: number;
      let scale = 1;
      if (snapshot.compare.active) {
        width = runtime.logicalWidth || 800;
        height = runtime.logicalHeight || 600;
        canvas.width = Math.max(1, Math.round(width * runtime.dpr));
        canvas.height = Math.max(1, Math.round(height * runtime.dpr));
      } else {
        const image = runtime.img!;
        const iw =
          image instanceof HTMLImageElement ? image.naturalWidth : image.width;
        const ih =
          image instanceof HTMLImageElement
            ? image.naturalHeight
            : image.height;
        if (!(iw > 0 && ih > 0)) throw new Error("Photo has no size");
        scale = Math.min(1, Math.sqrt(3e7 / (iw * ih)));
        width = Math.max(1, Math.round(iw * scale));
        height = Math.max(1, Math.round(ih * scale));
        canvas.width = width;
        canvas.height = height;
      }
      const context = canvas.getContext("2d");
      if (!context) throw new Error("no 2d context");
      if (snapshot.compare.active) {
        context.setTransform(runtime.dpr, 0, 0, runtime.dpr, 0, 0);
        paintCompare(context, width, height, store);
      } else {
        context.fillStyle = "#23262a";
        context.fillRect(0, 0, width, height);
        drawScene(
          context,
          {
            tx: 0,
            ty: 0,
            zoom: scale,
            w: width,
            h: height,
            image: runtime.img!,
            legend: true,
            loupe: false,
            L: Math.max(1, height / 900),
          },
          store,
        );
      }
      canvas.toBlob((blob) => {
        if (!owned.active) return;
        if (!blob) {
          store.notice("export", "PNG export failed");
          return;
        }
        download(owned, blob, filename);
      }, "image/png");
    } catch (error) {
      store.notice(
        "export",
        "PNG export failed: " +
          (error instanceof Error ? error.message : String(error)),
      );
    }
  }
  return { exportJSON, exportPNG };
}
