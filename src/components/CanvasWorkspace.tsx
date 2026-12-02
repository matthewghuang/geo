import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { attachSurface } from "../canvas/surface";
import { BikeSourceChooser } from "./Toolbar";
import { ToolMenu } from "./BikeTabs";
import { isChoosing, type StoreProps } from "./shared";

export function CanvasWorkspace(
  props: StoreProps & { photoInput: RefObject<HTMLInputElement | null> },
) {
  const canvas = useRef<HTMLCanvasElement>(null),
    wrapper = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!canvas.current || !wrapper.current) return;
    return attachSurface(props.store, canvas.current, wrapper.current);
  }, [props.store]);
  useLayoutEffect(() => {
    if (props.store.runtime.pendingFit && !props.snapshot.chartForm.open) {
      props.store.fitView();
    }
  }, [props.store, props.snapshot.chartForm.open]);
  const drop =
    !props.store.runtime.img &&
    !props.store.runtime.restoringPhoto &&
    !props.snapshot.compare.active &&
    !isChoosing(props) &&
    !props.snapshot.chartForm.open;
  return (
    <div id="canvasWrap" ref={wrapper}>
      <canvas id="canvas" ref={canvas} />
      <div
        id="drop"
        hidden={!drop}
        style={{ display: drop ? undefined : "none" }}
      >
        Drop a photo here, or use Load photo above
      </div>
      <BikeSourceChooser {...props} />
      <ToolMenu {...props} />
    </div>
  );
}
