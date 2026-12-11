import type { AppStore } from "../app/store";
import { POINT_KEYS, type Point, type PointKey } from "../domain/types";
const HIT_ORDER = [...POINT_KEYS].reverse();
const CONTROL = "input, textarea, select, button, summary, [role=button], [role=slider], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=checkbox], [role=switch]";
const DIRS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};
export function attachInteractions(store: AppStore, canvas: HTMLCanvasElement): () => void {
  const runtime = store.runtime, commands = store.commands, controller = new AbortController();
  const signal = controller.signal;
  function on<K extends keyof WindowEventMap>(target: EventTarget, type: K,
    callback: (event: WindowEventMap[K]) => void, options: AddEventListenerOptions = {}): void {
    target.addEventListener(type, callback as EventListener, { ...options, signal });
  }
  const position = (event: MouseEvent): Point => {
    const bounds = canvas.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  };
  const imagePosition = (point: Point): Point => {
    const view = runtime.view;
    return { x: (point.x - view.x) / view.zoom, y: (point.y - view.y) / view.zoom };
  };
  const focusIn = (selector: string) => {
    const element = document.activeElement;
    return element instanceof HTMLElement && (element.isContentEditable || !!element.closest(selector));
  };
  const openMenu = (point: Point, image: Point) => store.update((draft) => {
    draft.menu.tool = true; draft.menu.tabId = null; draft.menu.renameId = null;
    draft.menu.x = point.x; draft.menu.y = point.y; draft.menu.point = image;
  });
  let wheelDragStart: { pointerId: number; start: Point } | null = null;
  let candidate: {
    pointerId: number; start: Point; image: Point; hit: PointKey | null;
    viewX: number; viewY: number; spacePan: boolean;
  } | null = null;
  on(canvas, "pointerdown", (event) => {
    const snapshot = store.getSnapshot();
    if (event.button !== 0 || (!runtime.img && !snapshot.compare.active)) return;
    const point = position(event);
    runtime.pointer = { ...point, inside: true };
    if (snapshot.menu.tool || snapshot.menu.tabId || snapshot.menu.renameId) {
      commands.closeMenus(); candidate = null; return;
    }
    const locked = snapshot.compare.active || !!snapshot.editor.chartScene;
    if (!locked && !runtime.spaceDown && snapshot.editor.wheelCalStep) {
      const imgPt = imagePosition(point);
      if (snapshot.editor.wheelCalStep === "center") {
        commands.setWheelCalCenter(imgPt);
        wheelDragStart = { pointerId: event.pointerId, start: point };
        try { canvas.setPointerCapture(event.pointerId); } catch { /* Capture can be unavailable. */ }
      } else if (snapshot.editor.wheelCalStep === "radius" && runtime.wheelCalDraft) {
        const radiusPx = Math.hypot(imgPt.x - runtime.wheelCalDraft.center.x, imgPt.y - runtime.wheelCalDraft.center.y);
        if (radiusPx >= 2) commands.commitWheelCircle({ center: runtime.wheelCalDraft.center, radiusPx });
      }
      store.redraw();
      return;
    }
    let hit: PointKey | null = null;
    if (!locked && !runtime.spaceDown) {
      for (const key of HIT_ORDER) {
        const marker = snapshot.editor.points[key];
        if (marker && Math.hypot(marker.x * runtime.view.zoom + runtime.view.x - point.x, marker.y * runtime.view.zoom + runtime.view.y - point.y) <= 8) {
          hit = key; break;
        }
      }
    }
    if (hit) commands.selectPoint(hit);
    candidate = {
      pointerId: event.pointerId, start: point, image: imagePosition(point),
      hit: locked || runtime.spaceDown ? null : hit,
      viewX: runtime.view.x, viewY: runtime.view.y, spacePan: runtime.spaceDown,
    };
    try { canvas.setPointerCapture(event.pointerId); } catch { /* Capture can be unavailable. */ }
    store.redraw();
  });
  on(canvas, "pointermove", (event) => {
    const point = position(event);
    runtime.pointer = { ...point, inside: true };
    const snapshot = store.getSnapshot();
    if (snapshot.editor.wheelCalStep === "radius" && runtime.wheelCalDraft && !runtime.spaceDown) {
      const imgPt = imagePosition(point);
      runtime.wheelCalDraft.radiusPx = Math.hypot(imgPt.x - runtime.wheelCalDraft.center.x, imgPt.y - runtime.wheelCalDraft.center.y);
      store.redraw();
      return;
    }
    const pending = candidate;
    if (pending && pending.pointerId === event.pointerId) {
      if (!runtime.drag && Math.hypot(point.x - pending.start.x, point.y - pending.start.y) >= 4) {
        const snapshot = store.getSnapshot();
        const markerDrag = !!pending.hit && !snapshot.compare.active && !snapshot.editor.chartScene && !runtime.spaceDown;
        if (markerDrag) commands.beginPointDrag();
        runtime.drag = {
          mode: markerDrag ? "marker" : "pan", ...(markerDrag ? { key: pending.hit! } : {}),
          x: pending.start.x, y: pending.start.y, startX: pending.viewX, startY: pending.viewY,
        };
      }
      if (runtime.drag?.mode === "marker" && runtime.drag.key) commands.movePoint(runtime.drag.key, imagePosition(point));
      else if (runtime.drag?.mode === "pan") {
        runtime.view.x = pending.viewX + point.x - pending.start.x;
        runtime.view.y = pending.viewY + point.y - pending.start.y;
      }
    }
    store.redraw();
  });
  const finish = (event: PointerEvent, cancelled: boolean) => {
    if (wheelDragStart && wheelDragStart.pointerId === event.pointerId) {
      const start = wheelDragStart.start;
      wheelDragStart = null;
      if (!cancelled && runtime.wheelCalDraft) {
        const point = position(event);
        if (Math.hypot(point.x - start.x, point.y - start.y) >= 6 && runtime.wheelCalDraft.radiusPx >= 2) {
          commands.commitWheelCircle({ center: runtime.wheelCalDraft.center, radiusPx: runtime.wheelCalDraft.radiusPx });
        }
      }
      store.redraw();
      return;
    }
    const pending = candidate;
    if (!pending || pending.pointerId !== event.pointerId) return;
    candidate = null;
    const dragMode = runtime.drag?.mode, dragged = !!runtime.drag;
    runtime.drag = null;
    if (dragMode === "marker") commands.endPointDrag();
    const snapshot = store.getSnapshot();
    if (!cancelled && !dragged && !pending.spacePan && !snapshot.compare.active && !snapshot.editor.chartScene && runtime.img)
      openMenu(pending.start, pending.image);
    else store.redraw();
  };
  on(canvas, "pointerup", (event) => finish(event, false));
  on(canvas, "pointercancel", (event) => finish(event, true));
  on(canvas, "pointerleave", () => { runtime.pointer.inside = false; store.redraw(); });
  on(canvas, "wheel", (event) => {
    if (!runtime.img && !store.getSnapshot().compare.active) return;
    event.preventDefault();
    const point = position(event), before = imagePosition(point);
    const zoom = Math.max(0.05, Math.min(40, runtime.view.zoom * Math.exp(-event.deltaY * 0.001)));
    runtime.view.zoom = zoom;
    runtime.view.x = point.x - before.x * zoom;
    runtime.view.y = point.y - before.y * zoom;
    store.redraw();
  }, { passive: false });
  on(canvas, "contextmenu", (event) => {
    event.preventDefault();
    const snapshot = store.getSnapshot();
    if (snapshot.compare.active || snapshot.editor.chartScene || !runtime.img) return;
    const point = position(event);
    openMenu(point, imagePosition(point));
  });
  on(window, "keydown", (event) => {
    if (event.defaultPrevented) return;
    if ((event.metaKey || event.ctrlKey) && !(event.metaKey && event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "z") {
      if (focusIn("input, textarea, select")) return;
      const snapshot = store.getSnapshot();
      if (snapshot.compare.active || snapshot.editor.chartScene || snapshot.chartForm.open || !runtime.img) return;
      event.preventDefault(); commands.undoPoint(); return;
    }
    if (event.code === "Space" || event.key === " ") {
      if (focusIn(CONTROL)) return;
      event.preventDefault(); runtime.spaceDown = true;
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      store.redraw(); return;
    }
    if (event.key === "Escape") {
      if (store.getSnapshot().editor.wheelCalStep) {
        commands.cancelWheelCalibration();
        return;
      }
      if (store.getSnapshot().menu.tabId)
        store.update((draft) => { draft.menu.tabId = null; draft.menu.renameId = null; draft.menu.renameValue = ""; });
      else commands.closeMenus();
      return;
    }
    const snapshot = store.getSnapshot();
    if (focusIn(CONTROL) || snapshot.compare.active || snapshot.editor.chartScene || !snapshot.editor.selected || !snapshot.editor.points[snapshot.editor.selected]) return;
    const dir = DIRS[event.key];
    if (!dir) return;
    event.preventDefault();
    const step = event.shiftKey ? 5 : 1;
    commands.nudgeSelected(dir[0] * step, dir[1] * step);
  });
  on(window, "keyup", (event) => {
    if (event.code !== "Space" && event.key !== " ") return;
    runtime.spaceDown = false; store.redraw();
  });
  on(window, "blur", () => {
    runtime.spaceDown = false;
    if (runtime.drag?.mode === "marker") commands.endPointDrag();
    if (runtime.drag) { candidate = null; runtime.drag = null; }
    store.redraw();
  });
  on(window, "dragover", (event) => event.preventDefault());
  on(window, "drop", (event) => {
    event.preventDefault();
    const file = event.dataTransfer?.files[0];
    if (!file) return;
    if (/\.esta$/i.test(file.name)) void commands.importBundle(file);
    else if (/\.json$/i.test(file.name)) commands.importJSON(file);
    else commands.loadPhoto(file);
  });
  return () => { controller.abort(); runtime.drag = null; runtime.spaceDown = false; };
}
