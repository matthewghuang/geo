import { useEffect, useRef, type RefObject } from "react";
import type { MdFilledButton } from "@material/web/button/filled-button.js";
import type { StoreProps } from "./shared";
import { isChoosing, steps } from "./shared";
import { Chip, Switch } from "./material";

export function Toolbar(
  props: StoreProps & { photoInput: RefObject<HTMLInputElement | null> },
) {
  const { store, snapshot, photoInput } = props;
  const commands = store.commands;
  const importInput = useRef<HTMLInputElement>(null);
  const chart = !!snapshot.editor.chartScene && !snapshot.compare.active;
  const choosing = isChoosing(props);
  const locked = chart || snapshot.compare.active;
  const cal = snapshot.measurements.cal;
  return (
    <div id="toolbar">
      <span id="brand">eSTA</span>
      <md-filled-button
        id="btnPhoto"
        hidden={chart}
        disabled={snapshot.compare.active}
        onClick={() => photoInput.current?.click()}
      >
        Load photo
      </md-filled-button>
      <md-outlined-button
        id="btnEditChart"
        hidden={!chart || snapshot.chartForm.open}
        onClick={() => commands.openChartForm(true)}
      >
        Edit geometry
      </md-outlined-button>
      <input
        type="file"
        id="fileInput"
        ref={photoInput}
        accept="image/*"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) commands.loadPhoto(file);
          event.currentTarget.value = "";
        }}
      />
      {steps.map((step, i) => (
        <Chip
          key={step.key}
          id={step.id}
          className={
            "step" + (snapshot.editor.activeStep === step.key ? " on" : "")
          }
          selected={!locked && snapshot.editor.activeStep === step.key}
          hidden={chart || choosing}
          disabled={locked}
          onClick={() =>
            commands.setActiveStep(
              snapshot.editor.activeStep === step.key ? null : step.key,
            )
          }
        >
          {i + 1} · {step.label}
        </Chip>
      ))}
      <Switch
        id="btnProtractor"
        aria-label="Protractor"
        selected={snapshot.protractor.on}
        disabled={
          snapshot.compare.active || !(cal && snapshot.editor.points.bb)
        }
        onSelected={commands.setProtractor}
      />
      <span className="lbl">Protractor</span>
      <md-text-button
        id="btnDemo"
        hidden={chart}
        disabled={snapshot.compare.active}
        onClick={commands.runDemo}
      >
        Demo
      </md-text-button>
      <md-filled-button id="btnPng" onClick={() => commands.exportPNG()}>
        PNG
      </md-filled-button>
      <md-outlined-button id="btnJson" disabled={snapshot.compare.active} onClick={() => commands.exportJSON()}>
        JSON
      </md-outlined-button>
      <md-outlined-button
        id="btnImport"
        disabled={snapshot.compare.active}
        onClick={() => importInput.current?.click()}
      >
        Import
      </md-outlined-button>
      <input
        type="file"
        id="importInput"
        ref={importInput}
        accept=".json,application/json"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) commands.importJSON(file);
          event.currentTarget.value = "";
        }}
      />
    </div>
  );
}

export function BikeSourceChooser(
  props: StoreProps & { photoInput: RefObject<HTMLInputElement | null> },
) {
  const choose = useRef<MdFilledButton>(null);
  const choosing = isChoosing(props);
  useEffect(() => {
    if (choosing) choose.current?.focus();
  }, [choosing, props.snapshot.activeId]);
  return (
    <section
      id="bikeSourceChooser"
      hidden={!isChoosing(props)}
      aria-labelledby="bikeSourceHeading"
    >
      <div className="source-card">
        <h2 id="bikeSourceHeading">How would you like to measure this bike?</h2>
        <p>
          Choose a starting point for this tab. Both methods work with bike
          comparison.
        </p>
        <div className="source-options">
          <section aria-labelledby="photoSourceHeading">
            <h3 id="photoSourceHeading">Measure from a photo</h3>
            <p>
              Load a side-on photo, calibrate its scale and mark the bike's
              measurement points.
            </p>
            <md-filled-button
              id="btnChoosePhoto"
              ref={choose}
              onClick={() => props.photoInput.current?.click()}
            >
              Choose photo
            </md-filled-button>
          </section>
          <section aria-labelledby="manualSourceHeading">
            <h3 id="manualSourceHeading">Enter geometry manually</h3>
            <p>
              Copy stack, reach and other dimensions from a manufacturer's
              geometry chart.
            </p>
            <md-outlined-button
              id="btnChooseManual"
              onClick={() => props.store.commands.openChartForm(false)}
            >
              Enter measurements
            </md-outlined-button>
          </section>
        </div>
      </div>
    </section>
  );
}
