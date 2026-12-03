import { testAiConnection as runConnectionTest } from "../ai/client";
import {
  redactSecret,
  type AiProviderConfig,
  type AiProviderId,
} from "../ai/providers";
import {
  defaultAiSettings,
  saveAiSettings,
  type AiPersistedState,
} from "../persistence/ai";
import type { AppStore } from "./store";

export interface AiState extends AiPersistedState {
  testing: boolean;
  testResult: { ok: boolean; message: string } | null;
}

const activeControllers = new WeakMap<AppStore, AbortController>();

export function initialAiState(): AiState {
  return {
    ...defaultAiSettings(),
    testing: false,
    testResult: null,
  };
}

export function abortAiTest(store: AppStore): void {
  const controller = activeControllers.get(store);
  if (controller) {
    activeControllers.delete(store);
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
      store.update((draft) => {
        draft.ai.activeProvider = provider;
        draft.ai.testing = false;
        draft.ai.testResult = null;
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
      store.update((draft) => {
        for (const key of Object.keys(draft.ai.profiles) as AiProviderId[]) {
          draft.ai.profiles[key].apiKey = "";
        }
        draft.ai.testing = false;
        draft.ai.testResult = null;
      });
      persistState(store.getSnapshot().ai);
    },
    cancelAiTest() {
      abortAiTest(store);
      store.update((draft) => {
        draft.ai.testing = false;
        draft.ai.testResult = { ok: false, message: "Request cancelled." };
      });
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
