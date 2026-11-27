import { useEffect, useRef } from "react";
import type { GeometryField } from "../domain/types";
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
      "Enter both relative to the BB. Use the same bar reference point as on your photo bike. Frame stack/reach do not include headset, spacers or stem.",
  },
];

export function ChartPanel({ store, snapshot }: StoreProps) {
  const { chartForm, editor, compare } = snapshot;
  const chart = !compare.active ? editor.chartScene : null;
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (chartForm.open) input.current?.focus();
  }, [chartForm.open]);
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
          g.saddleAngleDeg == null
            ? "Saddle eSTA: — (position not supplied)"
            : `Saddle eSTA: ${fmt(g.saddleAngleDeg)}° · diagonal: ${fmt(g.saddleDiagonalMm)} mm`,
          g.barStackMm == null
            ? "Handlebar position: — (not supplied)"
            : `Bar stack / reach: ${fmt(g.barStackMm)} / ${fmt(g.barReachMm)} mm`,
        ].join("\n")
      : "";
  return (
    <section
      id="chartPanel"
      hidden={!chart && !chartForm.open}
      aria-labelledby="chartHeading"
    >
      <h3 id="chartHeading">Geometry chart</h3>
      <p>
        Copy the dimensions for one frame size. Distances in mm, angles in
        degrees. Compare uses the same BB origin and horizontal axle datum as
        your photo bikes.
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
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            event.target instanceof HTMLInputElement
          ) {
            event.preventDefault();
            store.commands.saveChartForm();
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          store.commands.saveChartForm();
        }}
      >
        <label>
          Bike name / frame size
          <input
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
        </label>
        {groups.map((group) => (
          <fieldset key={group.title}>
            <legend>{group.title}</legend>
            {group.before && <small>{group.before}</small>}
            {group.fields.map((field) => (
              <div key={field.key}>
                <label>
                  {field.label}
                  <input
                    name={field.key}
                    type="number"
                    min={field.min}
                    max={field.max}
                    step="any"
                    required={field.required}
                    placeholder={field.placeholder}
                    value={chartForm.values[field.key] ?? ""}
                    onChange={(event) =>
                      store.commands.setChartField(
                        field.key,
                        event.currentTarget.validity.badInput
                          ? "invalid"
                          : event.currentTarget.value,
                      )
                    }
                  />
                </label>
                {field.after && <small>{field.after}</small>}
              </div>
            ))}
            {group.after && <small>{group.after}</small>}
          </fieldset>
        ))}
        <p id="chartError" role="alert">
          {chartForm.error}
        </p>
        <div className="chart-actions">
          <md-filled-button id="btnSaveChart" type="submit">
            {chart ? "Save geometry" : "Add chart bike"}
          </md-filled-button>
          <md-outlined-button
            id="btnCancelChart"
            type="button"
            onClick={store.commands.closeChartForm}
          >
            Cancel
          </md-outlined-button>
        </div>
      </form>
    </section>
  );
}
