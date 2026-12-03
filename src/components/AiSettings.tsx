import { useState } from "react";
import {
  AI_PROVIDERS,
  AI_PROVIDER_IDS,
  type AiProviderId,
} from "../ai/providers";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { NativeSelect, NativeSelectOption } from "./ui/native-select";
import type { StoreProps } from "./shared";

export function AiSettings({ store, snapshot }: StoreProps) {
  const [showKey, setShowKey] = useState(false);
  const { ai } = snapshot;
  const spec = AI_PROVIDERS[ai.activeProvider];
  const profile = ai.profiles[ai.activeProvider];

  return (
    <details className="ai-settings" data-ai-settings="true">
      <summary>AI provider &amp; API keys</summary>
      <div className="ai-settings-body">
        <div>
          <Label htmlFor="aiProvider">Provider</Label>
          <NativeSelect
            id="aiProvider"
            value={ai.activeProvider}
            onChange={(event) =>
              store.commands.setAiProvider(
                event.currentTarget.value as AiProviderId,
              )
            }
          >
            {AI_PROVIDER_IDS.map((id) => (
              <NativeSelectOption key={id} value={id}>
                {AI_PROVIDERS[id].label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>

        <div>
          <Label htmlFor="aiApiKey">{spec.label} API key</Label>
          <div className="ai-key-row">
            <Input
              id="aiApiKey"
              name="aiApiKey"
              type={showKey ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              placeholder={spec.keyPlaceholder}
              value={profile.apiKey}
              onChange={(event) =>
                store.commands.setAiField(
                  ai.activeProvider,
                  "apiKey",
                  event.currentTarget.value,
                )
              }
            />
            <Button
              variant="outline"
              size="sm"
              aria-pressed={showKey}
              onClick={() => setShowKey((visible) => !visible)}
            >
              {showKey ? "Hide" : "Show"}
            </Button>
          </div>
        </div>

        <div>
          <Label htmlFor="aiModel">Model</Label>
          <Input
            id="aiModel"
            name="aiModel"
            type="text"
            spellCheck={false}
            placeholder={spec.defaultModel}
            value={profile.model}
            onChange={(event) =>
              store.commands.setAiField(
                ai.activeProvider,
                "model",
                event.currentTarget.value,
              )
            }
          />
        </div>

        <div>
          <Label htmlFor="aiBaseUrl">Endpoint URL</Label>
          <Input
            id="aiBaseUrl"
            name="aiBaseUrl"
            type="url"
            spellCheck={false}
            placeholder={spec.defaultBaseUrl}
            value={profile.baseUrl}
            onChange={(event) =>
              store.commands.setAiField(
                ai.activeProvider,
                "baseUrl",
                event.currentTarget.value,
              )
            }
          />
          <small>{spec.helpNote}</small>
        </div>

        <div className="ai-persist-row">
          <Checkbox
            id="aiPersistKeys"
            checked={ai.persistKeys}
            onCheckedChange={(checked) =>
              store.commands.setAiPersistKeys(checked === true)
            }
          />
          <Label htmlFor="aiPersistKeys">
            Remember API keys in this browser
          </Label>
        </div>
        <small>
          Off by default (session memory only). Stored keys stay in this browser
          and are never included in bike exports.
        </small>

        <div className="ai-actions">
          <Button
            id="btnTestAi"
            variant="outline"
            size="sm"
            disabled={ai.testing}
            onClick={() => void store.commands.testAiConnection()}
          >
            {ai.testing ? "Testing..." : "Test connection"}
          </Button>
          {ai.testing && (
            <Button
              id="btnCancelAiTest"
              variant="ghost"
              size="sm"
              onClick={store.commands.cancelAiTest}
            >
              Cancel
            </Button>
          )}
          <Button
            id="btnClearAiKeys"
            variant="ghost"
            size="sm"
            onClick={store.commands.clearAiKeys}
          >
            Clear keys
          </Button>
        </div>

        <p
          id="aiTestStatus"
          role="status"
          className={
            ai.testResult
              ? ai.testResult.ok
                ? "ai-status-ok"
                : "ai-status-err"
              : undefined
          }
        >
          {ai.testResult?.message ?? ""}
        </p>
      </div>
    </details>
  );
}
