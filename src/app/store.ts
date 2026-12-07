import type {
  BikeScene,
  ChartSceneV7,
  CompareSettings,
  FitField,
  Point,
  PointKey,
  Points,
  PhotoGeometryResults,
  ScaleSource,
  TabRecord,
} from "../domain/types";
import { buildScene } from "../domain/scenes";
import {
  createPersistence,
  loadMirror,
  type Persistence,
} from "../persistence/tabs";
import {
  createRuntime,
  invalidateDecodes,
  bitmapSize,
  type AppRuntime,
  type PointHistoryEntry,
  type SceneBitmap,
} from "./runtime";
import { createBikeCommands } from "./bikes";
import { createEditorCommands } from "./editor";
import { createCompareCommands } from "./compare";
import {
  abortAiExtract,
  abortAiModels,
  abortAiTest,
  createAiCommands,
  initialAiState,
  type AiState,
} from "./ai";
import type { AiProviderConfig, AiProviderId } from "../ai/providers";
import { loadAiSettings } from "../persistence/ai";
import { installBitmap, restoreTab, fitView } from "../canvas/images";
import { createExportCommands } from "./exports";
import { runDemo } from "./demo";
import {
  sceneCalibration,
  currentResults,
  tipResults,
  stackReachResults,
  photoGeometryResults,
  crossCheckData,
  ghostData,
} from "../domain/measurements";
import { installBrowserHooks } from "./browser-hooks";
export interface EditorState {
  points: Points;
  selected: PointKey | null;
  wheelbaseMm: number;
  wheelbaseRaw: string;
  scaleSource: ScaleSource;
  diagonalMm: number | null;
  diagonalRaw: string;
  rotationDeg: number;
  photoName: string;
  chartScene: ChartSceneV7 | null;
}
export interface MeasurementCache {
  cal: ReturnType<typeof sceneCalibration>;
  error: string;
  result: ReturnType<typeof currentResults>;
  tip: ReturnType<typeof tipResults>;
  ht: ReturnType<typeof stackReachResults>;
  bar: ReturnType<typeof stackReachResults>;
  frame: PhotoGeometryResults;
  cross: ReturnType<typeof crossCheckData>;
  ghost: ReturnType<typeof ghostData>;
}
function measurements(editor: EditorState, theta: number): MeasurementCache {
  const input = calibrationInput(editor);
  let cal: ReturnType<typeof sceneCalibration> = null,
    error = "";
  try {
    cal = sceneCalibration(input);
  } catch (caught) {
    error = caught instanceof Error ? caught.message : String(caught);
  }
  return {
    cal,
    error,
    result: currentResults(input),
    tip: tipResults(input),
    ht: stackReachResults(input, "headtube"),
    bar: stackReachResults(input, "bar"),
    frame: photoGeometryResults(input),
    cross: crossCheckData(input),
    ghost: ghostData(input, theta),
  };
}
function sameScene(a: EditorState, b: EditorState): boolean {
  return (
    a.wheelbaseMm === b.wheelbaseMm &&
    a.scaleSource === b.scaleSource &&
    a.diagonalMm === b.diagonalMm &&
    Object.keys(a.points).every(
      (key) => a.points[key as PointKey] === b.points[key as PointKey],
    )
  );
}
interface ChartDraft {
  name: string;
  values: Record<string, string>;
  error: string;
}

