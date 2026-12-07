import type { AppCommands, AppStore } from "./store";
import { compareSettings, suspendChartForm } from "./store";
import { abortAiExtract } from "./ai";
import { newTab } from "../persistence/tabs";
import { build, fields } from "../domain/chart-geometry";
import { cmpCalibrated } from "../domain/comparison";
export function createBikeCommands(
  store: AppStore,
): Pick<
  AppCommands,
  | "switchTab"
  | "moveTab"
  | "onNewBike"
  | "duplicateTab"
  | "deleteTab"
  | "renameTab"
  | "openChartForm"
  | "closeChartForm"
  | "setChartField"
  | "setChartName"
  | "loadChartJSON"
  | "saveChartForm"
  | "showTabMenu"
  | "closeMenus"
  | "beginRename"
  | "setRenameValue"
  | "commitRename"
  | "cancelRename"
> {
  function persistIndex() {
    const s = store.getSnapshot();
    store.persistence.mirror(s.tabs, s.activeId);
  }
  function persistCompare() {
    store.persistence.compare(compareSettings(store.getSnapshot()));
  }
  const commands = {
    switchTab(id: string) {
      if (id === "compare") {
        store.commands.enterCompare();
        return;
      }
      const s = store.getSnapshot();
      if (
        !s.tabs.some((t) => t.id === id) ||
        (s.activeId === id && !s.compare.active)
      )
        return;
      store.flushSave();
      store.update((d) => {
        suspendChartForm(d);
        d.compare.active = false;
        d.activeId = id;
        d.menu.tabId = null;
        d.menu.renameId = null;
        d.menu.tool = false;
        d.menu.point = null;
      });
      persistIndex();
      store.notice("tab", "");
      store.restoreTab(id);
    },
    moveTab(id: string, targetId: string, after: boolean) {
      const s = store.getSnapshot();
      const from = s.tabs.findIndex((tab) => tab.id === id);
      const target = s.tabs.findIndex((tab) => tab.id === targetId);
      if (from < 0 || target < 0 || from === target) return;
      const to = target + Number(after) - Number(from < target);
      if (from === to) return;
      store.update((d) => {
        const [tab] = d.tabs.splice(from, 1);
        d.tabs.splice(to, 0, tab);
      });
      persistIndex();
    },
    onNewBike() {
      store.flushSave();
      const s = store.getSnapshot();
      let n = s.tabs.length + 1;
      while (s.tabs.some((t) => t.name === "Bike " + n)) n++;
      const tab = newTab("Bike " + n);
      store.update((d) => {
        suspendChartForm(d);
        d.tabs.push(tab);
        d.compare.active = false;
        d.activeId = tab.id;
        if (d.compare.included !== null) d.compare.included.push(tab.id);
        d.menu.tabId = null;
        d.menu.renameId = null;
        d.menu.tool = false;
        d.menu.point = null;
      });
      persistCompare();
      persistIndex();
      store.notice("tab", "");
      store.restoreTab(tab.id);
    },
    duplicateTab(id: string) {
      store.flushSave();
      const s = store.getSnapshot();
      const index = s.tabs.findIndex((t) => t.id === id);
      if (index < 0) return;
      const source = s.tabs[index];
      const tab = {
        ...newTab(source.name + " copy"),
        scene: source.scene ? structuredClone(source.scene) : null,
        photo: source.photo ? { ...source.photo } : null,
      };
      store.update((d) => {
        d.tabs.splice(index + 1, 0, tab);
        if (d.compare.included !== null && cmpCalibrated(tab))
          d.compare.included.push(tab.id);
      });
      persistCompare();
      persistIndex();
      commands.switchTab(tab.id);
    },
    deleteTab(id: string) {
      const s = store.getSnapshot();
      if (s.tabs.length <= 1) {
        store.notice("tab", "Cannot delete the only bike tab");
        return;
      }
      const index = s.tabs.findIndex((t) => t.id === id);
      if (index < 0) return;
      const wasActive = s.activeId === id;
      store.cancelSave();
      store.update((d) => {
        d.tabs.splice(index, 1);
        delete d.chartDrafts[id];
        delete d.pointHistory[id];
        if (wasActive) d.activeId = (d.tabs[index - 1] || d.tabs[index]).id;
        if (d.compare.included !== null)
          d.compare.included = d.compare.included.filter(
            (value) => value !== id,
          );
        if (d.compare.refId === id) d.compare.refId = null;
        d.menu.tabId = null;
        d.menu.renameId = null;
      });
      store.persistence.remove(id);
      store.runtime.overlays.delete(id);
      persistCompare();
      persistIndex();
      if (wasActive) {
        const activeId = store.getSnapshot().activeId;
        if (activeId) store.restoreTab(activeId);
      }
    },
    renameTab(id: string, name: string) {
      const value = name.trim();
      if (!value) return;
      store.update((d) => {
        const tab = d.tabs.find((t) => t.id === id);
        if (tab) tab.name = value;
      });
      persistIndex();
    },
    openChartForm(edit: boolean) {
      store.flushSave();
      const s = store.getSnapshot();
      const tab = s.tabs.find((t) => t.id === s.activeId);
      if (
        !tab ||
        s.compare.active ||
        (!edit && (tab.scene || tab.photo || store.runtime.img))
      )
        return;
      const source = edit ? s.editor.chartScene?.geometry : null;
      abortAiExtract(store);
      store.update((d) => {
        d.chartForm = {
          open: true,
          editId: tab.id,
          name: tab.name,
          values: Object.fromEntries(
            fields.map((key) => [
              key,
              source?.[key] == null ? "" : String(source[key]),
            ]),
          ),
          error: "",
        };
        d.ai.extracting = false;
        d.ai.extractResult = null;
      });
    },
    closeChartForm() {
      abortAiExtract(store);
      store.update((d) => {
        if (d.chartForm.editId) delete d.chartDrafts[d.chartForm.editId];
        d.chartForm.open = false;
        d.chartForm.editId = null;
        d.chartForm.error = "";
        d.ai.extracting = false;
        d.ai.extractResult = null;
      });
    },
    setChartField(key: string, value: string) {
      store.update((d) => {
        d.chartForm.values[key] = value;
      });
    },
    setChartName(name: string) {
      store.update((d) => {
        d.chartForm.name = name;
      });
    },
    loadChartJSON(raw: string) {
      const s = store.getSnapshot();
      if (!s.chartForm.open || !s.chartForm.editId) return;
      try {
        const data: unknown = JSON.parse(raw);
        if (!data || typeof data !== "object" || Array.isArray(data))
          throw new Error("Enter a geometry JSON object.");
        const source = "geometry" in data ? data.geometry : data;
        const scene = build(source);
        store.update((d) => {
          d.chartForm.values = Object.fromEntries(
            fields.map((key) => [
              key,
              scene.geometry[key] == null ? "" : String(scene.geometry[key]),
            ]),
          );
          d.chartForm.error = "";
        });
      } catch (error) {
        store.update((d) => {
          d.chartForm.error =
            error instanceof Error ? error.message : String(error);
        });
      }
    },
    saveChartForm() {
      const s = store.getSnapshot();
      if (!s.chartForm.open || !s.chartForm.editId) return;
      let scene;
      try {
        scene = build(
          Object.fromEntries(
            fields.map((key) => {
              const raw = (s.chartForm.values[key] || "").trim();
              return [key, raw === "" ? null : Number(raw)];
            }),
          ),
        );
      } catch (error) {
        store.update((d) => {
          d.chartForm.error =
            error instanceof Error ? error.message : String(error);
        });
        return;
      }
      store.flushSave();
      const id = s.chartForm.editId;
      store.update((d) => {
        const tab = d.tabs.find((t) => t.id === id);
        if (!tab) return;
        tab.name = s.chartForm.name.trim() || "Chart bike";
        tab.scene = { ...scene, name: tab.name };
        tab.photo = null;
        tab.pendingScene = null;
        d.compare.active = false;
        d.activeId = id;
        delete d.chartDrafts[id];
        delete d.pointHistory[id];
        if (d.compare.included !== null && !d.compare.included.includes(id))
          d.compare.included.push(id);
        d.chartForm.open = false;
        d.chartForm.editId = null;
        d.ai.extracting = false;
        d.ai.extractResult = null;
      });
      abortAiExtract(store);
      persistCompare();
      store.restoreTab(id);
      store.flushSave();
    },
    showTabMenu(id: string, x: number, y: number) {
      if (!store.getSnapshot().tabs.some((t) => t.id === id)) return;
      store.update((d) => {
        d.menu = {
          tabId: id,
          x,
          y,
          tool: false,
          point: null,
          renameId: null,
          renameValue: "",
        };
      });
    },
    closeMenus() {
      store.update((d) => {
        d.menu.tabId = null;
        d.menu.renameId = null;
        d.menu.tool = false;
        d.menu.point = null;
      });
    },
    beginRename(id: string) {
      const tab = store.getSnapshot().tabs.find((t) => t.id === id);
      if (tab)
        store.update((d) => {
          d.menu.tabId = null;
          d.menu.tool = false;
          d.menu.point = null;
          d.menu.renameId = id;
          d.menu.renameValue = tab.name;
        });
    },
    setRenameValue(value: string) {
      store.update((d) => {
        d.menu.renameValue = value;
      });
    },
    commitRename() {
      const s = store.getSnapshot();
      if (s.menu.renameId)
        commands.renameTab(s.menu.renameId, s.menu.renameValue);
      commands.closeMenus();
    },
    cancelRename() {
      commands.closeMenus();
    },
  };
  return commands;
}
