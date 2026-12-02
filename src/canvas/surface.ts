import type { AppStore } from "../app/store";
import { drawScene } from "./scene-renderer";
import { paintCompare } from "./compare-renderer";
import { attachInteractions } from "./interactions";
import { fitView } from "./images";
import { publishCompare, publishGhost } from "../app/browser-hooks";

export function attachSurface(
  store: AppStore,
  canvas: HTMLCanvasElement,
  wrapper: HTMLElement,
): () => void {
  const runtime = store.runtime;
  runtime.canvas = canvas;
  runtime.wrapper = wrapper;

  function fitIfPending(bounds = wrapper.getBoundingClientRect()): boolean {
    if (
      !runtime.pendingFit ||
      store.getSnapshot().compare.active ||
      bounds.width <= 0 ||
      bounds.height <= 0
    )
      return false;
    fitView(store);
    return true;
  }

  function draw(): void {
    if (fitIfPending()) return;
    const snapshot = store.getSnapshot();
    if (runtime.restoringPhoto) {
      canvas.style.cursor = "wait";
      return;
    }
    const width = Math.max(1, Math.round(runtime.logicalWidth * runtime.dpr));
    const height = Math.max(1, Math.round(runtime.logicalHeight * runtime.dpr));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.setTransform(runtime.dpr, 0, 0, runtime.dpr, 0, 0);
    context.fillStyle = "#23262a";
    context.fillRect(0, 0, runtime.logicalWidth, runtime.logicalHeight);
    canvas.style.cursor =
      runtime.drag?.mode === "pan"
        ? "grabbing"
        : runtime.spaceDown
          ? "grab"
          : runtime.img &&
              runtime.pointer.inside &&
              !snapshot.editor.chartScene
            ? "crosshair"
            : runtime.img || snapshot.compare.active
              ? "grab"
              : "default";
    if (snapshot.compare.active) {
      paintCompare(context, runtime.logicalWidth, runtime.logicalHeight, store);
      return;
    }
    publishCompare(store, {
      active: false,
      commonPxPerMm: null,
      origin: null,
      refId: null,
      overlay: snapshot.compare.overlay,
      opacity: snapshot.compare.opacity,
      alignMode: snapshot.compare.alignMode,
      view: { ...runtime.view },
      excluded: [],
      bikes: [],
      photos: { ready: 0, wanted: 0 },
    });
    if (runtime.img) {
      drawScene(
        context,
        {
          tx: runtime.view.x,
          ty: runtime.view.y,
          zoom: runtime.view.zoom,
          w: runtime.logicalWidth,
          h: runtime.logicalHeight,
          image: runtime.img,
          legend: false,
          loupe: true,
          L: 1,
        },
        store,
      );
    } else {
      publishGhost(store, null);
    }
  }

  function resize(): void {
    const bounds = wrapper.getBoundingClientRect();
    runtime.logicalWidth = Math.max(1, bounds.width);
    runtime.logicalHeight = Math.max(1, bounds.height);
    runtime.dpr = window.devicePixelRatio || 1;
    if (fitIfPending(bounds)) return;
    draw();
  }

  runtime.redraw = draw;
  const observer =
    typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
  observer?.observe(wrapper);
  window.addEventListener("resize", resize);
  const detach = attachInteractions(store, canvas);
  resize();
  return () => {
    detach();
    observer?.disconnect();
    window.removeEventListener("resize", resize);
    if (runtime.redraw === draw) runtime.redraw = () => {};
    if (runtime.canvas === canvas) {
      runtime.canvas = null;
      runtime.wrapper = null;
    }
  };
}
