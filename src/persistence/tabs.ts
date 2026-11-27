import type {
  BikeScene,
  CompareSettings,
  PhotoRecord,
  TabRecord,
} from "../domain/types";
import { normalizePhotoScene } from "../domain/scenes";
import { build } from "../domain/chart-geometry";
export const DB_NAME = "esta-photo-tool",
  DB_VERSION = 1,
  DB_STORE = "tabs";
export const LS_INDEX = "esta.tabs.index.v1",
  LS_SCENE = "esta.tabs.scene.",
  LS_COMPARE = "esta.tabs.compare.v1";
function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
}
function parse(text: string | null): unknown {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}
export function storedScene(value: unknown): BikeScene | null {
  const data = object(value);
  if (!data) return null;
  try {
    if (
      data.source === "geometry-chart" &&
      data.tool === "esta-photo-tool" &&
      data.version === 7
    ) {
      const scene = build(data.geometry);
      if (typeof data.name === "string") scene.name = data.name;
      return scene;
    }
    const result = normalizePhotoScene(value, {
      hasPhoto: false,
      allowNoPhoto: true,
      photoName: typeof data.photoName === "string" ? data.photoName : "",
      rotationDeg: Number(data.imageRotationDeg) || 0,
      wheelbaseMm: 1000,
    });
    return result.ok ? result.scene : null;
  } catch {
    return null;
  }
}
export function newTab(name: string): TabRecord {
  const now = Date.now();
  return {
    id:
      "tab-" + now.toString(36) + "-" + Math.random().toString(36).slice(2, 8),
    name,
    createdAt: now,
    updatedAt: now,
    scene: null,
    photo: null,
    pendingScene: null,
  };
}
export function loadMirror(): {
  tabs: TabRecord[];
  activeId: string | null;
  compare: CompareSettings;
} {
  const tabs: TabRecord[] = [];
  let activeId: string | null = null;
  const compare: CompareSettings = {
    included: null,
    reference: null,
    overlay: false,
    opacity: 0.5,
    alignMode: "axle",
  };
  try {
    const index = object(parse(localStorage.getItem(LS_INDEX)));
    if (index && Array.isArray(index.tabs)) {
      for (const value of index.tabs) {
        const item = object(value);
        if (!item || !item.id) continue;
        const id = String(item.id);
        if (tabs.some((t) => t.id === id)) continue;
        tabs.push({
          id,
          name: String(item.name || "Bike"),
          createdAt:
            Number(item.createdAt) || Number(item.updatedAt) || Date.now(),
          updatedAt: Number(item.updatedAt) || Date.now(),
          scene: storedScene(parse(localStorage.getItem(LS_SCENE + id))),
          photo: null,
          pendingScene: null,
        });
      }
      activeId = typeof index.activeId === "string" ? index.activeId : null;
    }
    const cmp = object(parse(localStorage.getItem(LS_COMPARE)));
    if (cmp) {
      compare.included = Array.isArray(cmp.included)
        ? cmp.included.filter((id): id is string => typeof id === "string")
        : null;
      compare.reference =
        typeof cmp.reference === "string" ? cmp.reference : null;
      compare.overlay = !!cmp.overlay;
      const opacity = Number(cmp.opacity);
      if (Number.isFinite(opacity))
        compare.opacity = Math.max(0, Math.min(1, opacity));
    }
  } catch {
    /* Privacy mode must leave the in-memory editor usable. */
  }
  if (!tabs.length) tabs.push(newTab("Bike 1"));
  if (!tabs.some((t) => t.id === activeId)) activeId = tabs[0].id;
  return { tabs, activeId, compare };
}
export interface Persistence {
  mirror(tabs: TabRecord[], activeId: string | null): void;
  save(
    tabs: TabRecord[],
    activeId: string | null,
  ): Promise<{
    failures: { tab: TabRecord; error: Error }[];
    available: boolean;
  }>;
  hydrate(): Promise<{ rows: TabRecord[]; available: boolean }>;
  remove(id: string): void;
  compare(settings: CompareSettings): void;
  close(): void;
  wipe(): Promise<boolean>;
  readonly suppressed: boolean;
}
function errorOf(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
function photoRecord(value: unknown): PhotoRecord | null {
  const p = object(value);
  if (!p) return null;
  return {
    blob: p.blob instanceof Blob ? p.blob : null,
    type: typeof p.type === "string" ? p.type : "",
    name: typeof p.name === "string" ? p.name : "",
    width: Number(p.width) || 0,
    height: Number(p.height) || 0,
  };
}
export function createPersistence(): Persistence {
  let db: IDBDatabase | null = null,
    opening: Promise<IDBDatabase | null> | null = null,
    suppressed = false,
    generation = 0;
  function open(): Promise<IDBDatabase | null> {
    if (suppressed) return Promise.resolve(null);
    if (db) return Promise.resolve(db);
    if (opening) return opening;
    const gen = generation;
    opening = new Promise((resolve) => {
      let settled = false;
      const finish = (value: IDBDatabase | null) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      try {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const opened = request.result;
          if (!opened.objectStoreNames.contains(DB_STORE))
            opened.createObjectStore(DB_STORE, { keyPath: "id" });
        };
        request.onsuccess = () => {
          if (generation !== gen || suppressed) {
            request.result.close();
            finish(null);
            return;
          }
          db = request.result;
          db.onversionchange = () => {
            db?.close();
            db = null;
            opening = null;
          };
          finish(db);
        };
        request.onerror = () => finish(null);
        request.onblocked = () => finish(null);
      } catch {
        finish(null);
      }
    });
    return opening;
  }
  function mirror(tabs: TabRecord[], activeId: string | null): void {
    if (suppressed) return;
    try {
      localStorage.setItem(
        LS_INDEX,
        JSON.stringify({
          v: 1,
          activeId,
          tabs: tabs.map(({ id, name, createdAt, updatedAt }) => ({
            id,
            name,
            createdAt,
            updatedAt,
          })),
        }),
      );
    } catch {
      /* Best effort mirror. */
    }
    for (const tab of tabs) {
      try {
        if (tab.scene)
          localStorage.setItem(LS_SCENE + tab.id, JSON.stringify(tab.scene));
        else localStorage.removeItem(LS_SCENE + tab.id);
      } catch {
        /* IDB may still preserve this scene. */
      }
    }
  }
  async function put(tab: TabRecord): Promise<Error | null> {
    const opened = await open();
    if (!opened || suppressed) return null;
    return new Promise((resolve) => {
      let settled = false;
      const done = (error: Error | null) => {
        if (!settled) {
          settled = true;
          resolve(error);
        }
      };
      try {
        const tx = opened.transaction(DB_STORE, "readwrite");
        const request = tx
          .objectStore(DB_STORE)
          .put({
            id: tab.id,
            name: tab.name,
            createdAt: tab.createdAt,
            updatedAt: tab.updatedAt,
            scene: tab.scene,
            photo: tab.photo,
          });
        request.onerror = () => done(request.error || new Error("put failed"));
        tx.onabort = () =>
          done(tx.error || request.error || new Error("put aborted"));
        tx.onerror = () =>
          done(tx.error || request.error || new Error("put failed"));
        tx.oncomplete = () => done(null);
      } catch (error) {
        done(errorOf(error));
      }
    });
  }
  return {
    get suppressed() {
      return suppressed;
    },
    mirror,
    async save(tabs, activeId) {
      mirror(tabs, activeId);
      const opened = await open();
      if (!opened || suppressed) return { failures: [], available: false };
      const queue = tabs.filter((t) => t.scene || t.photo);
      const results = await Promise.all(
        queue.map(async (tab) => ({ tab, error: await put(tab) })),
      );
      return {
        failures: results.filter(
          (r): r is { tab: TabRecord; error: Error } => r.error !== null,
        ),
        available: true,
      };
    },
    async hydrate() {
      const opened = await open();
      if (!opened) return { rows: [], available: false };
      return new Promise((resolve) => {
        let done = false;
        const finish = (rows: TabRecord[], available: boolean) => {
          if (!done) {
            done = true;
            resolve({ rows, available });
          }
        };
        try {
          const tx = opened.transaction(DB_STORE, "readonly");
          const request = tx.objectStore(DB_STORE).getAll();
          request.onsuccess = () => {
            const values: unknown[] = request.result;
            const rows: TabRecord[] = [];
            for (const value of values) {
              const r = object(value);
              if (!r || typeof r.id !== "string") continue;
              rows.push({
                id: r.id,
                name: String(r.name || "Bike"),
                createdAt: Number(r.createdAt) || Date.now(),
                updatedAt: Number(r.updatedAt) || Date.now(),
                scene: storedScene(r.scene),
                photo: photoRecord(r.photo),
                pendingScene: null,
              });
            }
            finish(rows, true);
          };
          request.onerror = () => finish([], false);
          tx.onabort = () => finish([], false);
        } catch {
          finish([], false);
        }
      });
    },
    remove(id) {
      if (suppressed) return;
      try {
        localStorage.removeItem(LS_SCENE + id);
      } catch {
        /* Storage unavailable. */
      }
      void open().then((opened) => {
        if (!opened || suppressed) return;
        try {
          opened
            .transaction(DB_STORE, "readwrite")
            .objectStore(DB_STORE)
            .delete(id);
        } catch {
          /* Mirror deletion remains authoritative. */
        }
      });
    },
    compare(settings) {
      if (suppressed) return;
      try {
        localStorage.setItem(LS_COMPARE, JSON.stringify({ v: 1, ...settings }));
      } catch {
        /* In-memory settings remain intact. */
      }
    },
    close() {
      generation++;
      db?.close();
      db = null;
      opening = null;
    },
    wipe() {
      suppressed = true;
      generation++;
      db?.close();
      db = null;
      opening = null;
      try {
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const key = localStorage.key(i);
          if (key?.startsWith("esta.tabs.")) localStorage.removeItem(key);
        }
      } catch {
        /* Keep wiping the DB if LS is unavailable. */
      }
      return new Promise((resolve) => {
        let done = false;
        const timer = setTimeout(() => finish(false), 1500);
        const finish = (ok: boolean) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(ok);
        };
        try {
          const request = indexedDB.deleteDatabase(DB_NAME);
          request.onsuccess = () => finish(true);
          request.onerror = () => finish(false);
          request.onblocked = () => finish(false);
        } catch {
          finish(false);
        }
      });
    },
  };
}
