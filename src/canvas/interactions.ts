import type { AppStore } from "../app/store";
import { POINT_KEYS, type Point, type PointKey } from "../domain/types";
import { rawToRectified, rectifiedToRaw, type RectifyTransform } from "../domain/rectify";
import { activeRectify } from "./rectify";
import { hitGuide, projectOnGuide, type GuideHit, type HeadTubeGuide } from "./head-tube-guide";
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
  const displayedPoint = (raw: Point, rect: RectifyTransform | null): Point | null =>
    rect ? rawToRectified(raw, rect) : raw;
  const rawImagePosition = (point: Point, rect: RectifyTransform | null): Point | null => {
    const disp = imagePosition(point);
    return rect ? rectifiedToRaw(disp, rect) : disp;
  };
  const focusIn = (selector: string) => {
    const element = document.activeElement;
    return element instanceof HTMLElement && (element.isContentEditable || !!element.closest(selector));
  };
  const openMenu = (point: Point, image: Point) => store.update((draft) => {
    draft.menu.tool = true; draft.menu.tabId = null; draft.menu.renameId = null;
    draft.menu.x = point.x; draft.menu.y = point.y; draft.menu.point = image;
  });
  let candidate: {
    pointerId: number; start: Point; image: Point | null; hit: PointKey | null; wheelHit: number | null;
    viewX: number; viewY: number; spacePan: boolean;
    guide: HeadTubeGuide | null; guideHit: GuideHit;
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
    const wheelCal = !locked && !runtime.spaceDown && snapshot.editor.wheelCalPoints !== null;
    const rect = activeRectify(snapshot, runtime.img);
    const guide = runtime.spaceDown ? null : snapshot.headTubeGuide;
    const guideHit = guide && !guide.picking ? hitGuide(guide, imagePosition(point), 10 / runtime.view.zoom) : null;
    let hit: PointKey | null = null;
    let wheelHit: number | null = null;
    if (wheelCal) {
      const pts = snapshot.editor.wheelCalPoints!;
      for (let i = pts.length - 1; i >= 0; i--) {
        const pt = displayedPoint(pts[i], rect);
        if (pt && Math.hypot(pt.x * runtime.view.zoom + runtime.view.x - point.x, pt.y * runtime.view.zoom + runtime.view.y - point.y) <= 8) {
          wheelHit = i; break;
        }
      }
      if (wheelHit !== null) commands.selectWheelCalPoint(wheelHit);
    } else if (!locked && !runtime.spaceDown && !guide) {
      for (const key of HIT_ORDER) {
        const rawMarker = snapshot.editor.points[key];
        const marker = rawMarker ? displayedPoint(rawMarker, rect) : null;
        if (marker && Math.hypot(marker.x * runtime.view.zoom + runtime.view.x - point.x, marker.y * runtime.view.zoom + runtime.view.y - point.y) <= 8) {
          hit = key; break;
        }
      }
      if (hit) commands.selectPoint(hit);
    }
    candidate = {
      pointerId: event.pointerId, start: point, image: rawImagePosition(point, rect),
      hit: locked || runtime.spaceDown ? null : hit,
      wheelHit: locked || runtime.spaceDown ? null : wheelHit,
      viewX: runtime.view.x, viewY: runtime.view.y, spacePan: runtime.spaceDown,
      guide, guideHit,
    };
    try { canvas.setPointerCapture(event.pointerId); } catch { /* Capture can be unavailable. */ }
    store.redraw();
  });
  on(canvas, "pointermove", (event) => {
    const point = position(event);
    runtime.pointer = { ...point, inside: true };
    const pending = candidate;
    if (pending && pending.pointerId === event.pointerId) {
      const guide = pending.guide;
      if (guide && pending.guideHit && store.getSnapshot().headTubeGuide) {
        const start = imagePosition(pending.start), current = imagePosition(point);
        const { center, angle } = guide;
        const rotate = pending.guideHit !== "line";
        const dx = current.x - center.x, dy = current.y - center.y;
        if (!rotate || Math.hypot(dx, dy) >= 4 / runtime.view.zoom) {
          store.update((d) => {
            d.headTubeGuide = rotate
              ? { ...guide, angle: angle + Math.atan2(dy, dx) - Math.atan2(start.y - center.y, start.x - center.x) }
              : { ...guide, center: { x: center.x + current.x - start.x, y: center.y + current.y - start.y } };
          });
        }
        return;
      }
      if (!runtime.drag && Math.hypot(point.x - pending.start.x, point.y - pending.start.y) >= 4) {
        const snapshot = store.getSnapshot();
        const canEdit = !snapshot.compare.active && !snapshot.editor.chartScene && !runtime.spaceDown;
        const wheelDrag = pending.wheelHit !== null && canEdit && snapshot.editor.wheelCalPoints !== null;
        const markerDrag = !wheelDrag && !!pending.hit && canEdit;
        if (markerDrag) commands.beginPointDrag();
        runtime.drag = {
          mode: wheelDrag ? "wheelPoint" : markerDrag ? "marker" : "pan",
          ...(wheelDrag ? { wheelIdx: pending.wheelHit! } : {}),
          ...(markerDrag ? { key: pending.hit! } : {}),
          x: pending.start.x, y: pending.start.y, startX: pending.viewX, startY: pending.viewY,
        };
      }
      if (runtime.drag?.mode === "wheelPoint" && runtime.drag.wheelIdx != null) {
        const raw = rawImagePosition(point, activeRectify(store.getSnapshot(), runtime.img));
        if (raw) commands.moveWheelCalPoint(runtime.drag.wheelIdx, raw);
      } else if (runtime.drag?.mode === "marker" && runtime.drag.key) {
        const raw = rawImagePosition(point, activeRectify(store.getSnapshot(), runtime.img));
        if (raw) commands.movePoint(runtime.drag.key, raw);
      } else if (runtime.drag?.mode === "pan") {
        runtime.view.x = pending.viewX + point.x - pending.start.x;
        runtime.view.y = pending.viewY + point.y - pending.start.y;
      }
    }
    store.redraw();
  });
  const finish = (event: PointerEvent, cancelled: boolean) => {
    const pending = candidate;
    if (!pending || pending.pointerId !== event.pointerId) return;
    candidate = null;
    const dragMode = runtime.drag?.mode, dragged = !!runtime.drag;
    runtime.drag = null;
    if (dragMode === "marker") commands.endPointDrag();
    const snapshot = store.getSnapshot();
    if (!cancelled && !dragged && !pending.spacePan && !snapshot.compare.active && !snapshot.editor.chartScene && runtime.img) {
      const guide = snapshot.headTubeGuide;
      if (guide || pending.guide) {
        if (!guide?.picking || guide !== pending.guide) return;
        const point = projectOnGuide(guide, imagePosition(pending.start));
        const rect = activeRectify(snapshot, runtime.img);
        const raw = rect ? rectifiedToRaw(point, rect) : point;
        if (!raw) return;
        if (!guide.top) {
          store.update((d) => { d.headTubeGuide = { ...guide, top: point }; });
        } else if (Math.hypot(point.x - guide.top.x, point.y - guide.top.y) * runtime.view.zoom >= 2) {
          const top = rect ? rectifiedToRaw(guide.top, rect) : guide.top;
          if (top) commands.placeHeadTubeEnds(top, raw);
        }
      } else if (snapshot.editor.wheelCalPoints !== null) {
        if (pending.wheelHit === null && pending.image) commands.addWheelCalPoint(pending.image);
      } else if (pending.image) {
        openMenu(pending.start, pending.image);
      }
    } else store.redraw();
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
    if (snapshot.compare.active || snapshot.editor.chartScene || snapshot.headTubeGuide || !runtime.img) return;
    const point = position(event);
    const raw = rawImagePosition(point, activeRectify(snapshot, runtime.img));
    if (raw) openMenu(point, raw);
  });
  on(window, "keydown", (event) => {
    if (event.defaultPrevented) return;
    if ((event.metaKey || event.ctrlKey) && !(event.metaKey && event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "z") {
      if (focusIn("input, textarea, select")) return;
      const snapshot = store.getSnapshot();
      if (snapshot.compare.active || snapshot.editor.chartScene || snapshot.chartForm.open || !runtime.img) return;
      event.preventDefault();
      if (snapshot.editor.wheelCalPoints !== null) commands.undoWheelCalPoint();
      else commands.undoPoint();
      return;
    }
    if (event.code === "Space" || event.key === " ") {
      if (focusIn(CONTROL)) return;
      event.preventDefault(); runtime.spaceDown = true;
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      store.redraw(); return;
    }
    const snapshot = store.getSnapshot();
    const wheelCal = snapshot.editor.wheelCalPoints !== null &&
      !snapshot.compare.active && !snapshot.editor.chartScene && !snapshot.chartForm.open;
    if (event.key === "Escape") {
      if (snapshot.headTubeGuide) {
        store.update((d) => { d.headTubeGuide = null; });
        return;
      }
      if (wheelCal) {
        commands.cancelWheelCalibration();
        return;
      }
      if (snapshot.menu.tabId)
        store.update((draft) => { draft.menu.tabId = null; draft.menu.renameId = null; draft.menu.renameValue = ""; });
      else commands.closeMenus();
      return;
    }
    if (event.key === "Enter" && wheelCal) {
      if (focusIn(CONTROL)) return;
      event.preventDefault();
      commands.finishWheelCalibration();
      return;
    }
    if ((event.key === "Backspace" || event.key === "Delete") && wheelCal) {
      if (focusIn(CONTROL)) return;
      event.preventDefault();
      if (snapshot.editor.wheelCalSelected !== null) commands.deleteWheelCalPoint();
      else commands.undoWheelCalPoint();
      return;
    }
    if (focusIn(CONTROL) || snapshot.compare.active || snapshot.editor.chartScene) return;
    const dir = DIRS[event.key];
    if (!dir) return;
    if (wheelCal && snapshot.editor.wheelCalSelected !== null) {
      event.preventDefault();
      const step = event.shiftKey ? 5 : 1;
      commands.nudgeWheelCalPoint(dir[0] * step, dir[1] * step);
      return;
    }
    if (!snapshot.editor.selected || !snapshot.editor.points[snapshot.editor.selected]) return;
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
