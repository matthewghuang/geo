import {
  listAiModels as runModelList,
  testAiConnection as runConnectionTest,
  type AiModelOption,
} from "../ai/client";
import { extractChartFromImage } from "../ai/extract";
import {
  AI_PROVIDERS,
  redactSecret,
  type AiProviderConfig,
  type AiProviderId,
} from "../ai/providers";
import { fields } from "../domain/chart-geometry";
import {
  defaultAiSettings,
  saveAiSettings,
  type AiPersistedState,
} from "../persistence/ai";
import type { AppStore } from "./store";

export interface AiExtractResult {
  ok: boolean;
  message: string;
  warnings: string[];
}

export interface AiState extends AiPersistedState {
  testing: boolean;
  testResult: { ok: boolean; message: string } | null;
  extracting: boolean;
  extractResult: AiExtractResult | null;
  modelsLoading: boolean;
  modelsByProvider: Partial<Record<AiProviderId, AiModelOption[]>>;
  modelsResult: { ok: boolean; message: string } | null;
}

const activeControllers = new WeakMap<AppStore, AbortController>();
const activeExtractControllers = new WeakMap<AppStore, AbortController>();
const activeModelControllers = new WeakMap<AppStore, AbortController>();

export function initialAiState(): AiState {
  return {
    ...defaultAiSettings(),
    testing: false,
    testResult: null,
    extracting: false,
    extractResult: null,
    modelsLoading: false,
    modelsByProvider: {},
    modelsResult: null,
  };
}

export function abortAiTest(store: AppStore): void {
  const controller = activeControllers.get(store);
  if (controller) {
    activeControllers.delete(store);
    controller.abort();
  }
}

export function abortAiExtract(store: AppStore): void {
  const controller = activeExtractControllers.get(store);
  if (controller) {
    activeExtractControllers.delete(store);
    controller.abort();
  }
}

export function abortAiModels(store: AppStore): void {
  const controller = activeModelControllers.get(store);
  if (controller) {
    activeModelControllers.delete(store);
    controller.abort();
  }
}

function persistState(ai: AiState): void {
  saveAiSettings({
    activeProvider: ai.activeProvider,
    persistKeys: ai.persistKeys,
    profiles: ai.profiles,
  });
}

