import { useMemo } from "react";
import { cmpCalibrated, compareModel } from "../domain/comparison";
import type { CompareValues } from "../domain/types";
import { fmt, signed, type StoreProps } from "./shared";
import { Checkbox } from "./ui/checkbox";
import { Label } from "./ui/label";
import { NativeSelect, NativeSelectOption } from "./ui/native-select";
import { Slider } from "./ui/slider";
import { Switch } from "./ui/switch";
const metrics: readonly (keyof CompareValues)[] = [
  "eSTA",
  "diagonalMm",
  "setbackMm",
  "tipSetbackMm",
  "tipHeightMm",
  "headtubeStackMm",
  "headtubeReachMm",
  "barStackMm",
  "barReachMm",
];
const headings = [
  "eSTA",
  "diag",
  "setback",
  "tip s",
  "tip h",
  "HT stk",
  "HT rch",
  "bar stk",
  "bar rch",
];

export function ComparePanel({ store, snapshot }: StoreProps) {
  const { compare, tabs } = snapshot;
  const commands = store.commands;
  const model = useMemo(
    () =>
      compareModel(tabs, {
        included: compare.included,
        reference: compare.refId,
        overlay: compare.overlay,
        opacity: compare.opacity,
        alignMode: compare.alignMode,
      }),
    [tabs, compare],
  );
  const ref = model.drawn.find((bike) => bike.id === model.refId);
  return (
    <div id="comparePanel" hidden={!compare.active}>
      <h3>Compare</h3>
      <div id="cmpBikes">
        {model.bikes.map((bike) => {
          const tab = bike.tab;
          const calibrated = cmpCalibrated(tab);
          const included =
            calibrated &&
            (compare.included === null || compare.included.includes(tab.id));
          return (
            <div className="cmp-inc" key={tab.id}>
              <Checkbox
                id={"cmp-inc-" + tab.id}
                data-tab-id={tab.id}
                disabled={!calibrated}
                checked={!!included}
                onCheckedChange={(checked) =>
                  commands.setCompareIncluded(tab.id, checked === true)
                }
              />
              <Label htmlFor={"cmp-inc-" + tab.id}>
                <span className="cmp-sw" style={{ backgroundColor: bike.color }} aria-hidden="true" />
                <span>
                  {tab.name}
                  {tab.scene?.version === 7 ? " · chart" : ""}
                  {calibrated ? "" : " · not calibrated"}
                </span>
              </Label>
            </div>
          );
        })}
      </div>
      <div id="cmpRefRow">
        <Label className="lbl" htmlFor="cmpRef">Reference</Label>
        <NativeSelect
          id="cmpRef"
          value={model.refId ?? ""}
          onChange={(event) =>
            commands.setCompareReference(event.currentTarget.value)
          }
        >
          {model.drawn.map((bike) => (
            <NativeSelectOption value={bike.id} key={bike.id}>
              {bike.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      <div id="cmpOverlayRow">
        <Switch
          id="cmpOverlay"
          aria-label="Photo overlay"
          checked={compare.overlay}
          onCheckedChange={commands.setCompareOverlay}
        />
        <span className="lbl">Photo overlay</span>
        <span className="lbl">opacity</span>
        <Slider
          id="cmpOpacity"
          min={0}
          max={1}
          step={0.05}
          value={[compare.opacity]}
          aria-label="Overlay opacity"
          onValueChange={(value) => commands.setCompareOpacity(value[0])}
        />
      </div>
      <div id="cmpAlign">BB-aligned · axle horizontal · shared mm scale</div>
      <div id="cmpLegendWrap">
        <table id="cmpLegend">
          <thead>
            <tr>
              <th aria-label="Color" />
              <th className="cmp-name">bike</th>
              {headings.map((heading) => (
                <th key={heading}>{heading}</th>
              ))}
              <th>Δ vs ref</th>
            </tr>
          </thead>
          <tbody>
            {model.bikes.map((bike) =>
              bike.included ? (
                <tr key={bike.id} data-tab-id={bike.id} data-color={bike.color}>
                  <td>
                    <span className="cmp-sw" style={{ backgroundColor: bike.color }} aria-hidden="true" />
                  </td>
                  <td className="cmp-name">{bike.name}</td>
                  {metrics.map((metric) => (
                    <td key={metric} data-metric={metric}>
                      {fmt(bike.values?.[metric])}
                      {metric === "eSTA" && bike.values?.[metric] != null
                        ? "°"
                        : ""}
                    </td>
                  ))}
                  <td className="cmp-delta">
                    {metrics.map((metric) => {
                      const value = bike.values?.[metric],
                        refValue = ref?.values?.[metric];
                      return (
                        <span key={metric} data-delta-metric={metric}>
                          {bike.id !== ref?.id &&
                          value != null &&
                          refValue != null
                            ? signed(value - refValue) +
                              (metric === "eSTA" ? "°" : "")
                            : "—"}
                        </span>
                      );
                    })}
                  </td>
                </tr>
              ) : model.excluded.some(
                  (item) =>
                    item.id === bike.id && item.reason === "not calibrated",
                ) ? (
                <tr
                  className="cmp-excluded"
                  key={bike.id}
                  data-tab-id={bike.id}
                  data-color={bike.color}
                >
                  <td>
                    <span className="cmp-sw" style={{ backgroundColor: bike.color }} aria-hidden="true" />
                  </td>
                  <td className="cmp-name">{bike.name}</td>
                  <td colSpan={metrics.length + 1}>
                    excluded — not calibrated
                  </td>
                </tr>
              ) : null,
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
