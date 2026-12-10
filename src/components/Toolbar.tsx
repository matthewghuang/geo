import { useEffect, useRef, type RefObject } from "react";
import { isChoosing, type StoreProps } from "./shared";
import { Button, Switch } from "./ui";
function FileInput({ id, inputRef, accept, onFile }: {
  id: string;
  inputRef: RefObject<HTMLInputElement | null>;
  accept: string;
  onFile: (file: File) => void;
}) {
  return (
    <input type="file" id={id} ref={inputRef} accept={accept} hidden
      onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        if (file) onFile(file);
        event.currentTarget.value = "";
      }} />
  );
}
export function Toolbar(props: StoreProps & { photoInput: RefObject<HTMLInputElement | null> }) {
  const { store, snapshot, photoInput } = props;
  const commands = store.commands;
  const importInput = useRef<HTMLInputElement>(null);
  const chart = !!snapshot.editor.chartScene && !snapshot.compare.active;
  const cal = snapshot.measurements.cal;
  const canUndo = !snapshot.compare.active && !snapshot.editor.chartScene &&
    !snapshot.chartForm.open && !!store.runtime.img &&
    !!(snapshot.activeId && snapshot.pointHistory[snapshot.activeId]?.length);
  return (
    <div id="toolbar">
      <span id="brand">eSTA</span>
      <Button id="btnPhoto" hidden={chart} disabled={snapshot.compare.active}
        onClick={() => photoInput.current?.click()}>Load photo</Button>
      <Button variant="outline" id="btnUndo" hidden={chart} disabled={!canUndo}
        aria-keyshortcuts="Control+z Meta+z" title="Undo point change (Ctrl/Cmd+Z)"
        onClick={commands.undoPoint}>Undo</Button>
      <Button variant="outline" id="btnEditChart" hidden={!chart || snapshot.chartForm.open}
        onClick={() => commands.openChartForm(true)}>Edit geometry</Button>
      <FileInput id="fileInput" inputRef={photoInput} accept="image/*"
        onFile={(file) => commands.loadPhoto(file)} />
      <Switch id="btnProtractor" aria-label="Protractor" checked={snapshot.protractor.on}
        disabled={snapshot.compare.active || !(cal && snapshot.editor.points.bb)}
        onCheckedChange={commands.setProtractor} />
      <span className="lbl">Protractor</span>
      <Button variant="ghost" id="btnDemo" hidden={chart} disabled={snapshot.compare.active}
        onClick={commands.runDemo}>Demo</Button>
      <Button id="btnPng" onClick={() => commands.exportPNG()}>PNG</Button>
      <Button variant="outline" id="btnBundle" title="Export photo + measurements as one .esta file"
        disabled={snapshot.compare.active}
        onClick={() => void commands.exportBundle()}>Bundle</Button>
      <Button variant="outline" id="btnJson" disabled={snapshot.compare.active}
        onClick={() => commands.exportJSON()}>JSON</Button>
      <Button variant="outline" id="btnImport" disabled={snapshot.compare.active}
        onClick={() => importInput.current?.click()}>Import</Button>
      <FileInput id="importInput" inputRef={importInput} accept=".json,.esta,application/json,application/x-esta"
        onFile={(file) => file.name.toLowerCase().endsWith(".esta")
          ? void commands.importBundle(file) : commands.importJSON(file)} />
    </div>
  );
}
export function BikeSourceChooser(props: StoreProps & { photoInput: RefObject<HTMLInputElement | null> }) {
  const choose = useRef<HTMLButtonElement>(null);
  const choosing = isChoosing(props);
  useEffect(() => {
    if (choosing) choose.current?.focus();
  }, [choosing, props.snapshot.activeId]);
  return (
    <section id="bikeSourceChooser" hidden={!choosing} aria-labelledby="bikeSourceHeading">
      <div className="source-card">
        <h2 id="bikeSourceHeading">How would you like to measure this bike?</h2>
        <p>Choose a starting point for this tab. Both methods work with bike comparison.</p>
        <div className="source-options">
          <section aria-labelledby="photoSourceHeading">
            <h3 id="photoSourceHeading">Measure from a photo</h3>
            <p>Load a side-on photo, calibrate its scale and mark the bike's measurement points.</p>
            <Button id="btnChoosePhoto" ref={choose} onClick={() => props.photoInput.current?.click()}>
              Choose photo
            </Button>
          </section>
          <section aria-labelledby="manualSourceHeading">
            <h3 id="manualSourceHeading">Enter geometry manually</h3>
            <p>Copy stack, reach and other dimensions from a manufacturer's geometry chart.</p>
            <Button variant="outline" id="btnChooseManual" onClick={() => props.store.commands.openChartForm(false)}>
              Enter measurements
            </Button>
          </section>
        </div>
      </div>
    </section>
  );
}