export function createAiCommands(store: AppStore) {
  return {
    setAiProvider(provider: AiProviderId) {
      abortAiTest(store);
      abortAiExtract(store);
      abortAiModels(store);
      store.update((draft) => {
        draft.ai.activeProvider = provider;
        draft.ai.testing = false;
        draft.ai.testResult = null;
        draft.ai.extracting = false;
        draft.ai.extractResult = null;
        draft.ai.modelsLoading = false;
        draft.ai.modelsResult = null;
      });
      persistState(store.getSnapshot().ai);
    },
    setAiField(
      provider: AiProviderId,
      field: keyof AiProviderConfig,
      value: string,
    ) {
      store.update((draft) => {
        draft.ai.profiles[provider][field] = value;
        draft.ai.testResult = null;
      });
      persistState(store.getSnapshot().ai);
    },
    setAiPersistKeys(persist: boolean) {
      store.update((draft) => {
        draft.ai.persistKeys = persist;
      });
      persistState(store.getSnapshot().ai);
    },
    clearAiKeys() {
      abortAiTest(store);
      abortAiExtract(store);
      abortAiModels(store);
      store.update((draft) => {
        for (const key of Object.keys(draft.ai.profiles) as AiProviderId[]) {
          draft.ai.profiles[key].apiKey = "";
        }
        draft.ai.testing = false;
        draft.ai.testResult = null;
        draft.ai.extracting = false;
        draft.ai.extractResult = null;
        draft.ai.modelsLoading = false;
        draft.ai.modelsByProvider = {};
        draft.ai.modelsResult = null;
      });
      persistState(store.getSnapshot().ai);
    },
    cancelAiModels() {
      abortAiModels(store);
      store.update((draft) => {
        draft.ai.modelsLoading = false;
        draft.ai.modelsResult = { ok: false, message: "Model fetch cancelled." };
      });
    },
    async fetchAiModels() {
      const snap = store.getSnapshot();
      const provider = snap.ai.activeProvider;
      const profile = { ...snap.ai.profiles[provider] };
      abortAiModels(store);
      const controller = new AbortController();
      activeModelControllers.set(store, controller);
      store.update((draft) => {
        draft.ai.modelsLoading = true;
        draft.ai.modelsResult = null;
      });
      try {
        const res = await runModelList(provider, profile, {
          signal: controller.signal,
        });
        if (
          store.runtime.disposed ||
          activeModelControllers.get(store) !== controller
        )
          return;
        activeModelControllers.delete(store);
        const label = AI_PROVIDERS[provider].label;
        const count = res.models.length;
        const noun = count === 1 ? "model" : "models";
        const message = res.filtered
          ? `Loaded ${count} vision ${noun} from ${label}.`
          : `Loaded ${count} ${noun} from ${label} (no vision metadata matched; showing all).`;
        store.update((draft) => {
          draft.ai.modelsLoading = false;
          draft.ai.modelsByProvider[provider] = res.models;
          draft.ai.modelsResult = { ok: true, message };
        });
      } catch (error) {
        if (
          store.runtime.disposed ||
          activeModelControllers.get(store) !== controller
        )
          return;
        activeModelControllers.delete(store);
        const raw = error instanceof Error ? error.message : String(error);
        const message = redactSecret(raw, profile.apiKey);
        store.update((draft) => {
          draft.ai.modelsLoading = false;
          draft.ai.modelsResult = { ok: false, message };
        });
      }
    },
    cancelAiTest() {
      abortAiTest(store);
      store.update((draft) => {
        draft.ai.testing = false;
        draft.ai.testResult = { ok: false, message: "Request cancelled." };
      });
    },
    cancelAiExtract() {
      abortAiExtract(store);
      store.update((draft) => {
        draft.ai.extracting = false;
        draft.ai.extractResult = {
          ok: false,
          message: "Extraction cancelled.",
          warnings: [],
        };
      });
    },
    async extractChartImage(imageDataUrl: string, frameSize?: string) {
      const snap = store.getSnapshot();
      if (!snap.chartForm.open || !snap.chartForm.editId) return;
      const editId = snap.chartForm.editId;
      const provider = snap.ai.activeProvider;
      const profile = { ...snap.ai.profiles[provider] };
      abortAiExtract(store);
      const controller = new AbortController();
      activeExtractControllers.set(store, controller);
      store.update((draft) => {
        draft.ai.extracting = true;
        draft.ai.extractResult = null;
      });
      try {
        const res = await extractChartFromImage(
          provider,
          profile,
          { imageDataUrl, frameSize },
          { signal: controller.signal },
        );
        if (
          store.runtime.disposed ||
          activeExtractControllers.get(store) !== controller
        )
          return;
        activeExtractControllers.delete(store);
        const current = store.getSnapshot();
        if (!current.chartForm.open || current.chartForm.editId !== editId) {
          store.update((draft) => {
            draft.ai.extracting = false;
          });
          return;
        }
        const noun =
          res.extractedCount === 1 ? "measurement" : "measurements";
        const label = AI_PROVIDERS[res.provider].label;
        store.update((draft) => {
          draft.chartForm.values = Object.fromEntries(
            fields.map((key) => [
              key,
              res.geometry[key] == null ? "" : String(res.geometry[key]),
            ]),
          );
          draft.chartForm.error = "";
          if (res.frameSize && !draft.chartForm.name.trim()) {
            draft.chartForm.name = /^size\b/i.test(res.frameSize)
              ? res.frameSize
              : `Size ${res.frameSize}`;
          }
          draft.ai.extracting = false;
          draft.ai.extractResult = {
            ok: true,
            message: `Extracted ${res.extractedCount} ${noun} via ${label} (${res.model}). Review and save.`,
            warnings: res.warnings,
          };
        });
      } catch (error) {
        if (
          store.runtime.disposed ||
          activeExtractControllers.get(store) !== controller
        )
          return;
        activeExtractControllers.delete(store);
        const raw =
          error instanceof Error ? error.message : String(error);
        const message = redactSecret(raw, profile.apiKey);
        store.update((draft) => {
          draft.ai.extracting = false;
          draft.ai.extractResult = { ok: false, message, warnings: [] };
        });
      }
    },
    async testAiConnection() {
      const snap = store.getSnapshot();
      const provider = snap.ai.activeProvider;
      const profile = { ...snap.ai.profiles[provider] };
      abortAiTest(store);
      const controller = new AbortController();
      activeControllers.set(store, controller);
      store.update((draft) => {
        draft.ai.testing = true;
        draft.ai.testResult = null;
      });
      try {
        const res = await runConnectionTest(provider, profile, {
          signal: controller.signal,
        });
        if (
          store.runtime.disposed ||
          activeControllers.get(store) !== controller
        )
          return;
        activeControllers.delete(store);
        store.update((draft) => {
          draft.ai.testing = false;
          draft.ai.testResult = { ok: true, message: res.message };
        });
      } catch (error) {
        if (
          store.runtime.disposed ||
          activeControllers.get(store) !== controller
        )
          return;
        activeControllers.delete(store);
        const raw =
          error instanceof Error ? error.message : String(error);
        const message = redactSecret(raw, profile.apiKey);
        store.update((draft) => {
          draft.ai.testing = false;
          draft.ai.testResult = { ok: false, message };
        });
      }
    },
  };
}
