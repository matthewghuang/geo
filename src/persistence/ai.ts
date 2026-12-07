import { AI_PROVIDERS, AI_PROVIDER_IDS, createDefaultProfiles, isAiProviderId, type AiProviderConfig, type AiProviderId, type AiProviderSpec } from "../ai/providers";
export const AI_STORAGE_KEY = "esta.ai.v1";
export interface AiPersistedState { activeProvider: AiProviderId; persistKeys: boolean; profiles: Record<AiProviderId, AiProviderConfig> }
type StorageReader = Pick<Storage, "getItem">;
type StorageWriter = Pick<Storage, "setItem">;
function defaultStorage(): Storage | null {
  try { return typeof localStorage !== "undefined" ? localStorage : null; } catch { return null; }
}
export function defaultAiSettings(): AiPersistedState {
  return { activeProvider: "opencode-zen", persistKeys: false, profiles: createDefaultProfiles() };
}
function legacyOpenCodeTarget(entry: Record<string, unknown>): AiProviderId {
  return typeof entry.baseUrl === "string" && /\/zen\/go(?:\/|$)/i.test(entry.baseUrl) ? "opencode-go" : "opencode-zen";
}
function readProfile(entry: Record<string, unknown>, spec: AiProviderSpec, persistKeys: boolean): AiProviderConfig {
  return {
    apiKey: persistKeys && typeof entry.apiKey === "string" ? entry.apiKey : "",
    model: typeof entry.model === "string" && entry.model.trim() ? entry.model : spec.defaultModel,
    baseUrl: typeof entry.baseUrl === "string" && entry.baseUrl.trim() ? entry.baseUrl : spec.defaultBaseUrl,
  };
}
export function loadAiSettings(storage: StorageReader | null = defaultStorage()): AiPersistedState {
  const defaults = defaultAiSettings();
  if (!storage) return defaults;
  try {
    const raw = storage.getItem(AI_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed: unknown = JSON.parse(raw);
    const root = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
    if (!root) return defaults;
    const persistKeys = root.persistKeys === true;
    const stored = root.profiles && typeof root.profiles === "object" && !Array.isArray(root.profiles)
      ? (root.profiles as Record<string, unknown>) : {};
    const entryOf = (id: string) => {
      const entry = stored[id];
      return entry && typeof entry === "object" && !Array.isArray(entry) ? (entry as Record<string, unknown>) : null;
    };
    const profiles = createDefaultProfiles();
    for (const id of AI_PROVIDER_IDS) {
      const entry = entryOf(id);
      if (entry) profiles[id] = readProfile(entry, AI_PROVIDERS[id], persistKeys);
    }
    let activeProvider = isAiProviderId(root.activeProvider) ? root.activeProvider : defaults.activeProvider;
    const legacy = entryOf("opencode");
    if (legacy) {
      const target = legacyOpenCodeTarget(legacy);
      if (!stored[target]) profiles[target] = readProfile(legacy, AI_PROVIDERS[target], persistKeys);
      if (root.activeProvider === "opencode") activeProvider = target;
    } else if (root.activeProvider === "opencode") activeProvider = "opencode-zen";
    return { activeProvider, persistKeys, profiles };
  } catch { return defaults; }
}
export function saveAiSettings(state: AiPersistedState, storage: StorageWriter | null = defaultStorage()): void {
  if (!storage) return;
  try {
    const profiles = Object.fromEntries(AI_PROVIDER_IDS.map((id) => [id, {
      apiKey: state.persistKeys ? state.profiles[id].apiKey : "",
      model: state.profiles[id].model,
      baseUrl: state.profiles[id].baseUrl,
    }])) as Record<AiProviderId, AiProviderConfig>;
    storage.setItem(AI_STORAGE_KEY, JSON.stringify({ v: 1, activeProvider: state.activeProvider, persistKeys: state.persistKeys, profiles }));
  } catch { /* Storage unavailable in restricted browsing modes. */ }
}
