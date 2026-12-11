import type { AppStore } from "./store";
import { compareSettings, suspendChartForm } from "./store";
import { cmpMaterialize, cmpSyncIncluded } from "../domain/comparison";
import { build } from "../domain/chart-geometry";
import { invalidateDecodes } from "./runtime";
import type { FitField } from "../domain/types";
export function createCompareCommands(store: AppStore) {
  const persist = () => store.persistence.compare(compareSettings(store.getSnapshot()));
  return {
    enterCompare() {
      if (store.getSnapshot().compare.active) return;
      store.flushSave();
      invalidateDecodes(store.runtime);
      store.runtime.drag = null;
      store.runtime.pendingFit = false;
      store.update((s) => {
        suspendChartForm(s);
        s.compare.included = cmpSyncIncluded(s.tabs, compareSettings(s));
        s.compare.active = true; s.activeId = "compare";
        s.editor.wheelCalPoints = null;
        s.editor.wheelCalTarget = null;
        s.editor.wheelCalSelected = null;
        Object.assign(s.menu, { tabId: null, renameId: null, tool: false });
      });
      persist();
      store.notice("tab", "");
      store.runtime.view = { zoom: 1, x: 0, y: 0 };
      const s = store.getSnapshot();
      store.persistence.mirror(s.tabs, s.activeId);
      store.redraw();
    },
    leaveCompare() { store.update((s) => { s.compare.active = false; }); },
    setCompareIncluded(id: string, on: boolean) {
      const s = store.getSnapshot(), included = cmpMaterialize(s.tabs, compareSettings(s));
      store.update((d) => {
        d.compare.included = on ? Array.from(new Set([...included, id])) : included.filter((v) => v !== id);
        if (d.compare.refId === id) d.compare.refId = null;
      });
      persist();
    },
    setCompareReference(id: string) { store.update((s) => { s.compare.refId = id; }); persist(); },
    setCompareOverlay(on: boolean) { store.update((s) => { s.compare.overlay = on; }); persist(); },
    setCompareOpacity(value: number) {
      if (!Number.isFinite(value)) return;
      store.update((s) => { s.compare.opacity = Math.max(0, Math.min(1, value)); });
      persist();
    },
    updateCompareFit(id: string, patch: Partial<Record<FitField, number | null>>) {
      const tab = store.getSnapshot().tabs.find((t) => t.id === id);
      if (!tab?.scene || tab.scene.version !== 7) return null;
      let scene;
      try { scene = build({ ...tab.scene.geometry, ...patch }); }
      catch (error) { return error instanceof Error ? error.message : String(error); }
      store.update((s) => {
        const target = s.tabs.find((t) => t.id === id);
        if (!target) return;
        target.scene = { ...scene, name: target.name }; target.updatedAt = Date.now();
      });
      store.redraw(); store.scheduleSave();
      return null;
    },
  };
}
