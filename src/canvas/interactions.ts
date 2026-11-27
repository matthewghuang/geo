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

  function typingInField(): boolean {
    let element: Element | null = document.activeElement;
    while (element?.shadowRoot?.activeElement)
      element = element.shadowRoot.activeElement;
    return (
      element instanceof HTMLElement &&
      (element.isContentEditable ||
        /^(INPUT|TEXTAREA|SELECT|MD-.*TEXT-FIELD)$/.test(element.tagName))
    );
  }

  listen(canvas, "pointerdown", (event) => {
    const snapshot = store.getSnapshot();
    if (event.button !== 0 || (!runtime.img && !snapshot.compare.active))
      return;
    const point = position(event);
    runtime.pointer = { ...point, inside: true };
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
    if (!locked && !runtime.spaceDown && (hit || snapshot.editor.activeStep)) {
      const key = hit || snapshot.editor.activeStep!;
      if (hit) commands.selectPoint(key);
      else commands.placePoint(key, imagePosition(point));
      runtime.drag = {
        mode: "marker",
        key,
        x: point.x,
        y: point.y,
        startX: runtime.view.x,
        startY: runtime.view.y,
      };
    } else {
      runtime.drag = {
        mode: "pan",
        x: point.x,
        y: point.y,
        startX: runtime.view.x,
        startY: runtime.view.y,
      };
    }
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
    const drag = runtime.drag;
    if (drag?.mode === "marker" && !runtime.spaceDown && drag.key) {
      commands.movePoint(drag.key, imagePosition(point));
    }
    if (drag?.mode === "pan") {
      runtime.view.x = drag.startX + point.x - drag.x;
      runtime.view.y = drag.startY + point.y - drag.y;
    }
    store.redraw();
  });

  const endDrag = () => {
    runtime.drag = null;
    store.redraw();
  };
  listen(canvas, "pointerup", endDrag);
  listen(canvas, "pointercancel", endDrag);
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
    if (snapshot.compare.active || snapshot.editor.chartScene) return;
    const point = position(event);
    store.update((draft) => {
      draft.menu.tool = true;
      draft.menu.x = point.x;
      draft.menu.y = point.y;
    });
  });

  listen(window, "keydown", (event) => {
    if (event.code === "Space" || event.key === " ") {
      if (typingInField()) return;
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
      } else if (snapshot.menu.tool) {
        store.update((draft) => {
          draft.menu.tool = false;
        });
      } else {
        commands.setActiveStep(null);
      }
      return;
    }
    const snapshot = store.getSnapshot();
    if (
      typingInField() ||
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
    if (runtime.drag?.mode === "pan") runtime.drag = null;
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
