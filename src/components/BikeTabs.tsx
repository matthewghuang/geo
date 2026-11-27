import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import { blurFocus, fmt, pointOptions, type StoreProps } from "./shared";
import { Tabs } from "./material";

export function BikeTabs({ store, snapshot }: StoreProps) {
  const { tabs, activeId, compare, menu } = snapshot;
  const press = useRef<{
    timer: ReturnType<typeof setTimeout>;
    x: number;
    y: number;
  } | null>(null);
  const fired = useRef(false);
  const cancelPress = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };
  useEffect(() => cancelPress, []);
  const live = snapshot.measurements.result;
  const activeIndex = compare.active
    ? tabs.length
    : Math.max(
        0,
        tabs.findIndex((tab) => tab.id === activeId),
      );
  return (
    <div id="tabStrip">
      <Tabs
        id="bikeTabs"
        activeTabIndex={activeIndex}
        onActive={(index) => {
          if (fired.current) return;
          const tab = tabs[index];
          blurFocus();
          if (tab) store.commands.switchTab(tab.id);
          else if (compare.active && index === tabs.length)
            store.commands.enterCompare();
        }}
      >
        {tabs.map((tab) => {
          const chart = tab.scene?.version === 7;
          const e = tab.id === activeId ? live?.e : tab.scene?.results.eSTA;
          return (
            <md-primary-tab
              key={tab.id}
              data-tab-id={tab.id}
              active={!compare.active && tab.id === activeId}
              onClick={(event) => {
                if (fired.current) {
                  fired.current = false;
                  event.preventDefault();
                  event.stopPropagation();
                  return;
                }
                blurFocus();
                store.commands.switchTab(tab.id);
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                store.commands.showTabMenu(
                  tab.id,
                  event.clientX,
                  event.clientY,
                );
              }}
              onPointerDown={(event) => {
                if (event.pointerType !== "touch") return;
                cancelPress();
                fired.current = false;
                const x = event.clientX,
                  y = event.clientY;
                press.current = {
                  x,
                  y,
                  timer: setTimeout(() => {
                    fired.current = true;
                    press.current = null;
                    store.commands.showTabMenu(tab.id, x, y);
                  }, 500),
                };
              }}
              onPointerMove={(event) => {
                if (
                  press.current &&
                  Math.hypot(
                    event.clientX - press.current.x,
                    event.clientY - press.current.y,
                  ) > 10
                )
                  cancelPress();
              }}
              onPointerUp={cancelPress}
              onPointerCancel={cancelPress}
            >
              <span className="tab-lbl">
                {tab.name}
                {chart ? " · chart" : ""}
                {e == null || !Number.isFinite(e) ? "" : " - " + fmt(e) + "°"}
              </span>
              {!compare.active && tab.id === activeId && (
                <span
                  id="btnTabMenu"
                  className="tab-menu-btn"
                  role="button"
                  tabIndex={0}
                  aria-label="Bike tab menu"
                  onPointerDownCapture={(event) => event.stopPropagation()}
                  onClickCapture={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    blurFocus();
                    if (menu.tabId === tab.id) store.commands.closeMenus();
                    else {
                      const rect = event.currentTarget.getBoundingClientRect();
                      store.commands.showTabMenu(
                        tab.id,
                        rect.right - 176,
                        rect.bottom + 2,
                      );
                    }
                  }}
                  onKeyDownCapture={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      event.stopPropagation();
                      const rect = event.currentTarget.getBoundingClientRect();
                      store.commands.showTabMenu(
                        tab.id,
                        rect.right - 176,
                        rect.bottom + 2,
                      );
                    }
                  }}
                >
                  ⋮
                </span>
              )}
            </md-primary-tab>
          );
        })}
        {compare.active && (
          <md-primary-tab
            data-tab-id="compare"
            active
            onClick={() => store.commands.enterCompare()}
          >
            <span className="tab-lbl">Compare</span>
          </md-primary-tab>
        )}
      </Tabs>
      <md-outlined-button id="btnNewBike" onClick={store.commands.onNewBike}>
        + New bike
      </md-outlined-button>
      <md-outlined-button id="btnCompare" onClick={store.commands.enterCompare}>
        + Compare
      </md-outlined-button>
      <span id="tabNotice" hidden={!snapshot.notice.message}>
        {snapshot.notice.message}
      </span>
      <TabMenu store={store} snapshot={snapshot} />
    </div>
  );
}

