import { useEffect, useMemo, useRef, useState } from "react";
import type { GeometryField } from "../domain/types";
import { build, fields } from "../domain/chart-geometry";
import { ChartDiagram } from "./ChartDiagram";
import { AiSettings } from "./AiSettings";
import { ChartAiImport } from "./ChartAiImport";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Textarea } from "./ui/textarea";
import { Toggle } from "./ui/toggle";
import { fmt, type StoreProps } from "./shared";

type Field = {
  key: GeometryField;
  label: string;
  placeholder: string;
  min?: number;
  max?: number;
  required?: boolean;
  after?: string;
};
const groups: readonly {
  title: string;
  before?: string;
  after?: string;
  fields: readonly Field[];
}[] = [
  {
    title: "Frame position",
    fields: [
      {
        key: "stackMm",
        label: "Stack (mm) *",
        placeholder: "e.g. 560",
        min: 1,
        required: true,
      },
      { key: "reachMm", label: "Reach (mm)", placeholder: "e.g. 385", min: 1 },
    ],
    after:
      "Stack and reach locate the top centre of the head tube relative to the BB. If reach is missing, enter effective top tube and seat-tube angle below instead.",
  },
  {
    title: "Axles & BB",
    fields: [
      {
        key: "wheelbaseMm",
        label: "Wheelbase (mm) *",
        placeholder: "e.g. 1000",
        min: 1,
        required: true,
      },
      {
        key: "chainstayMm",
        label: "Chainstay length (mm) *",
        placeholder: "e.g. 410",
        min: 1,
        required: true,
        after:
          "Straight-line distance from BB centre to rear axle, not its horizontal projection.",
      },
      {
        key: "bbDropMm",
        label: "BB drop (mm) *",
        placeholder: "e.g. 70",
        required: true,
        after:
          "Positive = BB below the axles; negative = BB rise. Equal-height axles assumed.",
      },
    ],
  },
  {
    title: "Tube dimensions (optional)",
    fields: [
      {
        key: "seatTubeAngleDeg",
        label: "Seat-tube angle (°)",
        placeholder: "e.g. 73.5",
        min: 0,
        max: 90,
      },
      {
        key: "seatTubeLengthMm",
        label: "Seat-tube length (mm)",
        placeholder: "e.g. 520",
        min: 1,
        after:
          "Length from BB centre to top centre, along the seat tube. Requires its angle.",
      },
      {
        key: "headTubeAngleDeg",
        label: "Head-tube angle (°)",
        placeholder: "e.g. 73",
        min: 0,
        max: 90,
      },
      {
        key: "headTubeLengthMm",
        label: "Head-tube length (mm)",
        placeholder: "e.g. 150",
        min: 1,
        after: "Length along the steering axis. Requires its angle.",
      },
      {
        key: "effectiveTopTubeMm",
        label: "Effective / horizontal top tube (mm)",
        placeholder: "e.g. 550",
        min: 1,
      },
    ],
    after:
      "Reach fallback: top tube − stack / tan(seat-tube angle). Assumes the seat axis passes through the BB and top tube is measured at head-tube-top height. Explicit reach takes precedence; check the manufacturer's measurement convention.",
  },
  {
    title: "Headset & stem (optional)",
    fields: [
      {
        key: "headsetTopStackMm",
        label: "Headset top stack (mm)",
        placeholder: "e.g. 10",
        min: 0,
      },
      {
        key: "headsetSpacerStackMm",
        label: "Headset spacer stack (mm)",
        placeholder: "e.g. 20",
        min: 0,
      },
      {
        key: "stemStackMm",
        label: "Stem stack (mm)",
        placeholder: "e.g. 40",
        min: 0,
      },
      {
        key: "stemAngleDeg",
        label: "Stem angle (°)",
        placeholder: "e.g. -6",
        min: -89,
        max: 89,
      },
      {
        key: "stemLengthMm",
        label: "Stem length (mm)",
        placeholder: "e.g. 100",
        min: 1,
      },
    ],
    after:
      "Measured along the steering axis from the top of the head tube. Stem angle is relative to perpendicular to the steerer (−17° is horizontal on a 73° head tube). Requires head-tube angle. Derives handlebar clamp stack and reach unless explicit handlebar coordinates are entered below.",
  },
  {
    title: "Saddle position (optional)",
    before:
      "A frame's seat-tube angle is not saddle eSTA. Leave these blank unless you know the saddle's actual 80 mm-point position. No fit is inferred from the frame chart.",
    fields: [
      {
        key: "saddleDiagonalMm",
        label: "BB → saddle 80 mm-point diagonal (mm)",
        placeholder: "e.g. 700",
        min: 1,
      },
      {
        key: "saddleAngleDeg",
        label: "Saddle eSTA (°)",
        placeholder: "e.g. 76",
        min: 0,
        max: 180,
      },
    ],
    after:
      "Enter both. eSTA is measured up from the rearward horizontal, through the BB.",
  },
  {
    title: "Handlebar position (optional)",
    fields: [
      {
        key: "barStackMm",
        label: "Handlebar stack (mm)",
        placeholder: "e.g. 620",
        min: 1,
      },
      {
        key: "barReachMm",
        label: "Handlebar reach (mm)",
        placeholder: "e.g. 475",
      },
    ],
    after:
      "Enter both relative to the BB. Use the same bar reference point as on your photo bike. Explicit handlebar stack and reach override the stem-derived clamp position.",
  },
];

