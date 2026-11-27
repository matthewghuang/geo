import { useEffect, useRef, useSyncExternalStore } from "react";
import type { AppStore } from "./app/store";
import { BikeTabs } from "./components/BikeTabs";
import { Toolbar } from "./components/Toolbar";
import { CanvasWorkspace } from "./components/CanvasWorkspace";
import { ChartPanel } from "./components/ChartPanel";
import { PhotoPanel } from "./components/PhotoPanel";
import { ComparePanel } from "./components/ComparePanel";

export function App({ store }: { store: AppStore }) {
  const snapshot = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  const photoInput = useRef<HTMLInputElement>(null);
  useEffect(() => store.start(), [store]);
  const props = { store, snapshot };
  return (
    <div id="app" className={snapshot.chartForm.open ? "chart-editing" : undefined}>
      <div id="left">
        <BikeTabs {...props} />
        <Toolbar {...props} photoInput={photoInput} />
        {snapshot.chartForm.open && <ChartPanel {...props} />}
        <CanvasWorkspace {...props} photoInput={photoInput} />
      </div>
      <div id="sidebar" hidden={snapshot.chartForm.open}>
        <ComparePanel {...props} />
        {!snapshot.chartForm.open && <ChartPanel {...props} />}
        <PhotoPanel {...props} />
      </div>
    </div>
  );
}
