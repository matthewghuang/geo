import type { AppSnapshot, AppStore } from "../app/store";
import type { PointKey } from "../domain/types";
export interface StoreProps {
  store: AppStore;
  snapshot: AppSnapshot;
}
export const pointOptions: readonly { key: PointKey; label: string }[] = [
  { key: "rear", label: "Rear axle" },
  { key: "front", label: "Front axle" },
  { key: "bb", label: "Crank spindle" },
  { key: "saddle", label: "Saddle 80 mm point" },
  { key: "tip", label: "Saddle tip" },
  { key: "headtube", label: "Head tube top" },
  { key: "bar", label: "Bar clamp centre" },
  { key: "headbottom", label: "Head tube bottom" },
  { key: "seattop", label: "Seat tube top" },
  { key: "toprear", label: "Top tube rear" },
  { key: "topfront", label: "Top tube front" },
];
export function isChoosing({ store, snapshot }: StoreProps): boolean {
  const tab = snapshot.tabs.find((tab) => tab.id === snapshot.activeId);
  return (
    !!tab &&
    !tab.scene &&
    !tab.photo &&
    !tab.pendingScene &&
    !store.runtime.img &&
    !snapshot.chartForm.open &&
    !snapshot.compare.active
  );
}
export function fmt(value: number | null | undefined): string {
  return value == null || !Number.isFinite(value)
    ? "—"
    : value.toFixed(1).replace("-", "−");
}
export function signed(value: number): string {
  return (value < 0 ? "−" : "+") + Math.abs(value).toFixed(1);
}
export function blurFocus() {
  if (document.activeElement instanceof HTMLElement)
    document.activeElement.blur();
}
