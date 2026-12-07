import { useEffect, useMemo, useRef, useState } from "react";
import { cmpCalibrated, compareModel } from "../domain/comparison";
import type { ChartSceneV7, CompareValues, FitField, GeometryInputs } from "../domain/types";
import { fmt, signed, type StoreProps } from "./shared";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Input } from "./ui/input";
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

type EditableFitField = Exclude<FitField, "barStackMm" | "barReachMm">;

const COCKPIT_FIELDS: readonly {
  key: EditableFitField;
  label: string;
  placeholder: string;
  min?: number;
  max?: number;
  step?: number;
}[] = [
  { key: "headsetTopStackMm", label: "Headset top (mm)", placeholder: "10", min: 0, step: 1 },
  { key: "headsetSpacerStackMm", label: "Spacers (mm)", placeholder: "20", min: 0, step: 5 },
  { key: "stemStackMm", label: "Stem stack (mm)", placeholder: "40", min: 0, step: 1 },
  { key: "stemAngleDeg", label: "Stem angle (°)", placeholder: "-6", min: -89, max: 89, step: 1 },
  { key: "stemLengthMm", label: "Stem length (mm)", placeholder: "100", min: 1, step: 5 },
];

const SADDLE_FIELDS: readonly {
  key: EditableFitField;
  label: string;
  placeholder: string;
  min?: number;
  max?: number;
  step?: number;
}[] = [
  { key: "saddleDiagonalMm", label: "BB → saddle (mm)", placeholder: "700", min: 1, step: 1 },
  { key: "saddleAngleDeg", label: "Saddle eSTA (°)", placeholder: "76", min: 0, max: 180, step: 0.5 },
];

const ALL_FIT_FIELDS: readonly FitField[] = [
  "headsetTopStackMm",
  "headsetSpacerStackMm",
  "stemStackMm",
  "stemAngleDeg",
  "stemLengthMm",
  "saddleDiagonalMm",
  "saddleAngleDeg",
  "barStackMm",
  "barReachMm",
];

function pickFit(g: GeometryInputs): Record<FitField, number | null> {
  return Object.fromEntries(ALL_FIT_FIELDS.map((k) => [k, g[k]])) as Record<FitField, number | null>;
}

function fitDraft(g: GeometryInputs): Record<EditableFitField, string> {
  return Object.fromEntries(
    [...COCKPIT_FIELDS, ...SADDLE_FIELDS].map((f) => [f.key, g[f.key] == null ? "" : String(g[f.key])]),
  ) as Record<EditableFitField, string>;
}

function CompareFitEditor({
  bikeId,
  scene,
  onUpdate,
}: {
  bikeId: string;
  scene: ChartSceneV7;
  onUpdate: (id: string, patch: Partial<Record<FitField, number | null>>) => string | null;
}) {
  const initial = useRef<Record<FitField, number | null>>(pickFit(scene.geometry));
  const [draft, setDraft] = useState<Record<EditableFitField, string>>(() => fitDraft(scene.geometry));
  const [error, setError] = useState("");
  const g = scene.geometry;

  useEffect(() => {
    if (!error) setDraft(fitDraft(scene.geometry));
  }, [scene.geometry]);

  const hasHta = g.headTubeAngleDeg != null;
  const hasManualBar = g.barStackMm != null || g.barReachMm != null;
  const dirty = ALL_FIT_FIELDS.some((k) => g[k] !== initial.current[k]);

  function applyDraft(next: Record<EditableFitField, string>, extra: Partial<Record<FitField, number | null>> = {}) {
    setDraft(next);
    const patch: Partial<Record<FitField, number | null>> = { ...extra };
    for (const f of [...COCKPIT_FIELDS, ...SADDLE_FIELDS]) {
      const raw = next[f.key].trim();
      patch[f.key] = raw === "" ? null : Number(raw);
    }
    setError(onUpdate(bikeId, patch) ?? "");
  }

  function handleReset() {
    const err = onUpdate(bikeId, initial.current);
    setError(err ?? "");
    if (!err) {
      setDraft(
        Object.fromEntries(
          [...COCKPIT_FIELDS, ...SADDLE_FIELDS].map((f) => [
            f.key,
            initial.current[f.key] == null ? "" : String(initial.current[f.key]),
          ]),
        ) as Record<EditableFitField, string>,
      );
    }
  }

  function renderGrid(fields: typeof COCKPIT_FIELDS, disabled = false) {
    return (
      <div className="cmp-fit-grid">
        {fields.map((field) => {
          const id = `cmp-fit-${bikeId}-${field.key}`;
          return (
            <div className="cmp-fit-field" key={field.key}>
              <Label htmlFor={id}>{field.label}</Label>
              <Input
                id={id}
                type="number"
                min={field.min}
                max={field.max}
                step={field.step ?? "any"}
                placeholder={field.placeholder}
                disabled={disabled}
                value={draft[field.key]}
                onChange={(event) => {
                  const value = event.currentTarget.validity.badInput
                    ? "invalid"
                    : event.currentTarget.value;
                  applyDraft({ ...draft, [field.key]: value });
                }}
              />
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <details className="cmp-fit">
      <summary>Adjust fit</summary>
      <div className="cmp-fit-body">
        <h5>Headset &amp; stem</h5>
        {!hasHta && (
          <p className="cmp-note">Head-tube angle required for headset &amp; stem.</p>
        )}
        {hasManualBar && (
          <div className="cmp-fit-override">
            <p className="cmp-note">Manual handlebar stack/reach override stem.</p>
            <Button
              type="button"
              variant="outline"
              onClick={() => applyDraft(draft, { barStackMm: null, barReachMm: null })}
            >
              Use stem
            </Button>
          </div>
        )}
        {renderGrid(COCKPIT_FIELDS, !hasHta)}
        <h5>Saddle</h5>
        {renderGrid(SADDLE_FIELDS)}
        <p className="cmp-fit-error" role="alert">{error}</p>
        <div className="cmp-fit-actions">
          <Button type="button" variant="outline" disabled={!dirty} onClick={handleReset}>
            Reset
          </Button>
        </div>
      </div>
    </details>
  );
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
                  {bike.scene?.version === 7 && (
                    <CompareFitEditor
                      bikeId={bike.id}
                      scene={bike.scene}
                      onUpdate={commands.updateCompareFit}
                    />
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
