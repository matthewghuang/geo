import type { AppSnapshot, AppStore } from "../app/store";
import type { PointKey } from "../domain/types";
export interface StoreProps {
  store: AppStore;
  snapshot: AppSnapshot;
}
export const steps: readonly { key: PointKey; id: string; label: string }[] = [
  { key: "rear", id: "btnRear", label: "Rear axle" },
  { key: "front", id: "btnFront", label: "Front axle" },
  { key: "bb", id: "btnBB", label: "Crank spindle" },
  { key: "saddle", id: "btnSaddle", label: "Saddle 80 mm point" },
  { key: "tip", id: "btnTip", label: "Saddle tip" },
  { key: "headtube", id: "btnHeadtube", label: "Head tube" },
  { key: "bar", id: "btnBar", label: "Handlebar" },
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
