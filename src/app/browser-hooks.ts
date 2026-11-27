import type { AppStore } from "./store";
import { cleanupExports } from "./exports";
import type { CompareHook } from "../types/window";
import type { Point } from "../domain/types";

type GhostHook = { tip: Point; point80: Point; theta: number } | null;
interface PublishedHooks {
  ghost?: GhostHook;
  compare?: CompareHook;
  photoSeq?: number;
}
const publications = new WeakMap<AppStore, PublishedHooks>();
let photoOwner: AppStore | null = null;
let ghostOwner: AppStore | null = null;
let compareOwner: AppStore | null = null;

function ownedHooks(store: AppStore): PublishedHooks {
  let owned = publications.get(store);
  if (!owned) {
    owned = {};
    publications.set(store, owned);
  }
  return owned;
}

export function publishGhost(store: AppStore, value: GhostHook): void {
  ghostOwner = store;
  ownedHooks(store).ghost = value;
  window.__estaGhost = value;
}

export function publishCompare(store: AppStore, value: CompareHook): void {
  compareOwner = store;
  ownedHooks(store).compare = value;
  window.__estaCompare = value;
}

export function publishPhotoSequence(store: AppStore, value: number): void {
  photoOwner = store;
  ownedHooks(store).photoSeq = value;
  window.__estaPhotoSeq = value;
}

export function installBrowserHooks(store: AppStore): () => void {
  const rotate = (degrees: number) => store.commands.rotateScene(degrees);
  const close = () => store.persistence.close();
  const wipe = () => {
    store.cancelSave();
    return store.persistence.wipe();
  };
  window.rotateScene = rotate;
  window.__estaCloseIDB = close;
  window.__estaStorageWipe = wipe;
  return () => {
    cleanupExports(store);
    const owned = publications.get(store);
    if (
      ghostOwner === store &&
      owned &&
      "ghost" in owned &&
      window.__estaGhost === owned.ghost
    ) {
      Reflect.deleteProperty(window, "__estaGhost");
      ghostOwner = null;
    }
    if (
      compareOwner === store &&
      owned?.compare &&
      window.__estaCompare === owned.compare
    ) {
      Reflect.deleteProperty(window, "__estaCompare");
      compareOwner = null;
    }
    if (photoOwner === store && window.__estaPhotoSeq === owned?.photoSeq) {
      Reflect.deleteProperty(window, "__estaPhotoSeq");
      photoOwner = null;
    }
    publications.delete(store);
    if (window.rotateScene === rotate) delete window.rotateScene;
    if (window.__estaCloseIDB === close) delete window.__estaCloseIDB;
    if (window.__estaStorageWipe === wipe) delete window.__estaStorageWipe;
  };
}
