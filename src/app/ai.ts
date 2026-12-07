import { listAiModels as runModelList, testAiConnection as runConnectionTest, type AiModelOption } from "../ai/client";
import { extractChartFromImage } from "../ai/extract";
import { AI_PROVIDERS, redactSecret, type AiProviderConfig, type AiProviderId } from "../ai/providers";
import { fields } from "../domain/chart-geometry";
import type { GeometryInputs } from "../domain/types";
import { defaultAiSettings, saveAiSettings, type AiPersistedState } from "../persistence/ai";
import type { AppSnapshot, AppStore } from "./store";
export interface AiExtractResult { ok: boolean; message: string; warnings: string[] }
export interface AiState extends AiPersistedState {
  testing: boolean; testResult: { ok: boolean; message: string } | null; extracting: boolean;
  extractResult: AiExtractResult | null; modelsLoading: boolean;
  modelsByProvider: Partial<Record<AiProviderId, AiModelOption[]>>; modelsResult: { ok: boolean; message: string } | null;
}
type TaskKind = "test" | "extract" | "models";
const running = new WeakMap<AppStore, Partial<Record<TaskKind, AbortController>>>();
function controllers(store: AppStore): Partial<Record<TaskKind, AbortController>> {
  return running.get(store) ?? (running.set(store, {}), running.get(store)!);
}
function abort(store: AppStore, kind: TaskKind): void {
  const list = running.get(store), controller = list?.[kind];
  if (!controller) return;
  delete list![kind];
  controller.abort();
}
export function abortAiTest(store: AppStore): void { abort(store, "test"); }
export function abortAiExtract(store: AppStore): void { abort(store, "extract"); }
export function abortAiModels(store: AppStore): void { abort(store, "models"); }
export function chartValues(geometry: Partial<GeometryInputs> | null | undefined): Record<string, string> {
  return Object.fromEntries(fields.map((key) => [key, geometry?.[key] == null ? "" : String(geometry[key])]));
}
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
export function initialAiState(): AiState {
  return {
    ...defaultAiSettings(), testing: false, testResult: null, extracting: false, extractResult: null,
    modelsLoading: false, modelsByProvider: {}, modelsResult: null,
  };
}
function persistState(ai: AiState): void {
  saveAiSettings({ activeProvider: ai.activeProvider, persistKeys: ai.persistKeys, profiles: ai.profiles });
}
function resetTransient(d: AppSnapshot, clearModels = false): void {
  Object.assign(d.ai, { testing: false, testResult: null, extracting: false, extractResult: null, modelsLoading: false, modelsResult: null });
  if (clearModels) d.ai.modelsByProvider = {};
}
async function runAi<T>(
  store: AppStore, kind: TaskKind, secret: string, start: (d: AppSnapshot) => void,
  request: (signal: AbortSignal) => Promise<T>, apply: (d: AppSnapshot, result: T) => void,
  fail: (d: AppSnapshot, message: string) => void,
): Promise<void> {
  abort(store, kind);
  const controller = new AbortController();
  controllers(store)[kind] = controller;
  const current = () => !store.runtime.disposed && running.get(store)?.[kind] === controller;
  store.update(start);
  try {
    const result = await request(controller.signal);
    if (!current()) return;
    delete controllers(store)[kind];
    store.update((d) => apply(d, result));
  } catch (error) {
    if (!current()) return;
    delete controllers(store)[kind];
    store.update((d) => fail(d, redactSecret(errorText(error), secret)));
  }
}
export function createAiCommands(store: AppStore) {
  return {
    setAiProvider(provider: AiProviderId) {
      abortAiTest(store); abortAiExtract(store); abortAiModels(store);
      store.update((d) => { d.ai.activeProvider = provider; resetTransient(d); });
      persistState(store.getSnapshot().ai);
    },
    setAiField(provider: AiProviderId, field: keyof AiProviderConfig, value: string) {
      store.update((d) => { d.ai.profiles[provider][field] = value; d.ai.testResult = null; });
      persistState(store.getSnapshot().ai);
    },
    setAiPersistKeys(persist: boolean) {
      store.update((d) => { d.ai.persistKeys = persist; });
      persistState(store.getSnapshot().ai);
    },
    clearAiKeys() {
      abortAiTest(store); abortAiExtract(store); abortAiModels(store);
      store.update((d) => {
        for (const key of Object.keys(d.ai.profiles) as AiProviderId[]) d.ai.profiles[key].apiKey = "";
        resetTransient(d, true);
      });
      persistState(store.getSnapshot().ai);
    },
    cancelAiModels() { abortAiModels(store); store.update((d) => Object.assign(d.ai, { modelsLoading: false, modelsResult: { ok: false, message: "Model fetch cancelled." } })); },
    async fetchAiModels() {
      const { ai } = store.getSnapshot(), provider = ai.activeProvider, profile = { ...ai.profiles[provider] };
      await runAi(store, "models", profile.apiKey,
        (d) => Object.assign(d.ai, { modelsLoading: true, modelsResult: null }),
        (signal) => runModelList(provider, profile, { signal }),
        (d, res) => {
          const label = AI_PROVIDERS[provider].label, count = res.models.length, noun = count === 1 ? "model" : "models";
          d.ai.modelsLoading = false; d.ai.modelsByProvider[provider] = res.models;
          d.ai.modelsResult = { ok: true, message: res.filtered
            ? `Loaded ${count} vision ${noun} from ${label}.`
            : `Loaded ${count} ${noun} from ${label} (no vision metadata matched; showing all).` };
        },
        (d, message) => Object.assign(d.ai, { modelsLoading: false, modelsResult: { ok: false, message } }));
    },
    cancelAiTest() { abortAiTest(store); store.update((d) => Object.assign(d.ai, { testing: false, testResult: { ok: false, message: "Request cancelled." } })); },
    cancelAiExtract() { abortAiExtract(store); store.update((d) => Object.assign(d.ai, { extracting: false, extractResult: { ok: false, message: "Extraction cancelled.", warnings: [] } })); },
    async extractChartImage(imageDataUrl: string, frameSize?: string) {
      const snap = store.getSnapshot();
      if (!snap.chartForm.open || !snap.chartForm.editId) return;
      const editId = snap.chartForm.editId, provider = snap.ai.activeProvider, profile = { ...snap.ai.profiles[provider] };
      await runAi(store, "extract", profile.apiKey,
        (d) => Object.assign(d.ai, { extracting: true, extractResult: null }),
        (signal) => extractChartFromImage(provider, profile, { imageDataUrl, frameSize }, { signal }),
        (d, res) => {
          if (!d.chartForm.open || d.chartForm.editId !== editId) { d.ai.extracting = false; return; }
          const noun = res.extractedCount === 1 ? "measurement" : "measurements", label = AI_PROVIDERS[res.provider].label;
          d.chartForm.values = chartValues(res.geometry);
          d.chartForm.error = "";
          if (res.frameSize && !d.chartForm.name.trim())
            d.chartForm.name = /^size\b/i.test(res.frameSize) ? res.frameSize : `Size ${res.frameSize}`;
          d.ai.extracting = false;
          d.ai.extractResult = {
            ok: true, message: `Extracted ${res.extractedCount} ${noun} via ${label} (${res.model}). Review and save.`,
            warnings: res.warnings,
          };
        },
        (d, message) => Object.assign(d.ai, { extracting: false, extractResult: { ok: false, message, warnings: [] } }));
    },
    async testAiConnection() {
      const { ai } = store.getSnapshot(), provider = ai.activeProvider, profile = { ...ai.profiles[provider] };
      await runAi(store, "test", profile.apiKey,
        (d) => Object.assign(d.ai, { testing: true, testResult: null }),
        (signal) => runConnectionTest(provider, profile, { signal }),
        (d, res) => Object.assign(d.ai, { testing: false, testResult: { ok: true, message: res.message } }),
        (d, message) => Object.assign(d.ai, { testing: false, testResult: { ok: false, message } }));
    },
  };
}
