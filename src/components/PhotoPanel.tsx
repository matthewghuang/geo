import { fmt, isChoosing, signed, type StoreProps } from "./shared";
import { crossCheckWarning } from "../domain/measurements";
import { arcComponents, len, sub } from "../domain/geometry";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Slider } from "./ui/slider";
import { Toggle } from "./ui/toggle";

export function PhotoPanel(props: StoreProps) {
  const { store, snapshot } = props;
  const { editor, protractor, compare } = snapshot;
  const commands = store.commands;
  const data = snapshot.measurements;
  const { cal, result, tip, ht, bar, cross, ghost, frame } = data;
  const p = editor.points;
  const calText =
    cal && p.rear && p.front
      ? (editor.scaleSource === "diagonal"
          ? `${editor.diagonalMm} mm (saddle diagonal) = ${p.saddle && p.bb ? fmt(len(sub(p.saddle, p.bb))) : "—"} px`
          : `${editor.wheelbaseMm} mm = ${fmt(len(sub(p.front, p.rear)))} px`) +
        ` → ${cal.pxPerMm.toFixed(3)} px/mm · roll ${fmt(cal.rollDeg)}°`
      : "—";
  const warns = [data.error];
  if (
    !cal &&
    !data.error &&
    editor.scaleSource === "diagonal" &&
    p.rear &&
    p.front &&
    !(editor.diagonalMm && editor.diagonalMm > 0)
  )
    warns.push("enter the saddle diagonal to scale");
  if (result) {
    if (result.e < 60 || result.e > 90) warns.push("check points");
    if (result.q.setback < 20) warns.push("saddle forward of BB?");
  }
  if (
    !Number.isFinite(Number(editor.wheelbaseRaw)) ||
    !(Number(editor.wheelbaseRaw) > 0)
  )
    warns.push("enter a valid wheelbase");
  if (
    editor.diagonalRaw &&
    (!Number.isFinite(Number(editor.diagonalRaw)) ||
      !(Number(editor.diagonalRaw) > 0))
  )
    warns.push("enter a valid saddle diagonal");
  if (snapshot.warning) warns.push(snapshot.warning);
  const arc =
    result && protractor.on ? arcComponents(result.d, protractor.theta) : null;
  const theta = protractor.theta
    .toFixed(2)
    .replace(/\.?0+$/, "")
    .replace("-", "−");
  const crossText = cross
    ? `${cross.label} reads ${fmt(cross.reads)} mm` +
      (cross.ref != null && cross.delta != null && cross.pct != null
        ? ` (Δ ${signed(cross.delta)}, ${signed(cross.pct)}%)`
        : "")
    : "";
  return (
    <div
      id="photoPanel"
      hidden={
        !!editor.chartScene ||
        compare.active ||
        snapshot.chartForm.open ||
        isChoosing(props)
      }
    >
      <h3>Calibration</h3>
      <div id="scaleFrom">
        <span className="lbl">Scale from</span>
        <Toggle
          id="btnScaleWheelbase"
          pressed={editor.scaleSource !== "diagonal"}
          disabled={compare.active || !!editor.chartScene}
          onPressedChange={(pressed) => {
            if (pressed) commands.setScaleSource("wheelbase");
          }}
        >
          Wheelbase
        </Toggle>
        <Toggle
          id="btnScaleDiagonal"
          pressed={editor.scaleSource === "diagonal"}
          disabled={compare.active || !!editor.chartScene}
          onPressedChange={(pressed) => {
            if (pressed) commands.setScaleSource("diagonal");
          }}
        >
          Saddle diagonal (BB→80 mm point)
        </Toggle>
      </div>
      <div id="calFields">
        <div>
          <Label htmlFor="wheelbaseInput">wheelbase (mm)</Label>
          <Input
            id="wheelbaseInput"
            type="number"
            value={editor.wheelbaseRaw}
            min="100"
            step="1"
            disabled={compare.active || !!editor.chartScene}
            onChange={(event) => commands.setWheelbase(event.currentTarget.value)}
          />
        </div>
        <div>
          <Label htmlFor="diagonalInput">saddle diagonal (mm)</Label>
          <Input
            id="diagonalInput"
            type="number"
            placeholder="e.g. 650"
            min="1"
            step="0.1"
            value={editor.diagonalRaw}
            disabled={compare.active || !!editor.chartScene}
            onChange={(event) => commands.setDiagonal(event.currentTarget.value)}
          />
        </div>
      </div>
      <div id="calOut">{calText}</div>
      <div id="levelRow">
        <Button
          id="btnLevel"
          variant="ghost"
          disabled={
            compare.active ||
            !!editor.chartScene ||
            !(store.runtime.img && cal && Math.abs(cal.rollDeg) > 0.05)
          }
          onClick={commands.levelScene}
        >
          Level image
        </Button>
        <Button
          id="btnResetRot"
          variant="ghost"
          disabled={
            compare.active || !!editor.chartScene || !store.runtime.levelSnap
          }
          onClick={commands.resetRotation}
        >
          Reset rotation
        </Button>
      </div>
      <div id="crossCheck" className={crossCheckWarning(cross) ? "amber" : ""}>
        {crossText}
      </div>
      <div id="calCaption">
        eSTA is scale-independent — calibration only sets the mm readouts
        (diagonal, setback, height).
      </div>
      <h3>Saddle vs BB</h3>
      <div>
        eSTA:{" "}
        <span className="val" id="outE">
          {result ? fmt(result.e) + "°" : "—"}
        </span>
      </div>
      <div>
        Diagonal:{" "}
        <span className="val" id="outD">
          {fmt(result?.d)}
        </span>{" "}
        mm
      </div>
      <div>
        Setback:{" "}
        <span className="val" id="outS">
          {fmt(result?.q.setback)}
        </span>{" "}
        mm
      </div>
      <div>
        Height:{" "}
        <span className="val" id="outH">
          {fmt(result?.d)}
        </span>{" "}
        mm
      </div>
      <div id="tipRow">
        Tip setback:{" "}
        <span className="val" id="outTipS">
          {tip ? fmt(Math.abs(tip.setback)) : "—"}
        </span>{" "}
        <span id="outTipSUnit">
          {tip && tip.setback < 0 ? "mm ahead" : "mm"}
        </span>
      </div>
      <div>
        Tip height:{" "}
        <span className="val" id="outTipH">
          {fmt(tip?.dist)}
        </span>{" "}
        mm
      </div>
      <div id="warn" className="warn">
        {warns.filter(Boolean).join(" · ")}
      </div>
      <h3>Frame &amp; bar vs BB</h3>
      <div id="outHT">
        Head tube: stack {fmt(ht?.stack)} · reach {fmt(ht?.reach)} mm
      </div>
      <div id="outBar">
        Handlebar: stack {fmt(bar?.stack)} · reach {fmt(bar?.reach)} mm
      </div>
      <div id="outBarVsHT">
        {ht && bar
          ? `Bar vs head tube: ${signed(bar.reach - ht.reach)} reach / ${signed(bar.stack - ht.stack)} stack`
          : ""}
      </div>
      <h3>Frame geometry</h3>
      <div id="outFrontCentre">Front centre: <span className="val">{fmt(frame.frontCentreMm)}</span> mm (BB to front hub)</div>
      <div id="outChainstay">Chainstay length: <span className="val">{fmt(frame.chainstayMm)}</span> mm</div>
      <div id="outBbDrop">BB drop: <span className="val">{fmt(frame.bbDropMm)}</span> mm (positive below axle line)</div>
      <div id="outSeatTubeLength">Seat tube length: <span className="val">{fmt(frame.seatTubeLengthMm)}</span> mm (BB→seat-tube top)</div>
      <div id="outHeadTubeLength">Head tube length: <span className="val">{fmt(frame.headTubeLengthMm)}</span> mm</div>
      <div id="outHeadAngle">Head angle: <span className="val">{fmt(frame.headTubeAngleDeg)}</span>°</div>
      <div id="outForkRake">Fork rake: <span className="val">{fmt(frame.forkRakeMm)}</span> mm (perpendicular to steering axis)</div>
      <div id="outForkLength">Fork length: <span className="val">{fmt(frame.forkLengthMm)}</span> mm (head-tube bottom→front axle)</div>
      <div id="outEffectiveSeatTubeAngle">Effective seat-tube angle: <span className="val">{fmt(frame.effectiveSeatTubeAngleDeg)}</span>° (BB→seat-tube top axis)</div>
      <div id="outEffectiveTopTube">Effective top tube: <span className="val">{fmt(frame.effectiveTopTubeMm)}</span> mm · actual top-tube angle <span className="val">{fmt(frame.topTubeAngleDeg)}</span>°</div>
      <div className="caption">Optional markers: head tube top/bottom, seat tube top, and top tube rear/front. Fork length uses head tube bottom as a crown proxy, without a lower-headset correction. Fork rake is positive ahead of the steering axis. Bar reference: centre inside stem clamp. Unavailable or degenerate geometry is shown as —.</div>
      <h3>Protractor</h3>
      <Slider
        id="thetaSlider"
        min={60}
        max={90}
        step={0.5}
        value={[protractor.theta]}
        disabled={compare.active}
        aria-label="Protractor angle"
        onValueChange={(value) => commands.setTheta(value[0])}
      />
      <div id="presets">
        {[74, 76, 78, 80, 82].map((value) => (
          <Toggle
            key={value}
            data-theta={value}
            pressed={Math.abs(protractor.theta - value) < 0.251}
            disabled={compare.active}
            onPressedChange={(pressed) => {
              if (pressed) commands.setTheta(value);
            }}
          >
            {value}°
          </Toggle>
        ))}
      </div>
      <div id="arcOut">
        {arc && result
          ? `at ${theta}°: setback ${fmt(arc.setback)}, height ${fmt(result.d)} · Δ vs now: ${signed(arc.setback - result.q.setback)} / 0.0 mm`
          : "—"}
      </div>
      <div id="ghostOut">
        {!protractor.on
          ? "—"
          : ghost
            ? `Ghost tip setback: ${fmt(ghost.nowTip)} → ${fmt(ghost.setbackTip)} mm (Δ ${signed(ghost.dTip)})\nGhost 80 mm setback: ${fmt(ghost.now80)} → ${fmt(ghost.setback80)} mm (Δ ${signed(ghost.d80)})`
            : "Place the saddle tip to enable the ghost saddle."}
      </div>
      <div
        id="checkOut"
        className={snapshot.selfCheck.includes("FAIL") ? "fail" : ""}
      >
        {snapshot.selfCheck}
      </div>
    </div>
  );
}
