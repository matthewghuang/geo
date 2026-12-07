import { useEffect, useRef, useState } from "react";
import { AI_PROVIDERS } from "../ai/providers";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import type { StoreProps } from "./shared";

const MAX_DIRECT_BYTES = 2 * 1024 * 1024;
const MAX_DIMENSION = 2048;

function isImageFile(file: File): boolean {
  if (file.type) return file.type.startsWith("image/");
  return /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name);
}

function pastedImageName(file: File): string {
  if (file.name && file.name.trim()) return file.name;
  const sub = file.type.split("/")[1]?.toLowerCase() ?? "png";
  const ext = sub === "jpeg" ? "jpg" : sub.replace(/[^a-z0-9]/g, "") || "png";
  return `pasted-chart.${ext}`;
}

function extractClipboardImage(data: DataTransfer | null): File | null {
  if (!data) return null;
  if (data.items) {
    for (const item of Array.from(data.items)) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) return file;
      }
    }
  }
  if (data.files) {
    for (const file of Array.from(data.files)) {
      if (isImageFile(file)) return file;
    }
  }
  return null;
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the selected image."));
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Could not read the selected image."));
    };
    reader.readAsDataURL(blob);
  });
}

async function prepareImageDataUrl(file: File): Promise<string> {
  if (!isImageFile(file)) {
    throw new Error("Select an image file (PNG, JPEG, or WebP).");
  }
  if (
    file.size > MAX_DIRECT_BYTES &&
    typeof createImageBitmap === "function" &&
    typeof document !== "undefined"
  ) {
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(
        1,
        MAX_DIMENSION / Math.max(bitmap.width, bitmap.height),
      );
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0, width, height);
        return canvas.toDataURL("image/jpeg", 0.9);
      }
    } finally {
      bitmap.close();
    }
  }
  return readAsDataUrl(file);
}

export function ChartAiImport({ store, snapshot }: StoreProps) {
  const { ai, chartForm } = snapshot;
  const spec = AI_PROVIDERS[ai.activeProvider];
  const profile = ai.profiles[ai.activeProvider];
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const loadGenRef = useRef(0);
  const [image, setImage] = useState<{ name: string; dataUrl: string } | null>(
    null,
  );
  const [frameSize, setFrameSize] = useState("");
  const [fileError, setFileError] = useState("");

  useEffect(() => {
    loadGenRef.current++;
    setImage(null);
    setFrameSize("");
    setFileError("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, [chartForm.editId]);

  function clearImage() {
    loadGenRef.current++;
    setImage(null);
    setFileError("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function handleFile(file: File, displayName?: string) {
    const gen = ++loadGenRef.current;
    setFileError("");
    try {
      const dataUrl = await prepareImageDataUrl(file);
      if (loadGenRef.current !== gen) return;
      setImage({ name: displayName ?? file.name, dataUrl });
    } catch (error) {
      if (loadGenRef.current !== gen) return;
      setImage(null);
      setFileError(error instanceof Error ? error.message : String(error));
    }
  }

  useEffect(() => {
    if (!chartForm.open) return;
    const onPaste = (event: ClipboardEvent) => {
      const file = extractClipboardImage(event.clipboardData);
      if (!file) return;
      event.preventDefault();
      if (detailsRef.current) detailsRef.current.open = true;
      if (fileInputRef.current) fileInputRef.current.value = "";
      void handleFile(file, pastedImageName(file));
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [chartForm.open]);

  const statusMessage = fileError || ai.extractResult?.message || "";
  const statusClass = fileError
    ? "ai-status-err"
    : ai.extractResult
      ? ai.extractResult.ok
        ? "ai-status-ok"
        : "ai-status-err"
      : undefined;
  const warnings = !fileError ? (ai.extractResult?.warnings ?? []) : [];

  return (
    <details
      ref={detailsRef}
      className="ai-settings ai-import"
      data-ai-settings="true"
    >
      <summary>Import from chart image (AI)</summary>
      <div className="ai-settings-body">
        <div>
          <Label htmlFor="aiChartImage">Geometry chart image</Label>
          <Input
            id="aiChartImage"
            name="aiChartImage"
            type="file"
            accept="image/*"
            ref={fileInputRef}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (!file) {
                clearImage();
                return;
              }
              void handleFile(file);
            }}
          />
          <small>
            Upload or paste (Cmd/Ctrl+V) a geometry chart screenshot. Extraction
            fills the form draft for review and never saves automatically.
          </small>
        </div>

        {image && (
          <div className="ai-chart-preview-wrap">
            <img
              className="ai-chart-preview"
              src={image.dataUrl}
              alt="Selected geometry chart"
            />
            <div className="ai-chart-preview-meta">
              <span>{image.name}</span>
              <Button
                variant="ghost"
                size="sm"
                disabled={ai.extracting}
                onClick={clearImage}
              >
                Remove
              </Button>
            </div>
          </div>
        )}

        <div>
          <Label htmlFor="aiFrameSize">Frame size (optional)</Label>
          <Input
            id="aiFrameSize"
            name="aiFrameSize"
            type="text"
            maxLength={40}
            placeholder="e.g. 54, M, L"
            value={frameSize}
            onChange={(event) => setFrameSize(event.currentTarget.value)}
          />
        </div>

        {!profile.apiKey.trim() && (
          <small>
            Configure an API key for {spec.label} in AI provider &amp; API keys
            above.
          </small>
        )}

        <div className="ai-actions">
          <Button
            id="btnExtractAi"
            variant="outline"
            size="sm"
            disabled={ai.extracting || !image}
            onClick={() => {
              if (!image) return;
              void store.commands.extractChartImage(image.dataUrl, frameSize);
            }}
          >
            {ai.extracting ? "Extracting..." : "Extract measurements"}
          </Button>
          {ai.extracting && (
            <Button
              id="btnCancelAiExtract"
              variant="ghost"
              size="sm"
              onClick={store.commands.cancelAiExtract}
            >
              Cancel
            </Button>
          )}
        </div>

        <p id="aiExtractStatus" role="status" className={statusClass}>
          {statusMessage}
        </p>

        {warnings.length > 0 && (
          <ul className="ai-extract-warnings">
            {warnings.map((warning, index) => (
              <li key={index}>{warning}</li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}
