import type { BikeScene } from "../domain/types";
import { storedScene } from "./tabs";

/**
 * eSTA bundle format (extension `.esta`): a single file that carries both
 * the measurement scene and the original photo bytes, so a bike can be
 * restored anywhere without re-finding the source image.
 *
 * Layout (all integers little-endian):
 *   bytes 0-3   magic "ESTA"
 *   byte  4     format version (1)
 *   bytes 5-8   manifest length N (u32)
 *   bytes 9-12  image length M (u32, 0 = scene-only bundle)
 *   bytes 13..  manifest JSON (N bytes, UTF-8)
 *   then        raw image bytes (M bytes, exactly the source file bytes)
 */
export const BUNDLE_EXTENSION = ".esta";
export const BUNDLE_MIME = "application/x-esta";
const MAGIC = "ESTA";
const VERSION = 1;
const HEADER = 13;

export interface BundlePhotoMeta { name: string; type: string; width: number; height: number }
export interface BundlePhoto extends BundlePhotoMeta { data: ArrayBuffer }
export interface Bundle {
  tabName: string; scene: BikeScene; photo: BundlePhoto | null; exportedAt: number;
}

interface Manifest {
  format: "esta-bundle"; version: 1; exportedAt: number; tabName: string;
  scene: unknown; photo: BundlePhotoMeta | null;
}

const magicAt = (bytes: Uint8Array): boolean =>
  bytes.length >= 4 && MAGIC.split("").every((ch, i) => bytes[i] === ch.charCodeAt(0));

export function isBundleBytes(data: ArrayBuffer | Uint8Array): boolean {
  return magicAt(data instanceof Uint8Array ? data : new Uint8Array(data));
}

export function encodeBundle(input: {
  tabName: string; scene: BikeScene; photo: BundlePhoto | null; exportedAt?: number;
}): ArrayBuffer {
  if (input.photo && input.photo.data.byteLength === 0)
    throw new Error("bundle image bytes required when photo metadata is present");
  const manifest: Manifest = {
    format: "esta-bundle", version: VERSION,
    exportedAt: input.exportedAt ?? Date.now(),
    tabName: input.tabName, scene: input.scene,
    photo: input.photo
      ? { name: input.photo.name, type: input.photo.type, width: input.photo.width, height: input.photo.height }
      : null,
  };
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
  const imageBytes = input.photo ? new Uint8Array(input.photo.data) : new Uint8Array(0);
  const out = new Uint8Array(HEADER + manifestBytes.length + imageBytes.length);
  const view = new DataView(out.buffer);
  out.set([...MAGIC].map((ch) => ch.charCodeAt(0)), 0);
  out[4] = VERSION;
  view.setUint32(5, manifestBytes.length, true);
  view.setUint32(9, imageBytes.length, true);
  out.set(manifestBytes, HEADER);
  out.set(imageBytes, HEADER + manifestBytes.length);
  return out.buffer;
}

export function decodeBundle(data: ArrayBuffer | Uint8Array): Bundle | null {
  try {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    if (bytes.length < HEADER || !magicAt(bytes) || bytes[4] !== VERSION) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const manifestLength = view.getUint32(5, true);
    const imageLength = view.getUint32(9, true);
    if (manifestLength === 0 || HEADER + manifestLength + imageLength !== bytes.length) return null;
    const manifest = JSON.parse(
      new TextDecoder().decode(bytes.subarray(HEADER, HEADER + manifestLength))) as Partial<Manifest>;
    if (manifest.format !== "esta-bundle" || manifest.version !== VERSION) return null;
    const scene = storedScene(manifest.scene);
    if (!scene) return null;
    let photo: BundlePhoto | null = null;
    if (manifest.photo != null) {
      const meta = manifest.photo;
      if (typeof meta.name !== "string" || typeof meta.type !== "string" ||
        !Number.isFinite(meta.width) || !Number.isFinite(meta.height) || imageLength === 0) return null;
      const image = bytes.slice(HEADER + manifestLength);
      photo = { name: meta.name, type: meta.type, width: meta.width, height: meta.height,
        data: image.buffer.slice(image.byteOffset, image.byteOffset + image.byteLength) };
    } else if (imageLength !== 0) return null;
    return {
      tabName: typeof manifest.tabName === "string" && manifest.tabName ? manifest.tabName : "Bike",
      scene, photo,
      exportedAt: Number.isFinite(manifest.exportedAt) ? Number(manifest.exportedAt) : 0,
    };
  } catch { return null; }
}
