import {
  useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject,
} from "react";
import { pointOptions, type StoreProps } from "./shared";
import { Button, Input, Tabs, TabsList, TabsTrigger } from "./ui";
const afterMiddle = (element: HTMLElement, clientX: number) => {
  const rect = element.getBoundingClientRect();
  return clientX > rect.left + rect.width / 2;
};
export function BikeTabs({ store, snapshot }: StoreProps) {
  const { tabs, activeId, compare, menu } = snapshot;
  const [compareOpened, setCompareOpened] = useState(compare.active);
  useEffect(() => {
    if (compare.active) setCompareOpened(true);
  }, [compare.active]);
  const renameInput = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (menu.renameId) {
      renameInput.current?.focus();
      renameInput.current?.select();
    }
  }, [menu.renameId]);
  useEffect(() => {
    if (!menu.renameId) return;
    const commitOutside = (event: PointerEvent) => {
      if (!event.composedPath().includes(renameInput.current as EventTarget)) store.commands.commitRename();
    };
    window.addEventListener("pointerdown", commitOutside);
    return () => window.removeEventListener("pointerdown", commitOutside);
  }, [menu.renameId, store]);
  const [dragId, setDragId] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null);
  const endDrag = () => { setDragId(null); setDrop(null); };
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const fired = useRef(false);
  const cancelPress = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };
  useEffect(() => cancelPress, []);
  return (
    <div id="tabStrip">
      <Tabs id="bikeTabs" value={compare.active ? "compare" : (activeId ?? tabs[0]?.id ?? "")}
        onValueChange={(id) => {
          if (fired.current) return;
          if (id === "compare") store.commands.enterCompare();
          else store.commands.switchTab(id);
        }}>
        <TabsList variant="line" aria-label="Bikes">
          <span id="tabReorderHint" className="sr-only">
            Drag to reorder bikes, or use Alt+Left Arrow and Alt+Right Arrow.
          </span>
          {tabs.map((tab) => {
            const photo = !!tab.photo || (
              tab.id === activeId && !compare.active &&
              !!store.runtime.img && !snapshot.editor.chartScene
            );
            return (
              <div className="bike-tab" key={tab.id}>
                <TabsTrigger data-tab-id={tab.id} value={tab.id}
                  draggable={menu.renameId !== tab.id}
                  data-renaming={menu.renameId === tab.id || undefined}
                  aria-describedby="tabReorderHint"
                  aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
                  data-dragging={dragId === tab.id || undefined}
                  data-drop={drop?.id === tab.id ? (drop.after ? "after" : "before") : undefined}
                  onDragStart={(event) => {
                    cancelPress();
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", tab.id);
                    setDragId(tab.id);
                    store.commands.closeMenus();
                  }}
                  onDragOver={(event) => {
                    if (!dragId || dragId === tab.id) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    const after = afterMiddle(event.currentTarget, event.clientX);
                    setDrop((current) =>
                      current?.id === tab.id && current.after === after ? current : { id: tab.id, after });
                  }}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                      setDrop((current) => current?.id === tab.id ? null : current);
                  }}
                  onDrop={(event) => {
                    if (!dragId) return;
                    event.preventDefault();
                    store.commands.moveTab(dragId, tab.id, afterMiddle(event.currentTarget, event.clientX));
                    endDrag();
                  }}
                  onDragEnd={endDrag}
                  onKeyDown={(event) => {
                    if (!event.altKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
                    event.preventDefault();
                    event.stopPropagation();
                    const index = tabs.findIndex((item) => item.id === tab.id);
                    const after = event.key === "ArrowRight";
                    const target = tabs[index + (after ? 1 : -1)];
                    if (target) store.commands.moveTab(tab.id, target.id, after);
                  }}
                  onMouseDown={(event) => { if (fired.current) event.preventDefault(); }}
                  onClick={(event) => {
                    if (!fired.current) return;
                    fired.current = false;
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onDoubleClick={() => { cancelPress(); store.commands.beginRename(tab.id); }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    store.commands.showTabMenu(tab.id, event.clientX, event.clientY);
                  }}
                  onPointerDown={(event) => {
                    if (event.pointerType !== "touch") return;
                    cancelPress();
                    fired.current = false;
                    const x = event.clientX, y = event.clientY;
                    press.current = {
                      x, y,
                      timer: setTimeout(() => {
                        fired.current = true;
                        press.current = null;
                        store.commands.showTabMenu(tab.id, x, y);
                      }, 500),
                    };
                  }}
                  onPointerMove={(event) => {
                    if (press.current && Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > 10)
                      cancelPress();
                  }}
                  onPointerUp={cancelPress}
                  onPointerCancel={cancelPress}>
                  <span className="tab-lbl">{photo ? "📷 " : ""}{tab.name}</span>
                </TabsTrigger>
                {menu.renameId === tab.id && (
                  <Input id="tabRenameInput" aria-label="Bike name" ref={renameInput}
                    value={menu.renameValue}
                    onChange={(event) => store.commands.setRenameValue(event.currentTarget.value)}
                    onBlur={() => {
                      if (store.getSnapshot().menu.renameId === tab.id) store.commands.commitRename();
                    }}
                    onKeyDown={(event) => {
                      event.stopPropagation();
                      if (event.key !== "Enter" && event.key !== "Escape") return;
                      event.preventDefault();
                      const trigger = event.currentTarget.previousElementSibling as HTMLElement | null;
                      if (event.key === "Enter") store.commands.commitRename();
                      else store.commands.cancelRename();
                      trigger?.focus();
                    }} />
                )}
              </div>
            );
          })}
          {(compare.active || compareOpened) && (
            <TabsTrigger data-tab-id="compare" value="compare">
              <span className="tab-lbl">Compare</span>
            </TabsTrigger>
          )}
        </TabsList>
      </Tabs>
      <Button variant="outline" id="btnNewBike" onClick={store.commands.onNewBike}>+ New bike</Button>
      <Button variant="outline" id="btnCompare" onClick={store.commands.enterCompare}>+ Compare</Button>
      <span id="tabNotice" hidden={!snapshot.notice.message}>{snapshot.notice.message}</span>
      <TabMenu store={store} snapshot={snapshot} />
    </div>
  );
}
function useMenuPosition(ref: RefObject<HTMLDivElement | null>, open: boolean, x: number, y: number, fixed: boolean): CSSProperties {
  const [position, setPosition] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !open) return;
    const update = () => {
      const bounds = fixed ? undefined : element.parentElement?.getBoundingClientRect();
      const width = bounds?.width ?? window.innerWidth;
      const height = bounds?.height ?? window.innerHeight;
      const min = fixed ? 4 : 2;
      setPosition({
        left: Math.max(min, Math.min(x, width - element.offsetWidth - 4)),
        top: Math.max(min, Math.min(y, height - element.offsetHeight - 4)),
      });
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [ref, open, x, y, fixed]);
  return position;
}
function useOutside(ref: RefObject<HTMLDivElement | null>, open: boolean, store: StoreProps["store"]) {
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (ref.current && event.composedPath().includes(ref.current)) return;
      store.commands.closeMenus();
    };
    window.addEventListener("pointerdown", dismiss);
    return () => window.removeEventListener("pointerdown", dismiss);
  }, [ref, open, store]);
}
const TAB_ACTIONS = [
  { key: "rename", label: "Rename" },
  { key: "duplicate", label: "Duplicate" },
  { key: "delete", label: "Delete" },
  { key: "export-json", label: "Export JSON" },
  { key: "export-png", label: "Export PNG" },
  { key: "export-bundle", label: "Export bundle (.esta)" },
];
export function TabMenu({ store, snapshot }: StoreProps) {
  const { menu, tabs } = snapshot;
  const ref = useRef<HTMLDivElement>(null);
  const open = menu.tabId !== null;
  const position = useMenuPosition(ref, open, menu.x, menu.y, true);
  useOutside(ref, open, store);
  const act = (key: string) => {
    const id = menu.tabId;
    if (!id) return;
    if (key === "rename") return store.commands.beginRename(id);
    if (!(key === "delete" && tabs.length <= 1)) store.commands.closeMenus();
    if (key === "duplicate") store.commands.duplicateTab(id);
    else if (key === "delete") store.commands.deleteTab(id);
    else if (key === "export-json") store.commands.exportJSON(id);
    else if (key === "export-png") store.commands.exportPNG(id);
    else if (key === "export-bundle") void store.commands.exportBundle(id);
  };
  return (
    <div id="tabMenu" role="menu" aria-label="Bike actions" ref={ref} hidden={!open} style={position}>
      {TAB_ACTIONS.map((action) => (
        <Button variant="ghost" key={action.key}
          className={"tmi" + (action.key === "delete" && tabs.length <= 1 ? " disabled" : "")}
          data-act={action.key} role="menuitem"
          aria-disabled={action.key === "delete" && tabs.length <= 1}
          onClick={() => act(action.key)}>
          {action.label}
        </Button>
      ))}
    </div>
  );
}
export function ToolMenu({ store, snapshot }: StoreProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { menu, editor } = snapshot;
  const position = useMenuPosition(ref, menu.tool, menu.x, menu.y, false);
  useOutside(ref, menu.tool, store);
  useLayoutEffect(() => {
    if (menu.tool) ref.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [menu.tool, menu.x, menu.y]);
  return (
    <div id="toolMenu" role="menu" aria-label="Place measurement point" hidden={!menu.tool}
      ref={ref} style={position}
      onKeyDown={(event) => {
        if (event.key === " ") event.stopPropagation();
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        const items = Array.from(event.currentTarget.querySelectorAll("button"));
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home" ? 0
          : event.key === "End" ? items.length - 1
          : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
      }}>
      {pointOptions.map((point) => {
        if (editor.scaleSource !== "reference" && (point.key === "referenceStart" || point.key === "referenceEnd")) return null;
        const placed = !!editor.points[point.key];
        return (
          <Button variant="ghost" key={point.key} className="tmi" data-step={point.key}
            role="menuitemcheckbox" aria-checked={placed} disabled={!menu.point}
            onClick={() => { if (menu.point) store.commands.placePoint(point.key, menu.point); }}>
            <span className="point-check" aria-hidden="true">{placed ? "✓" : ""}</span>
            {point.label}
          </Button>
        );
      })}
    </div>
  );
}
