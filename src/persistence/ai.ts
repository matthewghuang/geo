import {
  AI_PROVIDERS,
  AI_PROVIDER_IDS,
  createDefaultProfiles,
  isAiProviderId,
  type AiProviderConfig,
  type AiProviderId,
} from "../ai/providers";

export const AI_STORAGE_KEY = "esta.ai.v1";

export interface AiPersistedState {
  activeProvider: AiProviderId;
  persistKeys: boolean;
  profiles: Record<AiProviderId, AiProviderConfig>;
}

type StorageReader = Pick<Storage, "getItem">;
type StorageWriter = Pick<Storage, "setItem">;
type StorageRemover = Pick<Storage, "removeItem">;

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function defaultAiSettings(): AiPersistedState {
  return {
    activeProvider: "opencode-zen",
    persistKeys: false,
    profiles: createDefaultProfiles(),
  };
}

function legacyOpenCodeTarget(entry: unknown): AiProviderId {
  if (entry && typeof entry === "object" && !Array.isArray(entry)) {
    const baseUrl = (entry as Record<string, unknown>).baseUrl;
    if (typeof baseUrl === "string" && /\/zen\/go(?:\/|$)/i.test(baseUrl))
      return "opencode-go";
  }
  return "opencode-zen";
}

function readProfile(
  entry: unknown,
  spec: { defaultModel: string; defaultBaseUrl: string },
  persistKeys: boolean,
): AiProviderConfig {
  const obj = entry as Record<string, unknown>;
  return {
    apiKey: persistKeys && typeof obj.apiKey === "string" ? obj.apiKey : "",
    model:
      typeof obj.model === "string" && obj.model.trim()
        ? obj.model
        : spec.defaultModel,
    baseUrl:
      typeof obj.baseUrl === "string" && obj.baseUrl.trim()
        ? obj.baseUrl
        : spec.defaultBaseUrl,
  };
}

export function loadAiSettings(
  storage: StorageReader | null = defaultStorage(),
): AiPersistedState {
  const defaults = defaultAiSettings();
  if (!storage) return defaults;
  try {
    const raw = storage.getItem(AI_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return defaults;
    const root = parsed as Record<string, unknown>;
    const persistKeys = root.persistKeys === true;
    const storedProfiles =
      root.profiles &&
      typeof root.profiles === "object" &&
      !Array.isArray(root.profiles)
        ? (root.profiles as Record<string, unknown>)
        : {};
    const profiles = createDefaultProfiles();
    for (const id of AI_PROVIDER_IDS) {
      const entry = storedProfiles[id];
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      profiles[id] = readProfile(entry, AI_PROVIDERS[id], persistKeys);
    }
    const legacyEntry = storedProfiles.opencode;
    let activeProvider = isAiProviderId(root.activeProvider)
      ? root.activeProvider
      : defaults.activeProvider;
    if (
      legacyEntry &&
      typeof legacyEntry === "object" &&
      !Array.isArray(legacyEntry)
    ) {
      const target = legacyOpenCodeTarget(legacyEntry);
      if (!storedProfiles[target]) {
        profiles[target] = readProfile(
          legacyEntry,
          AI_PROVIDERS[target],
          persistKeys,
        );
      }
      if (root.activeProvider === "opencode") activeProvider = target;
    } else if (root.activeProvider === "opencode") {
      activeProvider = "opencode-zen";
    }
    return { activeProvider, persistKeys, profiles };
  } catch {
    return defaults;
  }
}

export function saveAiSettings(
  state: AiPersistedState,
  storage: StorageWriter | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    const profiles = createDefaultProfiles();
    for (const id of AI_PROVIDER_IDS) {
      const src = state.profiles[id];
      profiles[id] = {
        apiKey: state.persistKeys ? src.apiKey : "",
        model: src.model,
        baseUrl: src.baseUrl,
      };
    }
    storage.setItem(
      AI_STORAGE_KEY,
      JSON.stringify({
        v: 1,
        activeProvider: state.activeProvider,
        persistKeys: state.persistKeys,
        profiles,
      }),
    );
  } catch {
    /* Storage unavailable in restricted browsing modes. */
  }
}

export function clearAiStorage(
  storage: StorageRemover | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.removeItem(AI_STORAGE_KEY);
  } catch {
    /* Ignore storage errors. */
  }
}