export interface AppSnapshot {
  measurements: MeasurementCache;
  tabs: TabRecord[];
  activeId: string | null;
  editor: EditorState;
  protractor: { on: boolean; theta: number };
  compare: {
    active: boolean;
    included: string[] | null;
    refId: string | null;
    overlay: boolean;
    opacity: number;
    alignMode: "axle";
  };
  chartForm: ChartDraft & { open: boolean; editId: string | null };
  chartDrafts: Record<string, ChartDraft | undefined>;
  pointHistory: Record<string, PointHistoryEntry[] | undefined>;
  menu: {
    tabId: string | null;
    x: number;
    y: number;
    tool: boolean;
    point: Point | null;
    renameId: string | null;
    renameValue: string;
  };
  notice: { kind: string; message: string };
  warning: string;
  selfCheck: string;
  hydrated: boolean;
  ai: AiState;
}
export interface AppCommands {
  switchTab(id: string): void;
  moveTab(id: string, targetId: string, after: boolean): void;
  onNewBike(): void;
  duplicateTab(id: string): void;
  deleteTab(id: string): void;
  renameTab(id: string, name: string): void;
  openChartForm(edit: boolean): void;
  closeChartForm(): void;
  setChartField(key: string, value: string): void;
  setChartName(name: string): void;
  loadChartJSON(raw: string): void;
  saveChartForm(): void;
  enterCompare(): void;
  leaveCompare(): void;
  setCompareIncluded(id: string, on: boolean): void;
  setCompareReference(id: string): void;
  setCompareOverlay(on: boolean): void;
  setCompareOpacity(value: number): void;
  updateCompareFit(id: string, patch: Partial<Record<FitField, number | null>>): string | null;
  setTheta(value: number): void;
  setProtractor(on: boolean): void;
  selectPoint(key: PointKey | null): void;
  placePoint(key: PointKey, point: Point): void;
  movePoint(key: PointKey, point: Point): void;
  beginPointDrag(): void;
  endPointDrag(): void;
  nudgeSelected(dx: number, dy: number): void;
  deleteSelected(): void;
  clearPoints(): void;
  undoPoint(): void;
  setWheelbase(raw: string): void;
  setDiagonal(raw: string): void;
  setScaleSource(source: ScaleSource): void;
  loadPhoto(file: File): void;
  rotateScene(deg: number): void;
  levelScene(): void;
  resetRotation(): void;
  importJSON(file: File | string): void;
  exportJSON(id?: string): void;
  exportPNG(id?: string): void;
  runDemo(): void;
  showTabMenu(id: string, x: number, y: number): void;
  closeMenus(): void;
  beginRename(id: string): void;
  setRenameValue(value: string): void;
  commitRename(): void;
  cancelRename(): void;
  setAiProvider(provider: AiProviderId): void;
  setAiField(
    provider: AiProviderId,
    field: keyof AiProviderConfig,
    value: string,
  ): void;
  setAiPersistKeys(persist: boolean): void;
  clearAiKeys(): void;
  cancelAiTest(): void;
  testAiConnection(): Promise<void>;
  cancelAiExtract(): void;
  extractChartImage(imageDataUrl: string, frameSize?: string): Promise<void>;
  cancelAiModels(): void;
  fetchAiModels(): Promise<void>;
}
export interface AppStore {
  getSnapshot(): AppSnapshot;
  subscribe(listener: () => void): () => void;
  start(): () => void;
  readonly runtime: AppRuntime;
  readonly commands: AppCommands;
  readonly persistence: Persistence;
  update(mutator: (draft: AppSnapshot) => void, sceneChanged?: boolean): void;
  redraw(): void;
  captureActiveTab(): void;
  flushSave(): void;
  scheduleSave(): void;
  cancelSave(): void;
  notice(kind: string, message: string): void;
  installBitmap(
    img: SceneBitmap,
    blob: Blob | null,
    name: string,
    user?: boolean,
  ): void;
  fitView(): void;
  restoreTab(id: string): void;
  buildScene(): BikeScene;
}
export function emptyPoints(): Points {
  return {
    rear: null,
    front: null,
    bb: null,
    saddle: null,
    tip: null,
    headtube: null,
    bar: null,
    headbottom: null,
    seattop: null,
    toprear: null,
    topfront: null,
  };
}
export function calibrationInput(editor: EditorState) {
  return {
    points: editor.points,
    wheelbaseMm: editor.wheelbaseMm,
    calibration: { source: editor.scaleSource, diagonalMm: editor.diagonalMm },
  };
}
export function compareSettings(snapshot: AppSnapshot): CompareSettings {
  return {
    included: snapshot.compare.included,
    reference: snapshot.compare.refId,
    overlay: snapshot.compare.overlay,
    opacity: snapshot.compare.opacity,
    alignMode: snapshot.compare.alignMode,
  };
}
export function suspendChartForm(snapshot: AppSnapshot): void {
  const form = snapshot.chartForm;
  if (form.open && form.editId) {
    snapshot.chartDrafts[form.editId] = {
      name: form.name,
      values: form.values,
      error: form.error,
    };
  }
  snapshot.chartForm = { ...form, open: false, editId: null };
}

