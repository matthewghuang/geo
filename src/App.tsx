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
    <div id="app">
      <div id="left">
        <BikeTabs {...props} />
        <Toolbar {...props} photoInput={photoInput} />
        <CanvasWorkspace {...props} photoInput={photoInput} />
      </div>
      <div id="sidebar">
        <ComparePanel {...props} />
        <ChartPanel {...props} />
        <PhotoPanel {...props} />
      </div>
    </div>
  );
}