function useMenuPosition(
  ref: RefObject<HTMLDivElement | null>,
  open: boolean,
  x: number,
  y: number,
  fixed: boolean,
  revision: string | null,
): CSSProperties {
  const [position, setPosition] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !open) return;
    const update = () => {
      const bounds = element.parentElement?.getBoundingClientRect();
      const width = fixed
        ? window.innerWidth
        : (bounds?.width ?? window.innerWidth);
      const height = fixed
        ? window.innerHeight
        : (bounds?.height ?? window.innerHeight);
      setPosition({
        left: Math.max(
          fixed ? 4 : 2,
          Math.min(x, width - element.offsetWidth - 4),
        ),
        top: Math.max(
          fixed ? 4 : 2,
          Math.min(y, height - element.offsetHeight - 4),
        ),
      });
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [ref, open, x, y, fixed, revision]);
  return position;
}

function useOutside(
  ref: RefObject<HTMLDivElement | null>,
  open: boolean,
  store: StoreProps["store"],
) {
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (
        event
          .composedPath()
          .some(
            (node) =>
              node === ref.current ||
              (node instanceof HTMLElement && node.id === "btnTabMenu"),
          )
      )
        return;
      store.commands.closeMenus();
    };
    window.addEventListener("pointerdown", dismiss);
    return () => window.removeEventListener("pointerdown", dismiss);
  }, [ref, open, store]);
}

export function TabMenu({ store, snapshot }: StoreProps) {
  const menu = snapshot.menu;
  const ref = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null);
  const open = menu.tabId !== null;
  const position = useMenuPosition(
    ref,
    open,
    menu.x,
    menu.y,
    true,
    menu.renameId,
  );
  useOutside(ref, open, store);
  useLayoutEffect(() => {
    if (menu.renameId) {
      input.current?.focus();
      input.current?.select();
    }
  }, [menu.renameId]);
  const actions = [
    { key: "rename", label: "Rename" },
    { key: "duplicate", label: "Duplicate" },
    { key: "delete", label: "Delete" },
    { key: "export-json", label: "Export JSON" },
    { key: "export-png", label: "Export PNG" },
  ];
  const act = (key: string) => {
    const id = menu.tabId;
    if (!id) return;
    if (key === "rename") {
      store.commands.beginRename(id);
      return;
    }
    if (key === "delete" && snapshot.tabs.length <= 1) {
      store.commands.deleteTab(id);
      return;
    }
    store.commands.closeMenus();
    if (key === "duplicate") store.commands.duplicateTab(id);
    else if (key === "delete") store.commands.deleteTab(id);
    else if (key === "export-json") store.commands.exportJSON(id);
    else if (key === "export-png") store.commands.exportPNG(id);
  };
  return (
    <div id="tabMenu" ref={ref} hidden={!open} style={position}>
      <input
        type="text"
        id="tabRenameInput"
        ref={input}
        hidden={!menu.renameId}
        value={menu.renameValue}
        onChange={(event) =>
          store.commands.setRenameValue(event.currentTarget.value)
        }
        onBlur={() => {
          if (store.getSnapshot().menu.renameId) store.commands.commitRename();
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            store.commands.commitRename();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            store.commands.cancelRename();
          }
        }}
      />
      {actions.map((action) => (
        <div
          key={action.key}
          className={
            "tmi" +
            (action.key === "delete" && snapshot.tabs.length <= 1
              ? " disabled"
              : "")
          }
          data-act={action.key}
          role="menuitem"
          tabIndex={0}
          onClick={() => act(action.key)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              act(action.key);
            }
          }}
        >
          {action.label}
        </div>
      ))}
    </div>
  );
}

export function ToolMenu({ store, snapshot }: StoreProps) {
  const ref = useRef<HTMLDivElement>(null);
  const menu = snapshot.menu;
  const position = useMenuPosition(ref, menu.tool, menu.x, menu.y, false, null);
  useOutside(ref, menu.tool, store);
  useLayoutEffect(() => {
    if (menu.tool) ref.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [menu.tool, menu.x, menu.y]);
  return (
    <div
      id="toolMenu"
      role="menu"
      aria-label="Place measurement point"
      hidden={!menu.tool}
      ref={ref}
      style={position}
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
      }}
    >
      {pointOptions.map((point) => {
        const placed = !!snapshot.editor.points[point.key];
        return (
          <button
            type="button"
            key={point.key}
            className="tmi"
            data-step={point.key}
            role="menuitemcheckbox"
            aria-checked={placed}
            disabled={!menu.point}
            onClick={() => {
              if (menu.point) store.commands.placePoint(point.key, menu.point);
            }}
          >
            <span className="point-check" aria-hidden="true">{placed ? "✓" : ""}</span>
            {point.label}
          </button>
        );
      })}
    </div>
  );
}