export function resumeChartForm(snapshot: AppSnapshot, id: string): void {
  if (snapshot.chartForm.open && snapshot.chartForm.editId === id) return;
  const draft = snapshot.chartDrafts[id];
  snapshot.chartForm = draft
    ? { ...draft, open: true, editId: id }
    : { open: false, editId: null, name: "", values: {}, error: "" };
  delete snapshot.chartDrafts[id];
}

function clone(snapshot: AppSnapshot): AppSnapshot {
  return {
    ...snapshot,
    tabs: snapshot.tabs.map((t) => ({ ...t })),
    editor: { ...snapshot.editor, points: { ...snapshot.editor.points } },
    protractor: { ...snapshot.protractor },
    compare: {
      ...snapshot.compare,
      included: snapshot.compare.included?.slice() ?? null,
    },
    chartForm: {
      ...snapshot.chartForm,
      values: { ...snapshot.chartForm.values },
    },
    chartDrafts: { ...snapshot.chartDrafts },
    pointHistory: { ...snapshot.pointHistory },
    menu: { ...snapshot.menu, point: snapshot.menu.point && { ...snapshot.menu.point } },
    notice: { ...snapshot.notice },
    ai: {
      ...snapshot.ai,
      profiles: {
        "opencode-zen": { ...snapshot.ai.profiles["opencode-zen"] },
        "opencode-go": { ...snapshot.ai.profiles["opencode-go"] },
        openai: { ...snapshot.ai.profiles.openai },
        gemini: { ...snapshot.ai.profiles.gemini },
        claude: { ...snapshot.ai.profiles.claude },
      },
      testResult: snapshot.ai.testResult && { ...snapshot.ai.testResult },
      extractResult: snapshot.ai.extractResult && {
        ...snapshot.ai.extractResult,
        warnings: snapshot.ai.extractResult.warnings.slice(),
      },
      modelsByProvider: Object.fromEntries(
        Object.entries(snapshot.ai.modelsByProvider).map(([k, list]) => [
          k,
          list ? list.map((item) => ({ ...item })) : undefined,
        ]),
      ),
      modelsResult: snapshot.ai.modelsResult && { ...snapshot.ai.modelsResult },
    },
  };
}
export function createAppStore(): AppStore {
  const initialEditor: EditorState = {
    points: emptyPoints(),
    selected: null,
    wheelbaseMm: 1000,
    wheelbaseRaw: "1000",
    scaleSource: "wheelbase",
    diagonalMm: null,
    diagonalRaw: "",
    rotationDeg: 0,
    photoName: "",
    chartScene: null,
  };
  let snapshot: AppSnapshot = {
    measurements: measurements(initialEditor, 76),
    tabs: [],
    activeId: null,
    editor: initialEditor,
    protractor: { on: false, theta: 76 },
    compare: {
      active: false,
      included: null,
      refId: null,
      overlay: false,
      opacity: 0.5,
      alignMode: "axle",
    },
    chartForm: { open: false, editId: null, name: "", values: {}, error: "" },
    chartDrafts: {},
    pointHistory: {},
    menu: {
      tabId: null,
      x: 0,
      y: 0,
      tool: false,
      point: null,
      renameId: null,
      renameValue: "",
    },
    notice: { kind: "", message: "" },
    warning: "",
    selfCheck: "",
    hydrated: false,
    ai: initialAiState(),
  };
  const runtime = createRuntime(),
    persistence = createPersistence(),
    listeners = new Set<() => void>();
  let initialized = false,
    saveTimer: ReturnType<typeof setTimeout> | null = null,
    startGeneration = 0,
    saveCycle = 0;
  let hydrationReady = false,
    pendingIDBSave = false;
  const store: AppStore = {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    runtime,
    persistence,
    commands: {} as AppCommands,
    update(mutator, sceneChanged = false) {
      const draft = clone(snapshot);
      mutator(draft);
      if (
        !sameScene(snapshot.editor, draft.editor) ||
        snapshot.protractor.theta !== draft.protractor.theta
      )
        draft.measurements = measurements(draft.editor, draft.protractor.theta);
      if (
        Object.keys(snapshot.editor).every(
          (key) =>
            key === "points" ||
            snapshot.editor[key as keyof EditorState] ===
              draft.editor[key as keyof EditorState],
        ) &&
        sameScene(snapshot.editor, draft.editor)
      )
        draft.editor = snapshot.editor;
      if (
        snapshot.protractor.on === draft.protractor.on &&
        snapshot.protractor.theta === draft.protractor.theta
      )
        draft.protractor = snapshot.protractor;
      snapshot = draft;
      for (const listener of listeners) listener();
      if (sceneChanged) store.scheduleSave();
      store.redraw();
    },
    redraw() {
      if (!runtime.disposed) runtime.redraw();
    },
    notice(kind, message) {
      if (!message && snapshot.notice.kind !== kind) return;
      store.update((s) => {
        s.notice = { kind: message ? kind : "", message };
      });
    },
    buildScene() {
      const e = snapshot.editor;
      const tab = snapshot.tabs.find((t) => t.id === snapshot.activeId);
      return buildScene(
        {
          ...calibrationInput(e),
          photoName: e.photoName,
          rotationDeg: e.rotationDeg,
        },
        e.chartScene,
        tab?.name,
      );
    },
    captureActiveTab() {
      if (!runtime.img || snapshot.compare.active) return;
      const index = snapshot.tabs.findIndex((t) => t.id === snapshot.activeId);
      if (index < 0) return;
      const scene = store.buildScene();
      const size = runtime.originalImg
        ? bitmapSize(runtime.originalImg)
        : { width: 0, height: 0 };
      const tab = {
        ...snapshot.tabs[index],
        scene,
        photo: snapshot.editor.chartScene
          ? null
          : {
              blob: runtime.originalBlob,
              type: runtime.originalBlob?.type || "",
              name: snapshot.editor.photoName,
              ...size,
            },
        pendingScene: null,
        updatedAt: Date.now(),
      };
      const tabs = snapshot.tabs.slice();
      tabs[index] = tab;
      snapshot = { ...snapshot, tabs };
    },
    cancelSave() {
      if (saveTimer !== null) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
    },
    scheduleSave() {
      store.cancelSave();
      if (!runtime.started || persistence.suppressed) return;
      saveTimer = setTimeout(() => {
        saveTimer = null;
        store.flushSave();
      }, 400);
    },
    flushSave() {
      store.cancelSave();
      if (persistence.suppressed || !initialized) return;
      store.captureActiveTab();
      const cycle = ++saveCycle;
      const gen = startGeneration;
      const activeId = snapshot.activeId;
      const tabs = snapshot.tabs;
      // The numeric mirror is committed synchronously before any async IDB operation.
      persistence.mirror(tabs, activeId);
      if (!tabs.some((tab) => tab.scene || tab.photo)) return;
      if (!hydrationReady) {
        pendingIDBSave = true;
        return;
      }
      pendingIDBSave = false;
      void persistence
        .save(tabs, activeId)
        .then(({ failures: failed, available }) => {
          if (
            runtime.disposed ||
            gen !== startGeneration ||
            cycle !== saveCycle ||
            persistence.suppressed
          )
            return;
          if (!available) return;
          if (!failed.length) {
            store.notice("save", "");
            return;
          }
          const blame = failed.find((f) => f.tab.id === activeId) || failed[0];
          store.notice(
            "save",
            blame.error.name === "QuotaExceededError"
              ? "Storage full — photo for “" +
                  blame.tab.name +
                  "” not saved (its numbers are kept)"
              : "Could not save “" +
                  blame.tab.name +
                  "” locally (" +
                  (blame.error.name || "write error") +
                  ")",
          );
        });
    },
    installBitmap(img, blob, name, user = false) {
      installBitmap(store, img, blob, name, user);
    },
    fitView() {
      fitView(store);
    },
    restoreTab(id) {
      restoreTab(store, id);
    },
    start() {
      if (runtime.started) return () => {};
      runtime.started = true;
      runtime.disposed = false;
      const gen = ++startGeneration;
      if (!initialized) {
        initialized = true;
        const mirror = loadMirror();
        const ai = loadAiSettings();
        store.update((s) => {
          s.tabs = mirror.tabs;
          s.activeId = mirror.activeId;
          s.compare = {
            ...s.compare,
            ...mirror.compare,
            refId: mirror.compare.reference,
          };
          s.ai = {
            ...s.ai,
            ...ai,
          };
        });
        persistence.mirror(snapshot.tabs, snapshot.activeId);
      }
      const unavailable =
        "Local photo storage is unavailable — photos won’t be kept; your numbers are saved in this browser";
      let restored = false;
      const timer = setTimeout(() => {
        runtime.timers.delete(timer);
        if (gen !== startGeneration || runtime.disposed || restored) return;
        restored = true;
        store.notice("noidb", unavailable);
        if (!runtime.img && !snapshot.compare.active && snapshot.activeId)
          store.restoreTab(snapshot.activeId);
        store.update((s) => {
          s.hydrated = true;
        });
      }, 1500);
      runtime.timers.add(timer);
      void persistence.hydrate().then(({ rows, available }) => {
        if (gen !== startGeneration || runtime.disposed) return;
        hydrationReady = true;
        clearTimeout(timer);
        runtime.timers.delete(timer);
        store.notice("noidb", available ? "" : unavailable);
        if (available)
          store.update((s) => {
            for (const row of rows) {
              const tab = s.tabs.find((t) => t.id === row.id);
              if (!tab) continue;
              if (!tab.scene && row.scene) tab.scene = row.scene;
              // A late hydrate cannot overwrite a user-installed original photo.
              if (
                row.photo &&
                !tab.photo &&
                tab.scene?.version !== 7 &&
                !(tab.id === s.activeId && runtime.originalImg)
              )
                tab.photo = row.photo;
            }
          });
        if (
          (!restored || available) &&
          !runtime.img &&
          !snapshot.compare.active &&
          snapshot.activeId
        )
          store.restoreTab(snapshot.activeId);
        restored = true;
        store.update((s) => {
          s.hydrated = true;
        });
        if (pendingIDBSave) store.flushSave();
      });
      const onHidden = () => {
        if (document.visibilityState === "hidden") store.flushSave();
      };
      const onPageHide = () => store.flushSave();
      document.addEventListener("visibilitychange", onHidden);
      window.addEventListener("pagehide", onPageHide);
      const removeHooks = installBrowserHooks(store);
      const cleanup = () => {
        if (gen !== startGeneration) return;
        abortAiTest(store);
        abortAiExtract(store);
        abortAiModels(store);
        store.flushSave();
        startGeneration++;
        runtime.started = false;
        runtime.disposed = true;
        invalidateDecodes(runtime);
        store.cancelSave();
        for (const handle of runtime.timers) clearTimeout(handle);
        runtime.timers.clear();
        document.removeEventListener("visibilitychange", onHidden);
        window.removeEventListener("pagehide", onPageHide);
        removeHooks();
        persistence.close();
        runtime.overlays.clear();
        runtime.overlayBusy = false;
        runtime.drag = null;
        runtime.pointDrag = null;
        runtime.spaceDown = false;
        runtime.img = null;
        runtime.originalImg = null;
        runtime.originalBlob = null;
        runtime.levelSnap = null;
        runtime.pendingFit = false;
      };
      return cleanup;
    },
  };
  Object.assign(
    store.commands,
    createBikeCommands(store),
    createEditorCommands(store),
    createCompareCommands(store),
    createExportCommands(store),
    createAiCommands(store),
    { runDemo: () => runDemo(store) },
  );
  return store;
}
