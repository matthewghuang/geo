import type { AppStore } from "./store";
import { cleanupExports } from "./exports";
import type { CompareHook } from "../types/window";
import type { Point } from "../domain/types";
type GhostHook = { tip: Point; point80: Point; theta: number } | null;
type HookKey = "__estaGhost" | "__estaCompare" | "__estaPhotoSeq";
const owners = new Map<HookKey, AppStore>();
const published = new WeakMap<AppStore, Map<HookKey, unknown>>();
function publish(store: AppStore, key: HookKey, value: unknown): void {
  let owned = published.get(store);
  if (!owned) published.set(store, (owned = new Map()));
  owned.set(key, value); owners.set(key, store); Reflect.set(window, key, value);
}
export function publishGhost(store: AppStore, value: GhostHook): void { publish(store, "__estaGhost", value); }
export function publishCompare(store: AppStore, value: CompareHook): void { publish(store, "__estaCompare", value); }
export function publishPhotoSequence(store: AppStore, value: number): void { publish(store, "__estaPhotoSeq", value); }
export function installBrowserHooks(store: AppStore): () => void {
  const rotate = (degrees: number) => store.commands.rotateScene(degrees);
  const close = () => store.persistence.close();
  const wipe = () => { store.cancelSave(); return store.persistence.wipe(); };
  window.rotateScene = rotate;
  window.__estaCloseIDB = close;
  window.__estaStorageWipe = wipe;
  return () => {
    cleanupExports(store);
    for (const [key, value] of published.get(store) ?? []) {
      if (owners.get(key) !== store || Reflect.get(window, key) !== value) continue;
      Reflect.deleteProperty(window, key);
      owners.delete(key);
    }
    published.delete(store);
    if (window.rotateScene === rotate) delete window.rotateScene;
    if (window.__estaCloseIDB === close) delete window.__estaCloseIDB;
    if (window.__estaStorageWipe === wipe) delete window.__estaStorageWipe;
  };
}
