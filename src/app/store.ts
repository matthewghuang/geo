import type {
  BikeScene, ChartSceneV7, CompareSettings, FitField, Point, PointKey, Points, PhotoGeometryResults, ScaleSource, TabRecord,
  WheelCircle, WheelPreset, WheelTarget,
} from "../domain/types";
import { POINT_KEYS } from "../domain/types";
import { buildScene } from "../domain/scenes";
import { createPersistence, loadMirror, type Persistence } from "../persistence/tabs";
import { createRuntime, invalidateDecodes, bitmapSize, type AppRuntime, type PointHistoryEntry, type SceneBitmap } from "./runtime";
import { createBikeCommands } from "./bikes";
import { createEditorCommands } from "./editor";
import { createCompareCommands } from "./compare";
import { abortAiExtract, abortAiModels, abortAiTest, createAiCommands, initialAiState, type AiState } from "./ai";
import type { AiProviderConfig, AiProviderId } from "../ai/providers";
import { loadAiSettings } from "../persistence/ai";
import { installBitmap, restoreTab, fitView, refitIfFitBoundsChanged } from "../canvas/images";
import { createExportCommands } from "./exports";
import { runDemo } from "./demo";
import { sceneCalibration, currentResults, tipResults, stackReachResults, photoGeometryResults, crossCheckData, ghostData, WHEEL_G_HEIGHT_MM } from "../domain/measurements";
import { installBrowserHooks } from "./browser-hooks";
import type { HeadTubeGuide } from "../canvas/head-tube-guide";
export interface EditorState {
  points: Points; selected: PointKey | null; scaleSource: ScaleSource;
  diagonalMm: number | null; diagonalRaw: string;
  referenceLengthRaw: string; referenceOffsetRaw: string; referenceDistanceRaw: string;
  wheelPreset: WheelPreset; wheelBsdMm: number | null; wheelBsdRaw: string;
  wheelGHeightMm: number | null; wheelGHeightRaw: string;
  wheelCircle: WheelCircle | null; frontWheelCircle: WheelCircle | null; wheelCalPoints: Point[] | null; wheelCalTarget: WheelTarget | null; wheelCalSelected: number | null;
  imageSize: { width: number; height: number } | null; focalLength35mm: number | null;
  parallaxGrid: boolean; flattenImage: boolean; rotationDeg: number; photoName: string; chartScene: ChartSceneV7 | null;
}
export interface MeasurementCache {
  cal: ReturnType<typeof sceneCalibration>; error: string; result: ReturnType<typeof currentResults>;
  tip: ReturnType<typeof tipResults>; ht: ReturnType<typeof stackReachResults>; bar: ReturnType<typeof stackReachResults>;
  frame: PhotoGeometryResults; cross: ReturnType<typeof crossCheckData>; ghost: ReturnType<typeof ghostData>;
}
function measurements(editor: EditorState, theta: number): MeasurementCache {
  const input = calibrationInput(editor);
  let cal: MeasurementCache["cal"] = null, error = "";
  try { cal = sceneCalibration(input); } catch (caught) { error = caught instanceof Error ? caught.message : String(caught); }
  return {
    cal, error, result: currentResults(input, cal), tip: tipResults(input, cal), ht: stackReachResults(input, "headtube", cal),
    bar: stackReachResults(input, "bar", cal), frame: photoGeometryResults(input, cal), cross: crossCheckData(input, cal),
    ghost: ghostData(input, theta, cal),
  };
}
function sameScene(a: EditorState, b: EditorState): boolean {
  return a.scaleSource === b.scaleSource && a.diagonalMm === b.diagonalMm
    && a.referenceLengthRaw === b.referenceLengthRaw && a.referenceOffsetRaw === b.referenceOffsetRaw
    && a.referenceDistanceRaw === b.referenceDistanceRaw
    && a.wheelBsdMm === b.wheelBsdMm && a.wheelGHeightMm === b.wheelGHeightMm && a.wheelCircle === b.wheelCircle && a.frontWheelCircle === b.frontWheelCircle
    && a.imageSize?.width === b.imageSize?.width && a.imageSize?.height === b.imageSize?.height && a.focalLength35mm === b.focalLength35mm
    && Object.keys(a.points).every((key) => a.points[key as PointKey] === b.points[key as PointKey]);
}
function sameEditor(a: EditorState, b: EditorState): boolean {
  return sameScene(a, b) && Object.keys(a).every(
    (key) => key === "points" || a[key as keyof EditorState] === b[key as keyof EditorState],
  );
}
interface ChartDraft { name: string; values: Record<string, string>; error: string }
export interface AppSnapshot {
  measurements: MeasurementCache; tabs: TabRecord[]; activeId: string | null; editor: EditorState;
  protractor: { on: boolean; theta: number };
  headTubeGuide: HeadTubeGuide | null;
  compare: { active: boolean; included: string[] | null; refId: string | null; overlay: boolean; opacity: number; alignMode: "axle" };
  chartForm: ChartDraft & { open: boolean; editId: string | null };
  chartDrafts: Record<string, ChartDraft | undefined>; pointHistory: Record<string, PointHistoryEntry[] | undefined>;
  menu: { tabId: string | null; x: number; y: number; tool: boolean; point: Point | null; renameId: string | null; renameValue: string };
  notice: { kind: string; message: string }; warning: string; selfCheck: string; hydrated: boolean; ai: AiState;
}
export interface AppCommands {
  switchTab(id: string): void; moveTab(id: string, targetId: string, after: boolean): void; onNewBike(): void;
  duplicateTab(id: string): void; deleteTab(id: string): void; renameTab(id: string, name: string): void;
  openChartForm(edit: boolean): void; closeChartForm(): void; setChartField(key: string, value: string): void;
  setChartName(name: string): void; loadChartJSON(raw: string): void; saveChartForm(): void;
  enterCompare(): void; leaveCompare(): void; setCompareIncluded(id: string, on: boolean): void;
  setCompareReference(id: string): void; setCompareOverlay(on: boolean): void; setCompareOpacity(value: number): void;
  updateCompareFit(id: string, patch: Partial<Record<FitField, number | null>>): string | null;
  setTheta(value: number): void; setProtractor(on: boolean): void; selectPoint(key: PointKey | null): void;
  placePoint(key: PointKey, point: Point): void; movePoint(key: PointKey, point: Point): void;
  startHeadTubeGuide(): void; placeHeadTubeEnds(top: Point, bottom: Point): void;
  beginPointDrag(): void; endPointDrag(): void; nudgeSelected(dx: number, dy: number): void;
  deleteSelected(): void; clearPoints(): void; undoPoint(): void;
  setDiagonal(raw: string): void; setScaleSource(source: ScaleSource): void;
  setReferenceInput(field: "referenceLengthRaw" | "referenceOffsetRaw" | "referenceDistanceRaw", raw: string): void;
  setWheelPreset(preset: WheelPreset): void; setWheelBsd(raw: string): void; setWheelGHeight(raw: string): void;
  startWheelCalibration(target: WheelTarget): void; cancelWheelCalibration(): void;
  addWheelCalPoint(point: Point): void; selectWheelCalPoint(index: number | null): void;
  moveWheelCalPoint(index: number, point: Point): void; nudgeWheelCalPoint(dx: number, dy: number): void;
  deleteWheelCalPoint(index?: number): void; clearWheelCalPoints(): void;
  undoWheelCalPoint(): void; finishWheelCalibration(): void;
  setParallaxGrid(on: boolean): void; setFlattenImage(on: boolean): void;
  loadPhoto(file: File): void;
  rotateScene(deg: number): void; levelScene(): void; resetRotation(): void; importJSON(file: File | string): void;
  importBundle(file: File): Promise<void>;
  exportJSON(id?: string): void; exportPNG(id?: string): void; exportBundle(id?: string): Promise<void>; runDemo(): void;
  showTabMenu(id: string, x: number, y: number): void; closeMenus(): void; beginRename(id: string): void;
  setRenameValue(value: string): void; commitRename(): void; cancelRename(): void;
  setAiProvider(provider: AiProviderId): void; setAiField(provider: AiProviderId, field: keyof AiProviderConfig, value: string): void;
  setAiPersistKeys(persist: boolean): void; clearAiKeys(): void; cancelAiTest(): void;
  testAiConnection(): Promise<void>; cancelAiExtract(): void; extractChartImage(imageDataUrl: string, frameSize?: string): Promise<void>;
  cancelAiModels(): void; fetchAiModels(): Promise<void>;
}
export interface AppStore {
  getSnapshot(): AppSnapshot; subscribe(listener: () => void): () => void; start(): () => void;
  readonly runtime: AppRuntime; readonly commands: AppCommands; readonly persistence: Persistence;
  update(mutator: (draft: AppSnapshot) => void, sceneChanged?: boolean): void;
  redraw(): void; captureActiveTab(): void; flushSave(): void; scheduleSave(): void; cancelSave(): void;
  notice(kind: string, message: string): void;
  installBitmap(img: SceneBitmap, blob: Blob | null, name: string, user?: boolean): Promise<void>;
  fitView(): void; restoreTab(id: string): void; buildScene(): BikeScene;
}
export function emptyPoints(): Points {
  return Object.fromEntries(POINT_KEYS.map((key) => [key, null])) as unknown as Points;
}
export function calibrationInput(editor: EditorState) {
  const numberOrNull = (raw: string) => raw.trim() && Number.isFinite(Number(raw)) ? Number(raw) : null;
  return {
    points: editor.points,
    ...(editor.imageSize ? { imageSize: editor.imageSize } : {}),
    calibration: {
      source: editor.scaleSource, diagonalMm: editor.diagonalMm,
      referenceLengthMm: numberOrNull(editor.referenceLengthRaw),
      referenceOffsetMm: Number(editor.referenceOffsetRaw),
      referenceDistanceMm: numberOrNull(editor.referenceDistanceRaw),
      wheelBsdMm: editor.wheelBsdMm, wheelGHeightMm: editor.wheelGHeightMm,
      ...(editor.focalLength35mm != null ? { focalLength35mm: editor.focalLength35mm } : {}),
      wheelCircle: editor.wheelCircle, frontWheelCircle: editor.frontWheelCircle,
      ...(editor.flattenImage ? { flattenImage: true } : {}),
    },
  };
}
export function compareSettings(snapshot: AppSnapshot): CompareSettings {
  return {
    included: snapshot.compare.included, reference: snapshot.compare.refId, overlay: snapshot.compare.overlay,
    opacity: snapshot.compare.opacity, alignMode: snapshot.compare.alignMode,
  };
}
export function suspendChartForm(snapshot: AppSnapshot): void {
  const form = snapshot.chartForm;
  if (form.open && form.editId) snapshot.chartDrafts[form.editId] = { name: form.name, values: form.values, error: form.error };
  snapshot.chartForm = { ...form, open: false, editId: null };
}
export function resumeChartForm(snapshot: AppSnapshot, id: string): void {
  if (snapshot.chartForm.open && snapshot.chartForm.editId === id) return;
  const draft = snapshot.chartDrafts[id];
  snapshot.chartForm = draft ? { ...draft, open: true, editId: id } : { open: false, editId: null, name: "", values: {}, error: "" };
  delete snapshot.chartDrafts[id];
}
function cloneAi(ai: AiState): AiState {
  return {
    ...ai,
    profiles: Object.fromEntries(Object.entries(ai.profiles).map(([key, profile]) => [key, { ...profile }])) as AiState["profiles"],
    testResult: ai.testResult ? { ...ai.testResult } : ai.testResult,
    extractResult: ai.extractResult ? { ...ai.extractResult, warnings: [...ai.extractResult.warnings] } : ai.extractResult,
    modelsByProvider: Object.fromEntries(
      Object.entries(ai.modelsByProvider).map(([key, list]) => [key, list?.map((item) => ({ ...item }))]),
    ) as AiState["modelsByProvider"],
    modelsResult: ai.modelsResult ? { ...ai.modelsResult } : ai.modelsResult,
  };
}
function clone(snapshot: AppSnapshot): AppSnapshot {
  const { editor, compare, chartForm, menu } = snapshot;
  return {
    ...snapshot, tabs: snapshot.tabs.map((tab) => ({ ...tab })),
    editor: { ...editor, points: { ...editor.points } }, protractor: { ...snapshot.protractor },
    compare: { ...compare, included: compare.included?.slice() ?? null },
    chartForm: { ...chartForm, values: { ...chartForm.values } },
    chartDrafts: { ...snapshot.chartDrafts }, pointHistory: { ...snapshot.pointHistory },
    menu: { ...menu, point: menu.point ? { ...menu.point } : menu.point }, notice: { ...snapshot.notice },
    ai: cloneAi(snapshot.ai),
  };
}
function initialState(): AppSnapshot {
  const editor: EditorState = {
    points: emptyPoints(), selected: null, scaleSource: "wheel",
    diagonalMm: null, diagonalRaw: "",
    referenceLengthRaw: "", referenceOffsetRaw: "0", referenceDistanceRaw: "",
    wheelPreset: "700c", wheelBsdMm: 622, wheelBsdRaw: "622", wheelGHeightMm: WHEEL_G_HEIGHT_MM, wheelGHeightRaw: String(WHEEL_G_HEIGHT_MM),
    wheelCircle: null, frontWheelCircle: null, wheelCalPoints: null, wheelCalTarget: null, wheelCalSelected: null,
    imageSize: null, focalLength35mm: null, parallaxGrid: false, flattenImage: false, rotationDeg: 0, photoName: "", chartScene: null,
  };
  return {
    measurements: measurements(editor, 76), tabs: [], activeId: null, editor, protractor: { on: false, theta: 76 },
    headTubeGuide: null,
    compare: { active: false, included: null, refId: null, overlay: false, opacity: 0.5, alignMode: "axle" },
    chartForm: { open: false, editId: null, name: "", values: {}, error: "" }, chartDrafts: {}, pointHistory: {},
    menu: { tabId: null, x: 0, y: 0, tool: false, point: null, renameId: null, renameValue: "" },
    notice: { kind: "", message: "" }, warning: "", selfCheck: "", hydrated: false, ai: initialAiState(),
  };
}
export function createAppStore(): AppStore {
  let snapshot = initialState();
  const runtime = createRuntime(), persistence = createPersistence(), listeners = new Set<() => void>();
  let initialized = false, saveTimer: ReturnType<typeof setTimeout> | null = null;
  let startGeneration = 0, saveCycle = 0, hydrationReady = false, pendingIDBSave = false;
  const store: AppStore = {
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    runtime, persistence, commands: {} as AppCommands,
    update(mutator, sceneChanged = false) {
      const draft = clone(snapshot);
      mutator(draft);
      const sceneDiffers = !sameScene(snapshot.editor, draft.editor);
      if (draft.headTubeGuide && (sceneDiffers || snapshot.activeId !== draft.activeId ||
        snapshot.editor.flattenImage !== draft.editor.flattenImage || snapshot.editor.rotationDeg !== draft.editor.rotationDeg ||
        draft.editor.wheelCalPoints !== null || draft.editor.chartScene || draft.compare.active || draft.chartForm.open)) {
        draft.headTubeGuide = null;
      }
      if (sceneDiffers || snapshot.protractor.theta !== draft.protractor.theta)
        draft.measurements = measurements(draft.editor, draft.protractor.theta);
      if (sameEditor(snapshot.editor, draft.editor)) draft.editor = snapshot.editor;
      if (snapshot.protractor.on === draft.protractor.on && snapshot.protractor.theta === draft.protractor.theta)
        draft.protractor = snapshot.protractor;
      snapshot = draft;
      for (const listener of listeners) listener();
      if (sceneChanged) store.scheduleSave();
      if (!refitIfFitBoundsChanged(store)) store.redraw();
    },
    redraw() { if (!runtime.disposed) runtime.redraw(); },
    notice(kind, message) {
      if (!message && snapshot.notice.kind !== kind) return;
      store.update((s) => { s.notice = { kind: message ? kind : "", message }; });
    },
    buildScene() {
      const e = snapshot.editor;
      const tab = snapshot.tabs.find((t) => t.id === snapshot.activeId);
      return buildScene({ ...calibrationInput(e), photoName: e.photoName, rotationDeg: e.rotationDeg }, e.chartScene, tab?.name);
    },
    captureActiveTab() {
      if (!runtime.img || snapshot.compare.active) return;
      const index = snapshot.tabs.findIndex((t) => t.id === snapshot.activeId);
      if (index < 0) return;
      const scene = store.buildScene(), previous = snapshot.tabs[index];
      const size = runtime.originalImg ? bitmapSize(runtime.originalImg) : { width: 0, height: 0 };
      // Never replace a stored image with a null blob: a canvas-only install (demo)
      // keeps the previous photo record until its encode finishes.
      const encoded = runtime.originalBlob
        ? { blob: runtime.originalBlob, type: runtime.originalBlob.type || "", name: snapshot.editor.photoName, ...size }
        : previous.photo;
      const tabs = snapshot.tabs.slice();
      tabs[index] = {
        ...previous, scene,
        photo: snapshot.editor.chartScene ? null : encoded,
        pendingScene: null, updatedAt: Date.now(),
      };
      snapshot = { ...snapshot, tabs };
    },
    cancelSave() { if (saveTimer !== null) { clearTimeout(saveTimer); saveTimer = null; } },
    scheduleSave() {
      store.cancelSave();
      if (!runtime.started || persistence.suppressed) return;
      saveTimer = setTimeout(() => { saveTimer = null; store.flushSave(); }, 400);
    },
    flushSave() {
      store.cancelSave();
      if (persistence.suppressed || !initialized) return;
      store.captureActiveTab();
      const cycle = ++saveCycle, gen = startGeneration, activeId = snapshot.activeId, tabs = snapshot.tabs;
      // The numeric mirror is committed synchronously before any async IDB operation.
      persistence.mirror(tabs, activeId);
      if (!tabs.some((tab) => tab.scene || tab.photo)) return;
      if (!hydrationReady) { pendingIDBSave = true; return; }
      pendingIDBSave = false;
      void persistence.save(tabs, activeId).then(({ failures: failed, available }) => {
        if (runtime.disposed || gen !== startGeneration || cycle !== saveCycle || persistence.suppressed) return;
        if (!available) return;
        if (!failed.length) { store.notice("save", ""); return; }
        const blame = failed.find((f) => f.tab.id === activeId) || failed[0];
        store.notice("save", blame.error.name === "QuotaExceededError"
          ? "Storage full — photo for “" + blame.tab.name + "” not saved (its numbers are kept)"
          : "Could not save “" + blame.tab.name + "” locally (" + (blame.error.name || "write error") + ")");
      });
    },
    installBitmap(img, blob, name, user = false) { return installBitmap(store, img, blob, name, user); },
    fitView() { fitView(store); },
    restoreTab(id) { restoreTab(store, id); },
    start() {
      if (runtime.started) return () => {};
      runtime.started = true; runtime.disposed = false;
      // Photos live in IndexedDB; ask the browser to keep them out of best-effort
      // eviction so a revisit finds the images, not only their numbers.
      try { void navigator.storage?.persist?.().catch(() => {}); } catch { /* Not supported. */ }
      const gen = ++startGeneration;
      if (!initialized) {
        initialized = true;
        const mirror = loadMirror(), ai = loadAiSettings();
        store.update((s) => {
          s.tabs = mirror.tabs; s.activeId = mirror.activeId;
          s.compare = { ...s.compare, ...mirror.compare, refId: mirror.compare.reference };
          s.ai = { ...s.ai, ...ai };
        });
        persistence.mirror(snapshot.tabs, snapshot.activeId);
      }
      const unavailable = "Local photo storage is unavailable — photos won’t be kept; your numbers are saved in this browser";
      let restored = false;
      const timer = setTimeout(() => {
        runtime.timers.delete(timer);
        if (gen !== startGeneration || runtime.disposed || restored) return;
        restored = true;
        store.notice("noidb", unavailable);
        if (!runtime.img && !snapshot.compare.active && snapshot.activeId) store.restoreTab(snapshot.activeId);
        store.update((s) => { s.hydrated = true; });
      }, 1500);
      runtime.timers.add(timer);
      void persistence.hydrate().then(({ rows, available }) => {
        if (gen !== startGeneration || runtime.disposed) return;
        hydrationReady = true;
        clearTimeout(timer); runtime.timers.delete(timer);
        store.notice("noidb", available ? "" : unavailable);
        if (available) store.update((s) => {
          for (const row of rows) {
            const tab = s.tabs.find((t) => t.id === row.id);
            if (!tab) continue;
            if (!tab.scene && row.scene) tab.scene = row.scene;
            // A late hydrate cannot overwrite a user-installed original photo.
            if (row.photo && !tab.photo && tab.scene?.version !== 7 && !(tab.id === s.activeId && runtime.originalImg))
              tab.photo = row.photo;
          }
        });
        if ((!restored || available) && !runtime.img && !snapshot.compare.active && snapshot.activeId)
          store.restoreTab(snapshot.activeId);
        restored = true;
        store.update((s) => { s.hydrated = true; });
        if (pendingIDBSave) store.flushSave();
      });
      const onHidden = () => { if (document.visibilityState === "hidden") store.flushSave(); };
      const onPageHide = () => store.flushSave();
      document.addEventListener("visibilitychange", onHidden);
      window.addEventListener("pagehide", onPageHide);
      const removeHooks = installBrowserHooks(store);
      return () => {
        if (gen !== startGeneration) return;
        abortAiTest(store); abortAiExtract(store); abortAiModels(store);
        store.flushSave();
        startGeneration++; runtime.started = false; runtime.disposed = true;
        invalidateDecodes(runtime);
        store.cancelSave();
        for (const handle of runtime.timers) clearTimeout(handle);
        runtime.timers.clear();
        document.removeEventListener("visibilitychange", onHidden);
        window.removeEventListener("pagehide", onPageHide);
        removeHooks();
        persistence.close();
        runtime.overlays.clear();
        Object.assign(runtime, {
          overlayBusy: false, drag: null, pointDrag: null, spaceDown: false,
          img: null, originalImg: null, originalBlob: null, levelSnap: null, pendingFit: false, rectified: null, fitKey: "",
        });
      };
    },
  };
  Object.assign(
    store.commands, createBikeCommands(store), createEditorCommands(store), createCompareCommands(store),
    createExportCommands(store), createAiCommands(store), { runDemo: () => runDemo(store) },
  );
  return store;
}
