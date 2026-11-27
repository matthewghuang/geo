import {
  useEffect,
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type RefObject,
} from "react";
import type { MdSwitch } from "@material/web/switch/switch.js";
import type { MdSlider } from "@material/web/slider/slider.js";
import type { MdOutlinedTextField } from "@material/web/textfield/outlined-text-field.js";
import type { MdFilterChip } from "@material/web/chips/filter-chip.js";
import type { MdTabs } from "@material/web/tabs/tabs.js";

function useNative<T extends HTMLElement>(
  ref: RefObject<T | null>,
  name: string,
  callback: (element: T) => void,
) {
  const latest = useRef(callback);
  useLayoutEffect(() => {
    latest.current = callback;
  }, [callback]);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const listener = (event: Event) => {
      if (event.currentTarget === element) latest.current(element);
    };
    element.addEventListener(name, listener);
    return () => element.removeEventListener(name, listener);
  }, [ref, name]);
}

export function Switch({
  selected,
  onSelected,
  ...props
}: Omit<ComponentProps<"md-switch">, "onChange"> & {
  selected: boolean;
  onSelected: (selected: boolean) => void;
}) {
  const ref = useRef<MdSwitch>(null);
  useLayoutEffect(() => {
    if (ref.current) ref.current.selected = selected;
  }, [selected]);
  useNative(ref, "change", (element) => onSelected(element.selected));
  return <md-switch {...props} ref={ref} selected={selected} />;
}

export function Slider({
  value,
  onValue,
  ...props
}: Omit<ComponentProps<"md-slider">, "onInput"> & {
  value: number;
  onValue: (value: number) => void;
}) {
  const ref = useRef<MdSlider>(null);
  useLayoutEffect(() => {
    if (ref.current) ref.current.value = value;
  }, [value]);
  useNative(ref, "input", (element) => {
    if (element.value !== undefined) onValue(Number(element.value));
  });
  return <md-slider {...props} ref={ref} value={value} />;
}

export function TextField({
  value,
  onValue,
  ...props
}: Omit<ComponentProps<"md-outlined-text-field">, "onInput"> & {
  value: string;
  onValue: (value: string) => void;
}) {
  const ref = useRef<MdOutlinedTextField>(null);
  useLayoutEffect(() => {
    if (ref.current && ref.current.value !== value) ref.current.value = value;
  }, [value]);
  useNative(ref, "input", (element) => onValue(element.value));
  return <md-outlined-text-field {...props} ref={ref} value={value} />;
}

export function Chip({
  selected = false,
  ...props
}: ComponentProps<"md-filter-chip">) {
  const ref = useRef<MdFilterChip>(null);
  useLayoutEffect(() => {
    if (ref.current) ref.current.selected = selected;
  }, [selected]);
  useNative(ref, "change", (element) => {
    element.selected = selected;
  });
  return <md-filter-chip {...props} ref={ref} selected={selected} />;
}

export function Tabs({
  activeTabIndex,
  onActive,
  ...props
}: ComponentProps<"md-tabs"> & {
  activeTabIndex: number;
  onActive: (index: number) => void;
}) {
  const ref = useRef<MdTabs>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    let attached = true;
    const applySelection = () => {
      if (!attached) return;
      element.activeTabIndex = activeTabIndex;
      // Material skips activation when its first active tab already matches.
      // Explicit host properties also clear stale selection after insertion.
      const tabs = element.tabs;
      for (let index = 0; index < tabs.length; index++) {
        const tab = tabs[index];
        tab.active = index === activeTabIndex;
        tab.tabIndex = tab.active ? 0 : -1;
      }
    };
    applySelection();
    void element.updateComplete.then(applySelection);
    return () => { attached = false; };
  }, [activeTabIndex, props.children]);
  useNative(ref, "change", (element) => onActive(element.activeTabIndex));
  return <md-tabs {...props} ref={ref} />;
}
