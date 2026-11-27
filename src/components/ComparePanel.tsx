import { useMemo } from "react";
import { cmpCalibrated, compareModel } from "../domain/comparison";
import type { CompareValues } from "../domain/types";
import { fmt, signed, type StoreProps } from "./shared";
import { Slider, Switch } from "./material";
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
        {tabs.map((tab) => {
          const calibrated = cmpCalibrated(tab);
          const included =
            calibrated &&
            (compare.included === null || compare.included.includes(tab.id));
          return (
            <label className="cmp-inc" key={tab.id}>
              <input
                id={"cmp-inc-" + tab.id}
                type="checkbox"
                data-tab-id={tab.id}
                disabled={!calibrated}
                checked={!!included}
                onChange={(event) =>
                  commands.setCompareIncluded(
                    tab.id,
                    event.currentTarget.checked,
                  )
                }
              />
              <span>
                {tab.name}
                {tab.scene?.version === 7 ? " · chart" : ""}
                {calibrated ? "" : " · not calibrated"}
              </span>
            </label>
          );
        })}
      </div>
      <div id="cmpRefRow">
        <span className="lbl">Reference</span>
        <select
          id="cmpRef"
          value={model.refId ?? ""}
          onChange={(event) =>
            commands.setCompareReference(event.currentTarget.value)
          }
        >
          {model.drawn.map((bike) => (
            <option value={bike.id} key={bike.id}>
              {bike.name}
            </option>
          ))}
        </select>
      </div>
      <div id="cmpOverlayRow">
        <Switch
          id="cmpOverlay"
          aria-label="Photo overlay"
          selected={compare.overlay}
          onSelected={commands.setCompareOverlay}
        />
        <span className="lbl">Photo overlay</span>
        <span className="lbl">opacity</span>
        <Slider
          id="cmpOpacity"
          min={0}
          max={1}
          step={0.05}
          value={compare.opacity}
          aria-label="Overlay opacity"
          onValue={commands.setCompareOpacity}
        />
      </div>
      <div id="cmpAlign">BB-aligned · axle horizontal · shared mm scale</div>
      <div id="cmpLegendWrap">
        <table id="cmpLegend">
          <thead>
            <tr>
              <th className="cmp-sw" />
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
                  <td className="cmp-sw" style={{ background: bike.color }} />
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
                  <td className="cmp-sw" style={{ background: bike.color }} />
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