export function ChartPanel({ store, snapshot }: StoreProps) {
  const { chartForm, editor, compare } = snapshot;
  const chart = !compare.active ? editor.chartScene : null;
  const input = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [mode, setMode] = useState<"frame" | "fit">("frame");
  const [activeField, setActiveField] = useState<GeometryField | null>(null);
  const [geometryJSON, setGeometryJSON] = useState("");
  const preview = useMemo(() => {
    if (!chartForm.open) return { scene: null, error: "" };
    try {
      return {
        scene: build(Object.fromEntries(fields.map((key) => {
          const raw = (chartForm.values[key] || "").trim();
          return [key, raw === "" ? null : Number(raw)];
        }))),
        error: "",
      };
    } catch (error) {
      return {
        scene: null,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }, [chartForm.open, chartForm.values]);
  function selectField(key: GeometryField) {
    const field = form.current?.elements.namedItem(key);
    if (field instanceof HTMLInputElement) {
      field.focus();
      field.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }
  useEffect(() => {
    if (chartForm.open) input.current?.focus();
  }, [chartForm.open, chartForm.editId]);
  useEffect(() => {
    setActiveField(null);
    setMode("frame");
    setGeometryJSON("");
  }, [chartForm.editId]);
  const g = chart?.geometry;
  const summary =
    chart && g
      ? [
          `Frame stack / reach: ${fmt(g.stackMm)} / ${fmt(chart.results.headtubeReachMm)} mm`,
          `Wheelbase: ${fmt(g.wheelbaseMm)} mm`,
          `Chainstay: ${fmt(g.chainstayMm)} mm · BB drop: ${fmt(g.bbDropMm)} mm`,
          ...(g.seatTubeAngleDeg == null
            ? []
            : [
                `Frame seat-tube angle: ${fmt(g.seatTubeAngleDeg)}° (not saddle eSTA)`,
              ]),
          ...(g.headTubeAngleDeg == null
            ? []
            : [`Head-tube angle: ${fmt(g.headTubeAngleDeg)}°`]),
          ...(g.headsetTopStackMm == null &&
          g.headsetSpacerStackMm == null &&
          g.stemStackMm == null
            ? []
            : [
                `Steerer stack: headset ${fmt(g.headsetTopStackMm ?? 0)} · spacers ${fmt(g.headsetSpacerStackMm ?? 0)} · stem ${fmt(g.stemStackMm ?? 0)} mm`,
              ]),
          ...(g.stemLengthMm == null
            ? []
            : [
                `Stem: ${fmt(g.stemLengthMm)} mm · ${fmt(g.stemAngleDeg)}°`,
              ]),
          g.saddleAngleDeg == null
            ? "Saddle eSTA: — (position not supplied)"
            : `Saddle eSTA: ${fmt(g.saddleAngleDeg)}° · diagonal: ${fmt(g.saddleDiagonalMm)} mm`,
          chart.results.barStackMm == null
            ? "Handlebar position: — (not supplied)"
            : `Bar stack / reach: ${fmt(chart.results.barStackMm)} / ${fmt(chart.results.barReachMm)} mm${g.barStackMm == null ? " (from stem)" : ""}`,
        ].join("\n")
      : "";
  return (
    <section
      id="chartPanel"
      className={chartForm.open ? "chart-editor" : undefined}
      hidden={!chart && !chartForm.open}
      aria-labelledby="chartHeading"
    >
      {chartForm.open && (
        <div className="chart-preview">
          <header className="chart-preview-heading">
            <div>
              <span className="chart-eyebrow">Geometry workbench</span>
              <h2>{chartForm.name.trim() || "Untitled bike"}</h2>
              <p>Click a dimension to edit it. Distances in mm, angles in degrees.</p>
            </div>
            <div className="chart-modes" role="group" aria-label="Diagram dimensions">
              <Toggle pressed={mode === "frame"} onPressedChange={(pressed) => setMode(pressed ? "frame" : "fit")}>
                Frame geometry
              </Toggle>
              <Toggle pressed={mode === "fit"} onPressedChange={(pressed) => setMode(pressed ? "fit" : "frame")}>
                Bike fit
              </Toggle>
            </div>
          </header>
          <ChartDiagram
            scene={preview.scene}
            values={chartForm.values}
            mode={mode}
            activeField={activeField}
            onSelect={selectField}
          />
          <div className="chart-preview-status" role="status">
            <strong>{preview.scene ? "Live preview" : "Measurement guide — not your geometry"}</strong>
            <span>
              {preview.scene
                ? "To scale · BB origin · level axles. Only supplied tube and fit positions are drawn."
                : `${preview.error} The guide shows where dimensions are measured; no example values are saved.`}
            </span>
            <span className="chart-pan-hint">Scroll the diagram to see all dimensions.</span>
          </div>
        </div>
      )}
      <div className="chart-inputs">
      <h3 id="chartHeading">{chartForm.open ? "Enter measurements" : "Geometry chart"}</h3>
      <p>
        {chartForm.open
          ? "Copy one frame size. Required fields are marked *. Changes stay in this draft until saved."
          : "Frame geometry and optional fit positions, relative to the BB."}
      </p>
      <div id="chartSummary" hidden={!g || chartForm.open}>
        {summary}
      </div>
      <p id="chartNotice" className="warn" role="status">
        {chart ? snapshot.warning : ""}
      </p>
      <form
        id="chartForm"
        noValidate
        hidden={!chartForm.open}
        ref={form}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            event.target instanceof HTMLInputElement
          ) {
            event.preventDefault();
            if (!event.target.closest("[data-ai-settings]")) {
              store.commands.saveChartForm();
            }
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          store.commands.saveChartForm();
        }}
      >
        <div className="chart-fields">
          <div>
            <Label htmlFor="chartName">Bike name / frame size</Label>
            <Input
              id="chartName"
              name="name"
              type="text"
              maxLength={120}
              placeholder="e.g. Endurance — size 54"
              ref={input}
              value={chartForm.name}
              onChange={(event) =>
                store.commands.setChartName(event.currentTarget.value)
              }
            />
          </div>
          <AiSettings store={store} snapshot={snapshot} />
          <ChartAiImport store={store} snapshot={snapshot} />
          <details>
            <summary>Dev: import geometry JSON</summary>
            <p id="geometryJSONHelp">
              Paste the screenshot extraction response or a geometry object.
              Lengths use mm; angles use degrees. Metadata is ignored.
              Load it into this form, review the measurements, then save.
              Loading replaces all measurement fields, including blanks.
            </p>
            <div>
              <Label htmlFor="geometryJSON">Geometry JSON</Label>
              <Textarea
                id="geometryJSON"
                name="geometryJSON"
                rows={10}
                spellCheck={false}
                aria-describedby="geometryJSONHelp"
                value={geometryJSON}
                onChange={(event) => setGeometryJSON(event.currentTarget.value)}
              />
            </div>
            <Button variant="outline" type="button" onClick={() => store.commands.loadChartJSON(geometryJSON)}>
              Load JSON into form
            </Button>
          </details>
          {groups.map((group) => (
            <fieldset key={group.title}>
              <legend>{group.title}</legend>
              {group.before && <small>{group.before}</small>}
              <div className="chart-field-grid">
                {group.fields.map((field) => (
                  <div
                    key={field.key}
                    className={activeField === field.key ? "chart-field is-active" : "chart-field"}
                  >
                    <div>
                      <Label htmlFor={`chart-${field.key}`}>{field.label}</Label>
                      <Input
                        id={`chart-${field.key}`}
                        name={field.key}
                        type="number"
                        min={field.min}
                        max={field.max}
                        step="any"
                        required={field.required}
                        placeholder={field.placeholder}
                        value={chartForm.values[field.key] ?? ""}
                        onFocus={() => {
                          setActiveField(field.key);
                          setMode(/^(saddle|bar|headset|stem)/.test(field.key) ? "fit" : "frame");
                        }}
                        onChange={(event) =>
                          store.commands.setChartField(
                            field.key,
                            event.currentTarget.validity.badInput
                              ? "invalid"
                              : event.currentTarget.value,
                          )
                        }
                      />
                    </div>
                    {field.after && <small>{field.after}</small>}
                  </div>
                ))}
              </div>
              {group.after && (
                <details>
                  <summary>Measurement notes</summary>
                  <small>{group.after}</small>
                </details>
              )}
            </fieldset>
          ))}
        </div>
        <div className="chart-form-footer">
          <p id="chartError" role="alert">
            {chartForm.error}
          </p>
          <div className="chart-actions">
            <Button id="btnSaveChart" type="submit">
              {chart ? "Save geometry" : "Add chart bike"}
            </Button>
            <Button
              id="btnCancelChart"
              variant="outline"
              type="button"
              onClick={store.commands.closeChartForm}
            >
              Cancel
            </Button>
          </div>
        </div>
      </form>
      </div>
    </section>
  );
}
