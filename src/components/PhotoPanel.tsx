import { fmt, isChoosing, signed, type StoreProps } from "./shared";
import { crossCheckWarning, fitWheelCircle, WHEEL_G_HEIGHT_MM, WHEEL_PRESETS, wheelAxleCheck, wheelCalibrationWarning, wheelOuterDiameterMm } from "../domain/measurements";
import { calibrationInput } from "../app/store";
import type { WheelPreset } from "../domain/types";
import { arcComponents, len, sub } from "../domain/geometry";
import { Button, Input, Label, Slider, Toggle } from "./ui";
import { guideAngleDeg } from "../canvas/head-tube-guide";
import { activeRectify } from "../canvas/rectify";
export function PhotoPanel(props: StoreProps) {
  const { store, snapshot } = props;
  const { editor, protractor, compare } = snapshot;
  const commands = store.commands;
  const data = snapshot.measurements;
  const { cal, result, tip, ht, bar, cross, ghost, frame } = data;
  const p = editor.points;
  const guide = snapshot.headTubeGuide;
  const liveHeadAngle = guide
    ? guideAngleDeg(guide, cal, p.rear, p.front, activeRectify(snapshot, store.runtime.img)) : null;
  const locked = compare.active || !!editor.chartScene;
  const wheelGHeightValid = editor.wheelGHeightMm != null && Number.isFinite(editor.wheelGHeightMm) && editor.wheelGHeightMm >= 0;
  const wheelDiamMm = editor.wheelBsdMm && editor.wheelBsdMm > 0 && wheelGHeightValid
    ? wheelOuterDiameterMm(editor.wheelBsdMm, editor.wheelGHeightMm!) : null;
  const wheelCalActive = editor.wheelCalPoints !== null;
  const wheelDraftFit = wheelCalActive ? fitWheelCircle(editor.wheelCalPoints!) : null;
  const ovalCandidates = wheelCalActive
    ? [wheelDraftFit?.ovalizationPct]
    : [editor.wheelCircle?.ovalizationPct, editor.frontWheelCircle?.ovalizationPct];
  const maxOval = ovalCandidates.reduce<number | null>(
    (best, val) => (val != null && Number.isFinite(val) && (best == null || val > best) ? val : best), null,
  );
  const wheelOvalWarn = wheelCalibrationWarning(wheelCalActive ? null : cal, maxOval);
  const axleCheck = editor.scaleSource === "wheel" ? wheelAxleCheck(calibrationInput(editor), cal) : null;
  const hasAnyWheel = !!(editor.wheelCircle || editor.frontWheelCircle);
  const referencePx = p.referenceStart && p.referenceEnd ? len(sub(p.referenceEnd, p.referenceStart)) : 0;
  const referenceOffset = Number(editor.referenceOffsetRaw), referenceDistance = Number(editor.referenceDistanceRaw);
  const calText = cal && p.rear && p.front
    ? (editor.scaleSource === "diagonal"
        ? `${editor.diagonalMm} mm (saddle diagonal) = ${p.saddle && p.bb ? fmt(len(sub(p.saddle, p.bb))) : "—"} px`
        : editor.scaleSource === "reference"
          ? `${editor.referenceLengthRaw} mm (reference) = ${fmt(referencePx)} px`
          : (editor.wheelCircle && editor.frontWheelCircle
            ? `${wheelDiamMm} mm (rear Ø ${fmt(editor.wheelCircle.radiusPx * 2)} / front Ø ${fmt(editor.frontWheelCircle.radiusPx * 2)} px)`
            : `${wheelDiamMm} mm (rim outer Ø) = ${editor.wheelCircle ? fmt(editor.wheelCircle.radiusPx * 2) : editor.frontWheelCircle ? fmt(editor.frontWheelCircle.radiusPx * 2) : "—"} px`)) +
      ` → ${cal.pxPerMm.toFixed(3)} px/mm · roll ${fmt(cal.rollDeg)}°`
    : "—";
  const warns = [
    data.error,
    !cal && !data.error && editor.scaleSource === "diagonal" && p.rear && p.front &&
      !(editor.diagonalMm && editor.diagonalMm > 0) ? "enter the saddle diagonal to scale" : "",
    editor.scaleSource === "reference" && (
      referenceOffset !== 0 && (!Number.isFinite(referenceDistance) || referenceDistance <= 0)
        ? "enter the camera-to-reference distance for a nonzero Z offset"
        : referenceOffset !== 0 && referenceDistance + referenceOffset <= 0
          ? "Z offset places the bike plane at or behind the camera"
          : p.referenceStart && p.referenceEnd && !referencePx ? "place the reference endpoints apart"
            : editor.referenceLengthRaw && !(Number(editor.referenceLengthRaw) > 0) ? "enter a positive reference length" : ""),
    !cal && !data.error && editor.scaleSource === "wheel" && p.rear && p.front &&
      (!editor.wheelBsdMm || !(editor.wheelBsdMm > 0) ? "enter a valid wheel BSD"
        : !wheelGHeightValid ? "enter a valid rim G height"
        : !hasAnyWheel ? "calibrate at least one wheel rim" : ""),
    result && (result.e < 60 || result.e > 90) ? "check points" : "",
    result && result.q.setback < 20 ? "saddle forward of BB?" : "",
    editor.diagonalRaw && (!Number.isFinite(Number(editor.diagonalRaw)) || !(Number(editor.diagonalRaw) > 0))
      ? "enter a valid saddle diagonal" : "",
    editor.scaleSource === "wheel" && (!Number.isFinite(Number(editor.wheelBsdRaw)) || !(Number(editor.wheelBsdRaw) > 0))
      ? "enter a valid wheel BSD" : "",
    editor.scaleSource === "wheel" && (editor.wheelGHeightRaw.trim() === "" || !Number.isFinite(Number(editor.wheelGHeightRaw)) || Number(editor.wheelGHeightRaw) < 0)
      ? "enter a valid rim G height" : "",
    snapshot.warning,
  ];
  const arc = result && protractor.on ? arcComponents(result.d, protractor.theta) : null;
  const theta = protractor.theta.toFixed(2).replace(/\.?0+$/, "").replace("-", "−");
  const crossText = cross
    ? `${cross.label} reads ${fmt(cross.reads)} mm` +
      (cross.ref != null && cross.delta != null && cross.pct != null
        ? ` (Δ ${signed(cross.delta)}, ${signed(cross.pct)}%)` : "")
    : "";
  const frameRows: [string, string, number | null | undefined, string][] = [
    ["outFrontCentre", "Front centre", frame.frontCentreMm, " mm (BB to front hub)"],
    ["outChainstay", "Chainstay length", frame.chainstayMm, " mm"],
    ["outBbDrop", "BB drop", frame.bbDropMm, " mm (positive below axle line)"],
    ["outSeatTubeLength", "Seat tube length", frame.seatTubeLengthMm, " mm (BB→seat-tube top)"],
    ["outHeadTubeLength", "Head tube length", frame.headTubeLengthMm, " mm"],
    ["outHeadAngle", "Head angle", frame.headTubeAngleDeg, "°"],
    ["outForkRake", "Fork rake", frame.forkRakeMm, " mm (perpendicular to steering axis)"],
    ["outForkLength", "Fork length", frame.forkLengthMm, " mm (head-tube bottom→front axle)"],
    ["outEffectiveSeatTubeAngle", "Effective seat-tube angle", frame.effectiveSeatTubeAngleDeg, "° (BB→seat-tube top axis)"],
  ];
  return (
    <div id="photoPanel" hidden={!!editor.chartScene || compare.active || snapshot.chartForm.open || isChoosing(props)}>
      <h3>Calibration</h3>
      <div id="scaleFrom">
        <span className="lbl">Scale from</span>
        <Toggle id="btnScaleWheel" pressed={editor.scaleSource === "wheel"} disabled={locked}
          onPressedChange={(pressed) => { if (pressed) commands.setScaleSource("wheel"); }}>
          Wheel diameter
        </Toggle>
        <Toggle id="btnScaleDiagonal" pressed={editor.scaleSource === "diagonal"} disabled={locked}
          onPressedChange={(pressed) => { if (pressed) commands.setScaleSource("diagonal"); }}>
          Saddle diagonal (BB→80 mm point)
        </Toggle>
        <Toggle pressed={editor.scaleSource === "reference"} disabled={locked}
          onPressedChange={(pressed) => { if (pressed) commands.setScaleSource("reference"); }}>
          Known length
        </Toggle>
      </div>
      <div id="calFields">
        <div>
          <Label htmlFor="diagonalInput">saddle diagonal (mm)</Label>
          <Input id="diagonalInput" type="number" placeholder="e.g. 650" min="1" step="0.1"
            value={editor.diagonalRaw} disabled={locked}
            onChange={(event) => commands.setDiagonal(event.currentTarget.value)} />
        </div>
        {editor.scaleSource === "reference" && (
          <div>
            <p className="cal-formula">Click each end on the photo and choose Reference start or Reference end.
              Use a reference parallel to the image plane. Place both axle markers to set the horizontal datum.</p>
            <Label htmlFor="referenceLength">Reference length (mm)</Label>
            <Input id="referenceLength" type="number" min="0" step="any" value={editor.referenceLengthRaw} disabled={locked}
              onChange={(event) => commands.setReferenceInput("referenceLengthRaw", event.currentTarget.value)} />
            <Label htmlFor="referenceOffset">Z offset (mm)</Label>
            <Input id="referenceOffset" type="number" step="any" value={editor.referenceOffsetRaw} disabled={locked}
              onChange={(event) => commands.setReferenceInput("referenceOffsetRaw", event.currentTarget.value)} />
            <p className="cal-formula">Positive means the reference is closer to the camera than the bike centre plane.</p>
            {referenceOffset !== 0 && (
              <div>
                <Label htmlFor="referenceDistance">Camera to reference (mm)</Label>
                <Input id="referenceDistance" type="number" min="0" step="any" value={editor.referenceDistanceRaw} disabled={locked}
                  onChange={(event) => commands.setReferenceInput("referenceDistanceRaw", event.currentTarget.value)} />
              </div>
            )}
          </div>
        )}
        {editor.scaleSource === "wheel" && (
          <div id="wheelCalSection">
            <Label htmlFor="wheelPresetSelect">wheel size (BSD + {wheelGHeightValid ? editor.wheelGHeightMm! * 2 : WHEEL_G_HEIGHT_MM * 2} mm rim G height)</Label>
            <select
              id="wheelPresetSelect"
              className="cal-select"
              value={editor.wheelPreset}
              disabled={locked}
              onChange={(event) => commands.setWheelPreset(event.currentTarget.value as WheelPreset)}
            >
              {WHEEL_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>{preset.label}</option>
              ))}
              <option value="custom">Manual (enter BSD)</option>
            </select>
            {editor.wheelPreset === "custom" && (
              <div>
                <Label htmlFor="wheelBsdInput">manual BSD (mm)</Label>
                <Input id="wheelBsdInput" type="number" placeholder="e.g. 622" min="100" step="1"
                  value={editor.wheelBsdRaw} disabled={locked}
                  onChange={(event) => commands.setWheelBsd(event.currentTarget.value)} />
              </div>
            )}
            <div>
              <Label htmlFor="wheelGHeightInput">rim G height (mm)</Label>
              <Input id="wheelGHeightInput" type="number" placeholder="5.5" min="0" step="0.5"
                value={editor.wheelGHeightRaw} disabled={locked}
                onChange={(event) => commands.setWheelGHeight(event.currentTarget.value)} />
            </div>
            <div id="wheelFormula" className="cal-formula">
              {editor.wheelBsdMm && editor.wheelBsdMm > 0 && wheelGHeightValid
                ? `${editor.wheelPreset === "custom" ? "Manual" : WHEEL_PRESETS.find((pr) => pr.id === editor.wheelPreset)?.id ?? ""}: ${editor.wheelBsdMm} BSD + (${editor.wheelGHeightMm}mm G height × 2) = ${wheelOuterDiameterMm(editor.wheelBsdMm, editor.wheelGHeightMm!)} mm`
                : `Outer rim diameter = BSD + (${wheelGHeightValid ? editor.wheelGHeightMm : WHEEL_G_HEIGHT_MM}mm G height × 2)`}
            </div>
            <div id="wheelCalRow">
              {!wheelCalActive ? (
                <>
                  <Button id="btnCalibrateRearWheel"
                    disabled={locked || !store.runtime.img}
                    onClick={() => commands.startWheelCalibration("rear")}>
                    {editor.wheelCircle ? "Recalibrate rear" : "Calibrate rear"}
                  </Button>
                  <Button id="btnCalibrateFrontWheel"
                    disabled={locked || !store.runtime.img}
                    onClick={() => commands.startWheelCalibration("front")}>
                    {editor.frontWheelCircle ? "Recalibrate front" : "Calibrate front"}
                  </Button>
                </>
              ) : (
                <>
                  <Button id="btnFinishWheelCal"
                    disabled={locked || !wheelDraftFit}
                    onClick={commands.finishWheelCalibration}>
                    Done
                  </Button>
                  <Button id="btnUndoWheelCal" variant="ghost"
                    disabled={locked || !editor.wheelCalPoints?.length}
                    onClick={commands.undoWheelCalPoint}>
                    Undo
                  </Button>
                  <Button id="btnClearWheelCal" variant="ghost"
                    disabled={locked || !editor.wheelCalPoints?.length}
                    onClick={commands.clearWheelCalPoints}>
                    Clear
                  </Button>
                  <Button id="btnCalibrateWheel" variant="ghost"
                    disabled={locked}
                    onClick={commands.cancelWheelCalibration}>
                    Cancel
                  </Button>
                </>
              )}
            </div>
            {wheelCalActive && (
              <div id="wheelCalHint" className="cal-hint">
                {`Click ${editor.wheelCalTarget ?? "rear"} outer rim to add, drag points to adjust, drag canvas to pan (${editor.wheelCalPoints!.length} placed; 5+ spread ≥150° per wheel for 2D fix).`}
              </div>
            )}
            {cal?.homography ? (
              <div id="wheelParallaxInfo" className="cal-formula">
                {`2D perspective fix active · yaw ${fmt(Math.abs(cal.homography.yawDeg))}° · pitch ${fmt(Math.abs(cal.homography.pitchDeg))}° · fit RMS ${cal.homography.rmsPx.toFixed(1)} px`}
              </div>
            ) : cal?.parallax ? (
              <div id="wheelParallaxInfo" className="cal-formula">
                {`Parallax: ${fmt(cal.parallax.parallaxPct)}% (${cal.parallax.sFront > cal.parallax.sRear ? "front closer" : cal.parallax.sRear > cal.parallax.sFront ? "rear closer" : "level"}) — 1D perspective correction active` +
                  (editor.wheelCircle?.points && editor.wheelCircle.points.length >= 5 && editor.frontWheelCircle?.points && editor.frontWheelCircle.points.length >= 5
                    ? " (spread rim points ≥150° per wheel for 2D fix)" : "")}
              </div>
            ) : null}
            {(cal?.homography || cal?.parallax) && (
              <div id="wheelDebugRow">
                <Toggle id="btnParallaxGrid" pressed={editor.parallaxGrid} disabled={locked}
                  onPressedChange={commands.setParallaxGrid}>
                  Parallax debug grid
                </Toggle>
                {cal?.homography && (
                  <Toggle id="btnParallaxFlatten" pressed={editor.flattenImage} disabled={locked}
                    onPressedChange={commands.setFlattenImage}>
                    Flatten perspective
                  </Toggle>
                )}
              </div>
            )}
            {wheelOvalWarn && (
              <div id="wheelOvalWarn" className={wheelOvalWarn.level === "high" ? "cal-oval-high" : "cal-oval-mod"}>
                {wheelOvalWarn.message}
              </div>
            )}
            {axleCheck && (
              <div id="wheelAxleCheck" className={axleCheck.warn ? "cal-oval-mod" : "cal-formula"}>
                {"Axle check: " + [
                  axleCheck.rear ? `rear ${axleCheck.rear.mm != null ? `${fmt(axleCheck.rear.mm)} mm` : `${fmt(axleCheck.rear.px)} px`}` : "",
                  axleCheck.front ? `front ${axleCheck.front.mm != null ? `${fmt(axleCheck.front.mm)} mm` : `${fmt(axleCheck.front.px)} px`}` : "",
                ].filter(Boolean).join(" · ") + (axleCheck.warn ? " — check axle marker" : " (matches rim)")}
              </div>
            )}
          </div>
        )}
      </div>
      <div id="calOut">{calText}</div>
      <div className="caption">
        Click the center of each axle where you see it on the camera-facing side of the frame, not on the bike centerline.
        With 2D perspective correction, the rim and axle clicks solve the centerline axle positions.
        Solid lines show the depth from the camera-facing ends to the centerline.
        A dashed line with Δ shows any measured gap from your click to the estimated visible axle.
        Click the center of the visible crank spindle. Geometry uses the projected centerline BB when 2D perspective correction is active.
      </div>
      <div id="levelRow">
        <Button id="btnLevel" variant="ghost"
          disabled={locked || !(store.runtime.img && cal && Math.abs(cal.rollDeg) > 0.05) || (editor.flattenImage && !!cal?.homography)}
          onClick={commands.levelScene}>Level image</Button>
        <Button id="btnResetRot" variant="ghost" disabled={locked || !store.runtime.levelSnap || (editor.flattenImage && !!cal?.homography)}
          onClick={commands.resetRotation}>Reset rotation</Button>
      </div>
      <div id="crossCheck" className={crossCheckWarning(cross) ? "amber" : ""}>{crossText}</div>
      <div id="calCaption">
        {editor.flattenImage && cal?.homography
          ? "Perspective flattened — image is rectified and auto-leveled to the bike centerplane."
          : cal?.homography
            ? "Perspective correction active — eSTA and frame geometry use the bike centerline."
            : cal?.parallax
              ? "Wheel scale correction active — calibrate both rims with 5+ points each to correct axle and spindle depth."
              : "Calibration sets the mm readouts (diagonal, setback, height)."}
      </div>
      <h3>Saddle vs BB</h3>
      <div>eSTA: <span className="val" id="outE">{result ? fmt(result.e) + "°" : "—"}</span></div>
      <div>Diagonal: <span className="val" id="outD">{fmt(result?.d)}</span> mm</div>
      <div>Setback: <span className="val" id="outS">{fmt(result?.q.setback)}</span> mm</div>
      <div>{cal?.homography ? "Saddle height from centerline BB" : "Saddle height"}: <span className="val" id="outH">{fmt(result?.d)}</span> mm</div>
      {result?.spindleDistanceMm != null && (
        <div>Saddle height from crank spindle: <span className="val" id="outSpindleHeight">{fmt(result.spindleDistanceMm)}</span> mm</div>
      )}
      <div id="tipRow">
        Tip setback: <span className="val" id="outTipS">{tip ? fmt(Math.abs(tip.setback)) : "—"}</span>{" "}
        <span id="outTipSUnit">{tip && tip.setback < 0 ? "mm ahead" : "mm"}</span>
      </div>
      <div>Tip height: <span className="val" id="outTipH">{fmt(tip?.dist)}</span> mm</div>
      <div id="warn" className="warn">{[...new Set(warns.filter(Boolean))].join(" · ")}</div>
      <h3>Frame &amp; bar vs BB</h3>
      <div id="outHT">Head tube: stack {fmt(ht?.stack)} · reach {fmt(ht?.reach)} mm</div>
      <div id="outBar">Handlebar: stack {fmt(bar?.stack)} · reach {fmt(bar?.reach)} mm</div>
      <div id="outBarVsHT">{ht && bar
        ? `Bar vs head tube: ${signed(bar.reach - ht.reach)} reach / ${signed(bar.stack - ht.stack)} stack` : ""}</div>
      <h3>Frame geometry</h3>
      {snapshot.headTubeGuide ? (
        <>
          <div className="caption" role="status">{snapshot.headTubeGuide.picking
            ? snapshot.headTubeGuide.top ? "Click the bottom of the head tube." : "Click the top of the head tube."
            : "Drag the line to move it. Drag either handle to rotate it."}</div>
          <div>Live head angle: {liveHeadAngle == null ? "—" : `${fmt(liveHeadAngle)}°`}</div>
          {!snapshot.headTubeGuide.picking && <Button onClick={() => store.update((d) => {
            if (d.headTubeGuide) d.headTubeGuide = { ...d.headTubeGuide, picking: true };
          })}>Select tube ends</Button>}
          <Button variant="ghost" onClick={() => store.update((d) => { d.headTubeGuide = null; })}>Cancel head tube measurement</Button>
        </>
      ) : (
        <Button disabled={locked || wheelCalActive || !store.runtime.img} onClick={commands.startHeadTubeGuide}>Measure head tube</Button>
      )}
      {frameRows.map(([id, label, value, suffix]) => (
        <div id={id} key={id}>{label}: <span className="val">{fmt(value)}</span>{suffix}</div>
      ))}
      <div id="outEffectiveTopTube">Effective top tube: <span className="val">{fmt(frame.effectiveTopTubeMm)}</span> mm · actual top-tube angle <span className="val">{fmt(frame.topTubeAngleDeg)}</span>°</div>
      <div className="caption">Optional markers: head tube top/bottom, seat tube top, and top tube rear/front. Fork length uses head tube bottom as a crown proxy, without a lower-headset correction. Fork rake is positive ahead of the steering axis. Bar reference: centre inside stem clamp. Unavailable or degenerate geometry is shown as —.</div>
      <h3>Protractor</h3>
      <Slider id="thetaSlider" min={60} max={90} step={0.5} value={[protractor.theta]}
        disabled={compare.active} aria-label="Protractor angle"
        onValueChange={(value) => commands.setTheta(value[0])} />
      <div id="presets">
        {[74, 76, 78, 80, 82].map((value) => (
          <Toggle key={value} data-theta={value} pressed={Math.abs(protractor.theta - value) < 0.251}
            disabled={compare.active} onPressedChange={(pressed) => { if (pressed) commands.setTheta(value); }}>
            {value}°
          </Toggle>
        ))}
      </div>
      <div id="arcOut">{arc && result
        ? `at ${theta}°: setback ${fmt(arc.setback)}, height ${fmt(result.d)} · Δ vs now: ${signed(arc.setback - result.q.setback)} / 0.0 mm`
        : "—"}</div>
      <div id="ghostOut">{!protractor.on ? "—"
        : ghost
          ? `Ghost tip setback: ${fmt(ghost.nowTip)} → ${fmt(ghost.setbackTip)} mm (Δ ${signed(ghost.dTip)})\nGhost 80 mm setback: ${fmt(ghost.now80)} → ${fmt(ghost.setback80)} mm (Δ ${signed(ghost.d80)})`
          : "Place the saddle tip to enable the ghost saddle."}</div>
      <div id="checkOut" className={snapshot.selfCheck.includes("FAIL") ? "fail" : ""}>{snapshot.selfCheck}</div>
    </div>
  );
}
