import { useMemo } from "react";
import { cmpCalibrated, compareModel } from "../domain/comparison";
import type { CompareValues } from "../domain/types";
import { fmt, signed, type StoreProps } from "./shared";
import { Checkbox } from "./ui/checkbox";
import { Label } from "./ui/label";
import { NativeSelect, NativeSelectOption } from "./ui/native-select";
import { Slider } from "./ui/slider";
import { Switch } from "./ui/switch";
type Metric = {
  key: keyof CompareValues;
  label: string;
  increase: string;
  decrease: string;
  summary?: boolean;
};

const groups: readonly { name: string; metrics: readonly Metric[] }[] = [
  {
    name: "Frame",
    metrics: [
      { key: "seatTubeAngleDeg", label: "Seat-tube angle (STA)", increase: "steeper", decrease: "slacker" },
      { key: "seatTubeLengthMm", label: "Seat-tube length", increase: "longer", decrease: "shorter" },
      { key: "bbDropMm", label: "BB drop", increase: "more drop", decrease: "less drop" },
      { key: "chainstayMm", label: "Chainstay length", increase: "longer", decrease: "shorter" },
      { key: "headTubeAngleDeg", label: "Head-tube angle", increase: "steeper", decrease: "slacker" },
      { key: "headtubeReachMm", label: "Frame reach", increase: "longer", decrease: "shorter", summary: true },
      { key: "headtubeStackMm", label: "Frame stack", increase: "higher", decrease: "lower", summary: true },
    ],
  },
  {
    name: "Saddle",
    metrics: [
      { key: "diagonalMm", label: "BB → saddle distance", increase: "longer", decrease: "shorter", summary: true },
      { key: "setbackMm", label: "Saddle setback", increase: "farther back", decrease: "farther forward", summary: true },
      { key: "eSTA", label: "Saddle eSTA", increase: "steeper", decrease: "slacker" },
      { key: "tipSetbackMm", label: "Saddle-tip setback", increase: "farther back", decrease: "farther forward" },
      { key: "tipHeightMm", label: "BB → saddle-tip distance", increase: "longer", decrease: "shorter" },
    ],
  },
  {
    name: "Handlebar",
    metrics: [
      { key: "barStackMm", label: "Handlebar stack", increase: "higher", decrease: "lower", summary: true },
      { key: "barReachMm", label: "Handlebar reach", increase: "farther forward", decrease: "closer", summary: true },
    ],
  },
];

function unit(metric: Metric): string {
  return metric.key === "eSTA" || metric.key.endsWith("AngleDeg") ? "°" : " mm";
}

function difference(metric: Metric, value: number | null | undefined, reference: number | null | undefined): string {
  if (value == null) return "Not measured";
  if (reference == null) return "Not measured on reference";
  const delta = Math.round((value - reference) * 10) / 10;
  if (delta === 0) return "Same as reference";
  return `${fmt(Math.abs(delta))}${unit(metric)} ${delta > 0 ? metric.increase : metric.decrease}`;
}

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
      {model.drawn.length < 2 && (
        <p className="cmp-note">Select at least two calibrated bikes to compare differences.</p>
      )}
      <div id="cmpCards">
        {model.bikes.map((bike) => {
          const excluded = model.excluded.some(
            (item) => item.id === bike.id && item.reason === "not calibrated",
          );
          if (!bike.included && !excluded) return null;
          const isReference = bike.id === ref?.id;
          return (
            <article
              className={`cmp-card${excluded ? " cmp-excluded" : ""}`}
              key={bike.id}
              data-tab-id={bike.id}
              data-color={bike.color}
              aria-labelledby={`cmp-bike-${bike.id}`}
            >
              <header className="cmp-card-header">
                <span className="cmp-sw" style={{ backgroundColor: bike.color }} aria-hidden="true" />
                <h4 className="cmp-name" id={`cmp-bike-${bike.id}`}>{bike.name}</h4>
                {isReference && <span className="cmp-badge">Reference</span>}
              </header>
              {excluded ? (
                <p className="cmp-note">Excluded — not calibrated</p>
              ) : (
                <>
                  {!isReference && (
                    <>
                      <p className="cmp-note">Compared with {ref?.name}</p>
                      <dl className="cmp-summary">
                        {groups.map((group) => (
                          <div key={group.name}>
                            <dt>{group.name}</dt>
                            <dd>
                              {group.metrics.filter((metric) => metric.summary).map((metric) => (
                                <p key={metric.key}>
                                  <span>{metric.label}: </span>
                                  <strong>{difference(metric, bike.values?.[metric.key], ref?.values?.[metric.key])}</strong>
                                </p>
                              ))}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </>
                  )}
                  <details className="cmp-details">
                    <summary>All measurements</summary>
                    {!isReference && <p className="cmp-note">Value · difference vs {ref?.name}</p>}
                    {groups.map((group) => {
                      const measurements = (
                        <dl>
                          {group.metrics.map((metric) => {
                            const value = bike.values?.[metric.key];
                            const refValue = ref?.values?.[metric.key];
                            return (
                              <div className="cmp-measurement" key={metric.key}>
                                <dt>{metric.label}</dt>
                                <dd>
                                  <span data-metric={metric.key}>
                                    {value == null ? "Not measured" : fmt(value) + unit(metric)}
                                  </span>
                                  {!isReference && (
                                    <span className="cmp-delta" data-delta-metric={metric.key}>
                                      {value == null
                                        ? "Not measured"
                                        : refValue == null
                                          ? "Not measured on reference"
                                          : signed(Math.round((value - refValue) * 10) / 10) + unit(metric)}
                                    </span>
                                  )}
                                </dd>
                              </div>
                            );
                          })}
                        </dl>
                      );
                      return group.name === "Saddle" ? (
                        <details className="cmp-saddle" key={group.name}>
                          <summary>Saddle</summary>
                          <section aria-label="Saddle measurements">{measurements}</section>
                        </details>
                      ) : (
                        <section key={group.name} aria-label={`${group.name} measurements`}>
                          <h5>{group.name}</h5>
                          {measurements}
                        </section>
                      );
                    })}
                  </details>
                </>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
