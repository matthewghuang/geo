import type { AppStore } from "../app/store";
import { POINT_KEYS, type Point, type PointKey } from "../domain/types";

const HIT_ORDER = [...POINT_KEYS].reverse();

export function attachInteractions(
  store: AppStore,
  canvas: HTMLCanvasElement,
): () => void {
  const runtime = store.runtime;
  const commands = store.commands;
  const disposers: (() => void)[] = [];

  function listen<K extends keyof WindowEventMap>(
    target: Window | HTMLCanvasElement,
    type: K,
    callback: (event: WindowEventMap[K]) => void,
    options?: AddEventListenerOptions,
  ): void {
    const listener: EventListener = (event) =>
      callback(event as WindowEventMap[K]);
    target.addEventListener(type, listener, options);
    disposers.push(() => target.removeEventListener(type, listener, options));
  }

  function position(event: MouseEvent): Point {
    const bounds = canvas.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  function imagePosition(point: Point): Point {
    const view = runtime.view;
    return {
      x: (point.x - view.x) / view.zoom,
      y: (point.y - view.y) / view.zoom,
    };
  }

  function usingControl(): boolean {
    const element = document.activeElement;
    return (
      element instanceof HTMLElement &&
      (element.isContentEditable ||
        element.closest(
          "input, textarea, select, button, summary, [role=button], [role=slider], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=checkbox], [role=switch]",
        ) !== null)
    );
  }

  function usingEditableInput(): boolean {
    const element = document.activeElement;
    return (
      element instanceof HTMLElement &&
      (element.isContentEditable ||
        element.closest("input, textarea, select") !== null)
    );
  }

  let candidate:
    | {
        pointerId: number;
        start: Point;
        image: Point;
        hit: PointKey | null;
        viewX: number;
        viewY: number;
        spacePan: boolean;
      }
    | null = null;

  listen(canvas, "pointerdown", (event) => {
    const snapshot = store.getSnapshot();
    if (event.button !== 0 || (!runtime.img && !snapshot.compare.active))
      return;
    const point = position(event);
    runtime.pointer = { ...point, inside: true };
    if (snapshot.menu.tool || snapshot.menu.tabId || snapshot.menu.renameId) {
      commands.closeMenus();
      candidate = null;
      return;
    }
    const locked = snapshot.compare.active || !!snapshot.editor.chartScene;
    let hit: PointKey | null = null;
    if (!locked && !runtime.spaceDown) {
      for (const key of HIT_ORDER) {
        const marker = snapshot.editor.points[key];
        if (
          marker &&
          Math.hypot(
            marker.x * runtime.view.zoom + runtime.view.x - point.x,
            marker.y * runtime.view.zoom + runtime.view.y - point.y,
          ) <= 8
        ) {
          hit = key;
          break;
        }
      }
    }
    if (hit) commands.selectPoint(hit);
    candidate = {
      pointerId: event.pointerId,
      start: point,
      image: imagePosition(point),
      hit: locked || runtime.spaceDown ? null : hit,
      viewX: runtime.view.x,
      viewY: runtime.view.y,
      spacePan: runtime.spaceDown,
    };
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      /* Capture can be unavailable. */
    }
    store.redraw();
  });

  listen(canvas, "pointermove", (event) => {
    const point = position(event);
    runtime.pointer = { ...point, inside: true };
    const pending = candidate;
    if (pending && pending.pointerId === event.pointerId) {
      if (!runtime.drag && Math.hypot(point.x - pending.start.x, point.y - pending.start.y) >= 4) {
        const locked = store.getSnapshot().compare.active || !!store.getSnapshot().editor.chartScene;
        const markerDrag = !!pending.hit && !locked && !runtime.spaceDown;
        if (markerDrag) commands.beginPointDrag();
        runtime.drag = {
          mode: markerDrag ? "marker" : "pan",
          ...(markerDrag ? { key: pending.hit! } : {}),
          x: pending.start.x,
          y: pending.start.y,
          startX: pending.viewX,
          startY: pending.viewY,
        };
      }
      if (runtime.drag?.mode === "marker" && runtime.drag.key)
        commands.movePoint(runtime.drag.key, imagePosition(point));
      else if (runtime.drag?.mode === "pan") {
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
    const dragMode = runtime.drag?.mode;
    const dragged = !!runtime.drag;
    runtime.drag = null;
    if (dragMode === "marker") commands.endPointDrag();
    if (!cancelled && !dragged && !pending.spacePan && !store.getSnapshot().compare.active &&
        !store.getSnapshot().editor.chartScene && runtime.img) {
      store.update((draft) => {
        draft.menu.tool = true;
        draft.menu.tabId = null;
        draft.menu.renameId = null;
        draft.menu.x = pending.start.x;
        draft.menu.y = pending.start.y;
        draft.menu.point = pending.image;
      });
    } else store.redraw();
  };
  listen(canvas, "pointerup", (event) => finish(event, false));
  listen(canvas, "pointercancel", (event) => finish(event, true));
  listen(canvas, "pointerleave", () => {
    runtime.pointer.inside = false;
    store.redraw();
  });
  listen(
    canvas,
    "wheel",
    (event) => {
      if (!runtime.img && !store.getSnapshot().compare.active) return;
      event.preventDefault();
      const point = position(event);
      const before = imagePosition(point);
      const zoom = Math.max(
        0.05,
        Math.min(40, runtime.view.zoom * Math.exp(-event.deltaY * 0.001)),
      );
      runtime.view.zoom = zoom;
      runtime.view.x = point.x - before.x * zoom;
      runtime.view.y = point.y - before.y * zoom;
      store.redraw();
    },
    { passive: false },
  );

  listen(canvas, "contextmenu", (event) => {
    event.preventDefault();
    const snapshot = store.getSnapshot();
    if (snapshot.compare.active || snapshot.editor.chartScene || !runtime.img)
      return;
    const point = position(event);
    store.update((draft) => {
      draft.menu.tool = true;
      draft.menu.tabId = null;
      draft.menu.renameId = null;
      draft.menu.x = point.x;
      draft.menu.y = point.y;
      draft.menu.point = imagePosition(point);
    });
  });

  listen(window, "keydown", (event) => {
    if (event.defaultPrevented) return;
    if (
      (event.metaKey || event.ctrlKey) &&
      !(event.metaKey && event.ctrlKey) &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === "z"
    ) {
      if (usingEditableInput()) return;
      const snapshot = store.getSnapshot();
      if (
        snapshot.compare.active ||
        snapshot.editor.chartScene ||
        snapshot.chartForm.open ||
        !store.runtime.img
      )
        return;
      event.preventDefault();
      commands.undoPoint();
      return;
    }
    if (event.code === "Space" || event.key === " ") {
      if (usingControl()) return;
      event.preventDefault();
      runtime.spaceDown = true;
      if (document.activeElement instanceof HTMLElement)
        document.activeElement.blur();
      store.redraw();
      return;
    }
    if (event.key === "Escape") {
      const snapshot = store.getSnapshot();
      if (snapshot.menu.tabId) {
        store.update((draft) => {
          draft.menu.tabId = null;
          draft.menu.renameId = null;
          draft.menu.renameValue = "";
        });
      } else {
        commands.closeMenus();
      }
      return;
    }
    const snapshot = store.getSnapshot();
    if (
      usingControl() ||
      snapshot.compare.active ||
      snapshot.editor.chartScene ||
      !snapshot.editor.selected ||
      !snapshot.editor.points[snapshot.editor.selected]
    )
      return;
    const step = event.shiftKey ? 5 : 1;
    let dx = 0;
    let dy = 0;
    switch (event.key) {
      case "ArrowLeft":
        dx = -step;
        break;
      case "ArrowRight":
        dx = step;
        break;
      case "ArrowUp":
        dy = -step;
        break;
      case "ArrowDown":
        dy = step;
        break;
      default:
        return;
    }
    event.preventDefault();
    commands.nudgeSelected(dx, dy);
  });

  listen(window, "keyup", (event) => {
    if (event.code !== "Space" && event.key !== " ") return;
    runtime.spaceDown = false;
    store.redraw();
  });
  listen(window, "blur", () => {
    runtime.spaceDown = false;
    if (runtime.drag?.mode === "marker") commands.endPointDrag();
    if (runtime.drag) {
      candidate = null;
      runtime.drag = null;
    }
    store.redraw();
  });
  listen(window, "dragover", (event) => event.preventDefault());
  listen(window, "drop", (event) => {
    event.preventDefault();
    const file = event.dataTransfer?.files[0];
    if (!file) return;
    if (/\.json$/i.test(file.name)) commands.importJSON(file);
    else commands.loadPhoto(file);
  });

  return () => {
    for (const dispose of disposers) dispose();
    runtime.drag = null;
    runtime.spaceDown = false;
  };
}
