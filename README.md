# eSTA Photo Measurement Tool

Measure a bike's **effective seat tube angle (eSTA)** from a single lateral (side-on) photo. Load a photo, click four points — rear axle, front axle, crank spindle (BB), and the saddle's 80 mm point — and the tool reports eSTA plus the full saddle bookkeeping: **BB→saddle diagonal, setback, and height**, all in millimetres. **Height = the straight-line BB→point tape distance — the same number as the diagonal; the vertical component is internal** (it still drives eSTA and every drawn arc/line, it is simply never shown as a "height" readout). An optional fifth click on the **saddle tip (nose)** adds the standard **nose setback** and **tip height** (likewise the straight-line BB→tip distance), measured against the **BB vertical plane** — the same datum every setback number uses, drawn on the photo as a dashed steel-blue line. Two more optional clicks — the **head tube top** and a **handlebar** reference point — add frame **stack** and **reach** relative to the BB (plus a bar-vs-head-tube delta), the numbers framebuilders and fit tools quote. A built-in protractor overlay shows what *other* eSTA values would look like, including a pure-rotation preview (the saddle sliding along a constant-radius arc around the BB) and a schematic **ghost saddle** at the target angle, with the **altered setback** numbers for the move.

Everything runs **entirely in your browser**. There is no server, no upload, no network call. The photo is read locally (`FileReader`) and **never leaves your machine**. The UI font (Roboto, weights 400/500, latin subset) is vendored locally under `vendor/fonts/` (Apache-2.0, see `vendor/fonts/ATTRIBUTION.md`). The shadcn/ui controls and their styles are bundled locally — fully offline, no CDN.

## How to open

**Open the built `dist/index.html` by double-clicking it.** Keep the complete `dist/` directory together: its JavaScript, stylesheet and fonts are local assets. Users need no server, package manager, installation or runtime network access. Developers build the distribution using the commands below.

For an existing installation, keep the root `index.html` at its original location and build alongside it. It loads the same application bundle and retains the existing browser-storage URL. Moving `dist/` elsewhere or using another browser can use a different storage location; transfer measurements with a **bundle (.esta)** — the photo and its numbers travel together — rather than assuming storage follows the files.

### Dev: paste extracted geometry JSON

Choose **Enter measurements** on an empty bike tab. Open **Dev: import geometry JSON** and paste either a screenshot extraction response containing `geometry` or the geometry object itself. Click **Load JSON into form**, review or edit the measurements and bike name / frame size, then click **Add chart bike**. The same control is available under **Edit geometry**.

Lengths use millimetres; angles use degrees. Only geometry fields are loaded; `frameSize`, `evidence`, and `warnings` metadata are ignored. Missing or null fields become blank. Loading replaces the draft measurements, but does not save the bike until you submit the manual form. Invalid JSON or invalid geometry leaves the draft unchanged and shows an error. Parsing stays in the browser; this feature makes no model or network call.

## Placing measurement points

Load a photo (file picker or drag-and-drop). The crosshair and **4× magnifier** are available immediately on hover; no measurement mode is selected. Existing points near the cursor appear in the magnifier with their marker colors and selection ring, so you can see their current positions before replacing them.

**Left-click a location, then choose its point type from the popup menu.** Placement uses the original image location, not where you click the menu. All 11 point types are available in any order:

- **Rear axle** and **Front axle** — axle centres.
- **Crank spindle** — bottom bracket centre.
- **Saddle 80 mm point** — where the saddle's local width is 80 mm, the reference for the main saddle measurements.
- **Saddle tip** — the nose, for tip setback and height.
- **Head tube top** and **Head tube bottom** — tube endpoint centres.
- **Bar clamp centre** — handlebar centre inside the stem clamp.
- **Seat tube top** — defines the effective seat-tube axis with the BB.
- **Top tube rear** and **Top tube front** — tube endpoints.

The first four points provide the main saddle measurements; the others are optional. A **checkmark** means a point is already placed; choosing it again immediately replaces it at the clicked location. The menu closes after placement, and the next click opens a fresh menu. There are no point-selection toolbar buttons or automatic next steps.

Clicking an existing marker opens the same menu; **dragging** it moves it. **Arrow keys nudge** the selected marker by 1 image pixel (**Shift** = 5 px). Use **Undo** in the toolbar or press **Ctrl+Z** (**Cmd+Z** on macOS) to undo point placements, moves, or nudges; dragging a marker counts as a single undo step. **Escape** or clicking outside dismisses the menu without placing anything. Menu entries also support arrow-key navigation and Enter/Space.

**Hold Space and left-drag to pan** without placing or moving markers; releasing Space or losing window focus ends that override. Scroll the mouse wheel to zoom around the cursor. Right-click also opens the same placement menu.

The two axle points define the horizontal datum, which auto-corrects camera roll: all angles are measured relative to the axle-to-axle line, not the image frame. The sidebar shows the live calibration (`px/mm` and camera roll) so you can sanity-check it.

## The BB vertical plane and the saddle tip

Whenever the BB and both axles are placed, the tool draws the **vertical plane through the BB** — seen edge-on in a side photo as a thin **dashed steel-blue line** through the BB centre. Its direction comes from the calibrated frame-vertical (perpendicular to the axle line), so it is a true plumb line through the BB even if the camera was slightly tilted. It runs from 350 mm below the BB up to 60 mm above the highest saddle point, is labelled `BB vertical`, and appears in both the live view and PNG exports.

**Every setback number is measured from this plane** — the 80 mm-point setback and the tip setback are just the horizontal distances from it.

**Sign convention (nose setback = the standard).** The tip setback is *signed*: **positive = behind the BB vertical plane** — that is the standard nose setback framebuilders and fit tools quote. A tip *in front of* the plane (rare — usually a mis-click, or a saddle slammed way forward) renders as `X.X mm ahead` instead of a negative number. Tip height is the straight-line BB→tip tape distance (the vertical component stays internal). The demo scene's tip at image (410, 60) with BB (500, 700) at 1 px/mm reads **tip setback 90.0 mm · tip height 646.3 mm**.

## Stack & reach vs the BB (head tube + handlebar)

The optional **head tube** (`HT`, teal) and **handlebar** (`HB`, magenta) markers add the two numbers frame geometry is quoted in — the sidebar's **Frame & bar vs BB** panel shows:

- `Head tube: stack 540.0 · reach 380.0 mm`
- `Handlebar: stack 610.0 · reach 470.0 mm`
- and, once **both** are placed, `Bar vs head tube: +90.0 reach / +70.0 stack` (signed deltas).

**Definitions — the standard vertical/horizontal convention.** *Stack* = the **vertical distance above the BB** (the projection of BB→point onto the calibrated frame-vertical — the same up vector the drawn `BB vertical` line uses). *Reach* = the **horizontal distance forward of the BB vertical plane** (the same datum as every setback number; signed, negative = below / behind the plane). Both are measured against the calibrated up/forward vectors, so they are rotation- and roll-invariant and work for left- or right-facing photos. **These are NOT the round-5 diagonal convention** — the "Height" readouts for the saddle/tip use the straight-line BB tape distance, while stack/reach are always true vertical/horizontal. The demo fixture's head tube at image (880, 160) reads **stack 540.0 mm · reach 380.0 mm**; the handlebar at (970, 90) reads **stack 610.0 mm · reach 470.0 mm** (BB (500, 700), 1 px = 1 mm). Both markers are optional — everything else works without them and their readouts show **—** until placed; PNG exports add head-tube/handlebar stack+reach rows to the legend when they are placed.

## Frame geometry points and measurements

The optional **Head tube top**, **Head tube bottom**, **Seat tube top**, **Top tube rear**, and **Top tube front** markers add independent frame measurements. With valid calibration and required points, the panel and PNG report front-centre (straight BB-to-front-hub distance), chainstay length, BB drop, seat-tube length, head-tube length and head angle, fork rake and length, effective seat-tube angle, effective top-tube length and angle. Chainstay length is the straight BB-to-rear-axle distance. BB drop is the perpendicular distance below the axle datum; negative values mean BB rise. Seat-tube length is the straight BB-to-seat-tube-top distance. Head angle is the steering-axis angle relative to the axle datum. Fork rake is the perpendicular front-axle offset from the axis through the head-tube endpoints, positive ahead of the axis. Fork length is the straight distance from head-tube bottom to front axle. Head-tube bottom is a crown proxy, without a lower-headset correction; this is not an exact axle-to-crown measurement. Effective top-tube length is horizontal distance from head-tube top to the intersection of the BB→seat-top axis at that height. Top-tube angle is signed, positive when rising rear-to-front. All measurements use the calibrated axle datum, including roll correction and either facing direction. Head and fork measurements do not require a BB or saddle marker.

Missing or coincident points, parallel-axis geometry where no unique top-tube intersection exists, and unavailable calibration produce an em dash rather than a guessed value. These optional points are not required for the initial photo workflow. The handlebar reference is specifically the centre of the bar inside the stem clamp.

## Calibration — scale from the wheelbase or the saddle diagonal

The sidebar's **Calibration** panel has a **Scale from** selector:

- **Wheelbase** (default) — scale = axle-to-axle distance ÷ axle px.
- **Saddle diagonal (BB→80 mm point)** — scale = your tape-measured BB→saddle-diagonal ÷ the clicked BB→80 mm-point px. Enter the tape value in the **saddle diagonal (mm)** field; the wheelbase stays the cross-check reference.

The axle clicks are **always** required — they define the horizontal datum regardless of which scale source is active.

**Cross-check line.** Below the calibration readout, the tool shows what the *other* measurement implies from the photo, e.g. in diagonal mode `wheelbase reads 1002.4 mm (Δ +2.4, +0.2%)`, or in wheelbase mode `diagonal reads 649.1 mm (Δ −0.9, −0.1%)`. The line turns **amber when |Δ| exceeds 2 %** — a hint that one of the numbers (or the clicked points) needs a second look.

**eSTA is scale-independent — calibration only sets the mm readouts (diagonal, setback, height).** The angle comes purely from the geometry of the four clicks, so switching the scale source changes the mm figures but never the eSTA. The built-in Demo self-check now exercises both modes: it verifies the fixture readouts in wheelbase mode *and* that entering the 664.9 mm fixture diagonal makes the wheelbase cross-check read 1000.0 mm.

**Level image / Reset rotation.** Next to the calibration readout, a **Level image** button (enabled whenever a calibration exists and the roll differs from 0 by more than 0.05°) rotates the photo *and* every placed point by −roll about the image center, baking the result into the displayed bitmap. The axle line ends up level (roll reads 0.0°) while every measurement stays identical — rotation preserves distances and eSTA is measured relative to the axle line. Minor corner clipping at small angles is normal. **Reset rotation** (enabled once a level has happened) restores the pre-level bitmap *and* point positions — a single-level undo; the image can be leveled again afterwards. PNG exports show the leveled image (the rotation is baked in). Note for saved sessions: **JSON point coordinates are image-relative** and the file records `imageRotationDeg` — the bitmap's net rotation at export time, kept at full precision. On import the incoming points are mapped **onto the photo as it is displayed right now** (rotation about the current image center by `current − file` degrees; an import never rotates the bitmap itself). The measurements come out identical whether or not **Level image** was used on either side; when the orientations differ the point coordinates do move — only a same-orientation import is an exact no-op — so you never have to reproduce the export-time orientation before importing.

JSON exports are now **version 6**: they carry the round-2 `calibration` block (`{"source": "wheelbase"|"diagonal", "diagonalMm": <number|null>}`), the optional `points.tip` and `results.tipSetbackMm` / `results.tipHeightMm` (`null` until the tip is placed), and — new in v5 — the optional `points.headtube` / `points.bar` plus `results.headtubeStackMm` / `headtubeReachMm` / `barStackMm` / `barReachMm` (`null` until placed), plus — new in v6 — `imageRotationDeg`, the net rotation of the displayed bitmap relative to the photo as loaded, stored at full precision (`0` when unrotated). Since v4, `results.heightMm` / `results.tipHeightMm` use the height convention above — straight-line BB distance, so `heightMm` equals `diagonalMm`. Version-1 through version-5 files still import fine (files without an `imageRotationDeg` field — v5 and earlier — import as rotation 0; they load in wheelbase mode; older files without a tip or without head tube/handlebar show those readouts as —, and displays are always recomputed from the restored points).

## Protractor usage

Toggle **Protractor** (needs both axles + BB placed). You get:

- Thin rays from the BB at every 1° from 60–90°, labelled every 5°. The **actual eSTA ray** through your saddle point is highlighted.
- An **angle slider** (60–90°, 0.5° steps) and preset chips (74/76/78/80/82°) that pick a preview angle θ.
- **Pure-rotation preview:** if the saddle point is placed, the tool draws the constant-distance circle (radius = the current BB→saddle diagonal) around the BB, plus a preview dot at angle θ on that arc. This makes the rotation model visible: sliding the saddle along that arc keeps the BB→saddle distance fixed, which is exactly how a saddle move ("forward 15, up 5") behaves when the post clamp stays put. For the 80 mm mark this typically works out to ≈ +4–5 mm up per 20 mm forward.
- A readout table for the selected θ: `at 76°: setback 160.8, height 664.9 · Δ vs now: −3.2 / 0.0 mm` — the numbers you need to plan a move. The height column is the constant BB radius (the diagonal convention above), so it reads the same at every angle and its Δ is always 0; the setback column and its Δ are what changes with θ.
- **Ghost saddle at the target angle.** With the saddle tip placed, the tool also draws a schematic **ghost saddle** at θ: a semi-transparent violet **side-profile silhouette** — the length × thickness sliver you'd see in a side photo, not a top-down footprint — with a dashed border. The top edge runs through the ghost tip and the ghost 80 mm point, the body hangs below it on the frame-down side, and the profile is ~250 mm long from the nose with a thickness of ~25 mm at the nose, 38 mm at the ghost 80 mm point, and ~45–50 mm near the slightly raised tail. There is a `tip @ θ°` dot and label at the ghost nose. The model is a **level-saddle translation**: changing eSTA slides the saddle along the arc while it stays level, so every saddle point moves by the *same* pixel offset. The ghost therefore keeps the **exact current 80 mm-point↔tip spacing and orientation** — the tip is derived as ghost 80 mm point + (tip − saddle) px, no extra marking needed. A consequence worth remembering: **the tip's setback change equals the 80 mm point's setback change**. The sidebar readout lists both, e.g. `Ghost tip setback: 90.0 → 65.5 mm (Δ −24.5)` and `Ghost 80 mm setback: 140.0 → 115.5 mm (Δ −24.5)` (now → ghost; signed Δ), live with the slider and marker drags. The ghost is hidden with the protractor, and shows `Place the saddle tip to enable the ghost saddle.` until the tip is placed. It burns into PNG exports too.

## Export / import

- **PNG** — the photo with overlays and legend, including all available photo and frame measurements. The legend grows to fit its rows; frame-only exports do not require a saddle marker.
- **JSON** — the session (schema **version 6**): optional `headbottom`, `seattop`, `toprear`, and `topfront` points and nullable `frontCentreMm`, `chainstayMm`, `bbDropMm`, `seatTubeLengthMm`, `headTubeLengthMm`, `headTubeAngleDeg`, `forkRakeMm`, `forkLengthMm`, `effectiveSeatTubeAngleDeg`, `effectiveTopTubeMm`, and `topTubeAngleDeg` results are additive; older v6 files import with missing points null and results recomputed. Imports accept schema versions 1–6.
- **Bundle (`.esta`)** — one self-contained file with the photo **and** its measurements: a 13-byte header (`ESTA` magic, format version 1, manifest length, image length), a UTF-8 JSON manifest (`format: "esta-bundle"`, tab name, export time, the version-6/7 scene, photo name/type/size) and the original image bytes. **Import** (toolbar button or drag-and-drop) accepts a bundle without the source photo: it creates a new tab with the image cached and every marker, calibration value and readout restored. Files are validated on import — wrong magic, truncated payload, inconsistent lengths or an invalid scene are rejected with a notice instead of a broken tab. Bundles are the portable session archive; JSON remains the small, photo-free interchange format.

**The JSON contains no photo data** (that's why the files stay small). It stores only point coordinates and numbers — the coordinates are **image-relative** and the file carries `imageRotationDeg`, the bitmap's net rotation at export time. On import the points are mapped across the rotation difference between the file and the current display, so they land **on the same physical features** whether or not **Level image** was ever used (same orientation → an exact no-op). **Keep the photo next to its JSON** — to restore a session later, load the photo first, then click **Import** and pick the JSON. The readouts come back identical. The tool warns if the JSON's photo name doesn't match the loaded photo. Use a **bundle** when the photo must travel with the numbers.

## Bike tabs — several bikes, saved locally

The tab strip holds **one tab per bike**: either photo measurements or geometry-chart inputs. Tabs use flat labels with an underline on the active tab, separate from the outlined action buttons. Tab labels are never underlined, including on focus. Tabs show the bike name without eSTA. Photo tabs prefix the name with 📷; chart tabs and empty tabs show only the name. Labels stay the same when switching bikes or updating measurements.

- **`+ New bike`** creates and activates an empty tab with two starting choices: **Measure from a photo → Choose photo** opens the image picker; **Enter geometry manually → Enter measurements** opens the geometry-chart form. Both methods populate that same tab, without creating another one. Photo tabs take the image's base name once loaded; manual tabs use the name entered in the form.
  Empty tabs retain the choice screen when revisited or reloaded. Cancelling the photo picker leaves both choices available; cancelling manual entry returns to the choice screen.
- **Switching tabs** saves the current bike first, then restores the target: photo → rotation → scene → fitted view, so measurements are identical to when you left them. The previous canvas frame stays visible while the target photo loads; the tool replaces it when the photo is ready.
- **Reordering tabs:** drag a bike tab and drop on the left or right half of another bike tab to insert it before or after that tab. A vertical marker shows the drop position. The order is saved locally and restored on reload. With a bike tab focused, **Alt+Left Arrow / Alt+Right Arrow** moves it one position. Once opened, the **Compare** tab stays at the end when you switch bikes during the current page session. Select it to return to the same comparison.
- **Renaming tabs:** double-click a bike tab to replace its label with an input inside the tab. The current name is selected. Enter or clicking outside saves; Escape cancels. The **Compare** tab cannot be renamed.
- **The tab menu** — **right-click** a bike tab on desktop or **long-press** on touch — offers **Rename** (closes the menu and edits the name inside the tab), **Duplicate** (scene + photo copied into a new tab inserted right after the source), **Delete** (removes the tab; deleting the *active* tab selects the previous neighbour, falling forward to the next one when it was first; deleting a *non-active* tab never touches the scene you're looking at; the last remaining tab cannot be deleted), **Export JSON** and **Export PNG** (both reuse the normal export paths for that tab — the menu offers to switch first when a non-active tab's PNG is requested), and **Export bundle (.esta)** (works for any tab with a saved scene, active or not).
- The strip never steals canvas input: Space still pans, right-click still opens the marker menu, markers drag and the wheel zooms exactly as before.

**Where the data lives — everything stays on your machine:**

- **IndexedDB (primary):** database `esta-photo-tool`, version 1, object store `tabs`, keyed by tab id. A record is `{ id, name, createdAt, updatedAt, scene, photo }`. Photo scenes retain the version-6 JSON schema; `photo.blob` stores the original bitmap, not a leveled copy. Restore reapplies `imageRotationDeg` once before restoring markers. Geometry-chart scenes use version 7 with canonical `geometry` inputs and `photo: null`; their schematic is regenerated, not saved as a photo.
- **localStorage (mirror):** `esta.tabs.index.v1` (tab ids, names, active tab) and `esta.tabs.scene.<tab-id>` (the scene JSON per tab). The mirror keeps the *numbers* alive even when a photo write fails or IndexedDB is unavailable.
- **Image cache:** a user-chosen photo is written to IndexedDB **immediately** after it decodes, not only after the ~400 ms debounce, so closing or revisiting the page right away still finds the image. The app requests persistent storage (`navigator.storage.persist()`) so the browser keeps photos out of best-effort eviction, and a save skips records whose scene, name and photo blob are unchanged — editing markers never rewrites a multi-megabyte image blob.
- **Autosave:** debounced ~400 ms after any scene change (marker place/drag/nudge, calibration edits, scale-source switch, Level / Rotate / Reset, imports), plus on tab switch and on `visibilitychange`/`pagehide`.
- **Degradation (never a crash):** if IndexedDB can't be opened, tabs restore their numbers from the localStorage mirror and a one-line notice in the strip explains; switching to a tab whose photo isn't stored shows a "load it again" notice — re-loading the same photo re-applies the saved markers automatically. A `QuotaExceededError` on the write shows a friendly notice naming the tab whose photo couldn't be saved; the metadata, the numbers and the session keep working.
- **Not per-tab:** viewport pan/zoom, protractor on/off and preview angle θ are app-global. Photo JSON exports remain v6 with v1–v6 imports; chart JSON exports/imports use v7.

## Geometry charts — compare a frame without a photo

Manual entry opens a **diagram-first geometry workbench**, inspired by Bike Geometry Calculator. Select **Frame geometry** or **Bike fit** to choose the dimensions shown; click a diagram label (or focus it and press Enter/Space) to focus its input. Valid measurements redraw the schematic to scale as you type. Incomplete or invalid inputs show an explicitly labelled **measurement guide**, not guessed geometry; its example positions never populate your fields or get saved. A derived reach is labelled on the diagram while its input stays blank. On narrow screens, scroll the diagram to see all dimensions; the inputs and Save/Cancel controls remain below it.

Use **`+ New bike` → Enter measurements** to enter a manufacturer's geometry chart in the new tab. Give it a name and frame size, then enter:

- **Stack and reach:** vertical and horizontal distances from BB centre to the top centre of the head tube.
- **Wheelbase, chainstay length and BB drop:** chainstay is the straight-line BB-to-rear-axle distance. Positive drop puts the BB below the axles; negative values represent BB rise. Both axles are assumed to be at equal height.
- **Optional tube angles and lengths:** seat-tube length is measured from BB centre to top centre; head-tube length is along the steering axis. A tube length requires its corresponding angle. Unknown tube endpoints are omitted from the schematic rather than guessed.
- **Reach fallback:** if reach is unavailable, supply effective/horizontal top tube and seat-tube angle. Reach = top tube − stack / tan(seat-tube angle). This assumes the seat axis passes through the BB and the horizontal top tube is measured at head-tube-top height. Manufacturer conventions vary; prefer published reach when available. Explicit reach takes precedence.

Click **Add chart bike** to populate the current tab. The tool draws a labelled, dimensionally scaled schematic. **Edit geometry** reopens the inputs; **Save geometry** updates the same bike. Invalid or incomplete entries leave the saved bike unchanged; **Cancel** discards the form (returning an empty tab to the method chooser). Chart points cannot be dragged: edit the dimensions instead. Pan, zoom, PNG and JSON export remain available.

**Unsaved manual entry stays with its bike while you switch tabs.** Returning to that bike reopens its draft with the entered name, measurements and validation feedback intact, including when you visit Compare or create another bike. Drafts are kept separately for each bike in the current page session; they do not change saved geometry until **Save** succeeds. **Cancel** discards that bike's draft. Save your work before refreshing or closing the page.

**A frame's seat-tube angle is not saddle eSTA.** Frame dimensions alone do not establish saddle or handlebar position. To compare those fit points, optionally enter both the actual BB→saddle 80 mm-point diagonal and saddle eSTA, and/or handlebar stack and reach measured at the bar centre inside the stem clamp. Without those inputs, the comparison shows **Not measured**, not invented fit values. Frame stack/reach exclude the headset, spacers and stem.

Open **`+ Compare`** to compare chart and photo bikes together. Both use the existing BB alignment, horizontal axle datum and common mm scale. Select your current bike as **Reference**; every other included bike gets a sidebar card with key differences grouped into **Saddle**, **Frame**, and **Handlebar**. Differences use directions such as **12.0 mm higher** or **8.0 mm closer**, not good/bad ratings. Values equal at the displayed 0.1 mm precision say **Same as reference**. Expand **All measurements** for absolute values with units and signed differences (bike − reference), including saddle angle and saddle-tip distances. Missing reference measurements say **Not measured on reference**. Include/exclude bikes or switch the reference to update all cards. A photo comparison needs its optional **Head tube** marker for a frame stack/reach difference. Photo overlays apply only to bikes with actual photos.

When **Reference** is a photo bike, its photo is the top layer of the photo overlay. Other photos keep their tab order. A chart reference does not change photo order.

**All measurements → Frame** shows frame seat-tube angle (STA), seat-tube length, BB drop, chainstay length, head-tube angle, reach and stack. Chart bikes use their entered frame dimensions, even when tube lengths are absent. Photo bikes derive dimensions from calibrated markers; STA uses the BB→seat-tube-top axis, not the saddle point. Missing markers or inputs remain **Not measured**. The nested **Saddle** dropdown keeps saddle eSTA, BB→saddle distance, setback and saddle-tip measurements separate from frame geometry. Handlebar measurements remain available below it.

Comparison bikes use eight high-contrast colors, ordered by perceptual separation in OKLab rather than equal HSV hue steps. A bordered color square beside each bike name in the comparison list and cards identifies its canvas color. Names keep their normal text color for readability. Canvas lines, markers, color squares and PNG exports share the same colors. Colors repeat after eight bikes. Color alone does not guarantee separation for every type of color vision.

Chart bikes support the normal rename, duplicate, delete and local persistence workflow. **JSON** exports a self-contained v7 scene containing `source: "geometry-chart"`, its name and geometry inputs. **Import** opens it as a new chart tab without requiring a photo, recomputing points from the inputs. Photo JSON imports still target the current photo bike and require its matching photo.

The chart-entry workflow is inspired by [Bike Geometry Calculator](https://bikegeocalc.com/); no external service or runtime dependency is used.


## Photo guide — get a good photo

The tool's accuracy is only as good as the photo. For ~±1° confidence:

- **Perpendicular to the bike plane.** Stand directly to the side, camera sensor plane parallel to the bike. Any angle introduces perspective skew.
- **Camera at ≈ BB height.** Roughly level with the bottom bracket, pointing straight at it. This minimises vertical foreshortening.
- **Step back and zoom.** Use a longer focal length (or digital zoom *after* stepping back) rather than standing close with a wide lens. Wide-angle close-ups are the #1 source of perspective distortion — avoid them.
- **Bike upright.** Leaning the bike shifts the axles and saddle sideways relative to the BB.
- **Either orientation works.** The tool takes world-up from the photo (assuming the photo is roughly upright) and measures angles relative to the axle line, so a bike facing left or right in the frame is fine — click rear axle, front axle, BB, saddle in that order regardless. The sidebar's roll readout shows the axle line's tilt so you can sanity-check the camera angle.
- **Both axles and the full saddle in frame.** Plus the BB, obviously. Leave a little margin around each.
- **No people, no trainer clutter** over the axles/BB/saddle if you can help it — you need clean sightlines to click the centers.

## Physical validation procedure (cross-check the tool)

Don't trust the photo alone — verify with a plumb line and a tape:

1. Hang a plumb line from the saddle's **80 mm point** (the same spot you clicked).
2. Measure the **horizontal distance from the BB spindle center to the plumb line** — this is the **setback**.
3. Measure the **vertical difference** between the saddle 80 mm point and the BB — this is the *vertical component* (internal to the tool; the tool's **Height** readout is not this number).
4. Compute `eSTA = atan2(vertical, setback)` (in degrees).
5. The tool's eSTA must agree with this within **~1°**.
6. Also compare the tool's **diagonal** (BB→saddle point) against your direct **tape measurement** — they should match within **±2–3 mm**. The tool's **Height** readout is that same straight-line BB→point distance, so it repeats the diagonal by design.

If the plumb-line eSTA and the photo eSTA disagree by more than ~1°, re-check the photo setup (perpendicularity and camera height are the usual culprits) or the clicked points.

## EXIF orientation note

Modern browsers automatically apply the EXIF rotation tag when displaying a photo, so phone photos usually just work. If a photo appears rotated or sideways, pre-rotate it in any image editor and re-save before loading it here.

## Develop / build

The application uses **React 19 and strict TypeScript**. React owns the controls, forms, tabs, menus and readouts; a small external store owns active editing and persistence. The imperative canvas engine is shared by live display and PNG export. Pure domain modules under `src/domain/` own geometry, scene normalization and comparison math.

Controls use local **shadcn/ui** source under `src/components/ui/`, with Radix primitives and Tailwind CSS v4. `components.json` configures the shadcn CLI. Theme variables live in `src/styles.css`; the esbuild pipeline compiles Tailwind during builds and development.

```sh
npm ci
npm run build                    # strict typecheck, then production bundle
```

The build writes a local classic-script IIFE (`dist/app.js`), `dist/app.css`, `dist/index.html`, and `dist/vendor/fonts/`, including font attribution. React, Radix primitives and shadcn/ui controls are bundled together; there are no runtime module fetches, CDN dependencies or generated chunks. The generated `dist/` is gitignored; test photos are not included.

```sh
npm run dev                      # StrictMode development app at http://127.0.0.1:5173
npm run typecheck                # strict compiler check without emitting files
```

The optional development server watches the same output paths. Stop it before creating the final production build.

The migration preserves photo JSON v1–v6 imports/v6 exports, chart v7 JSON, existing localStorage envelopes and IndexedDB `esta-photo-tool` version 1. Photo decoding is guarded by tab ownership and lifecycle generations; only original photo blobs are persisted, with saved rotation reapplied during restore. Viewport and protractor preview remain session-only.

### Tests

```sh
npx playwright install chromium  # once, if Chromium is not already cached
npm run build
npm test
npm run test:ui                   # focused offline shadcn/ui interaction smoke test
npm run test:bundle               # .esta bundle codec + browser round trip and image cache
npm run test:acceptance
npm run test:large
node test/loupe.test.js           # focused magnifier point/replacement/zoom check
```

- **Numerical tests** — TypeScript tests run through `tsx`, covering photo projection/rotation and chart reconstruction, tube endpoints, derived reach, signed BB drop, explicit saddle/bar positions, JSON roundtrip and invalid inputs.
- **Browser acceptance** — opens production `dist/index.html` from `file://` in an offline Chromium context. Exercises shadcn/ui controls through native inputs and accessible roles, photo placement/drag/nudge, Space-pan and cursor-anchored zoom, left-facing geometry, calibration, protractor/ghost pixel checks, PNG/JSON downloads, legacy rotation fixtures, tabs/rename/duplicate/delete, local-save and storage-failure recovery. Also covers same-tab chooser/manual cancellation, invalid and valid chart submissions by button and Enter, chart JSON/reload/derived-reach editing, chart PNG pixels, mixed photo/chart comparison, inclusion/reference/overlay controls, original root-URL storage continuity, and delayed-decode ownership. Independent comparison geometry, rendered-pixel alignment and three-photo overlay heap checks remain in the harness. Runtime HTTP(S)/WebSocket attempts and console/page errors fail the run.
- **Large-photo robustness** — requires `ffmpeg` and `ffprobe`; generates fixtures under gitignored `testdata/` if needed. Loads and measures an approximately 42MP original, exercises the 30MP PNG export cap (output must be between 20MP and 31MP), verifies JSON roundtrip, and recovers from an 8×8 image through Demo. Runs offline with runtime-network and console/page-error checks.

The `testdata/` directory (the acceptance photos `bike.jpg` / `bike_left.jpg` + `ATTRIBUTION.md`, plus the round-10 level-import fixtures `levelbug-unrotated.json` / `levelbug-rotated.json` — both required: the harness fails outright without them) is **gitignored** — it is test input only, not part of the shipped app. Recreate the two photos from a fresh clone (the Commons original faces left; `bike.jpg` is its mirror so the harness covers both orientations):

```
mkdir -p testdata && cd testdata
curl -L -o bike_left.jpg "https://commons.wikimedia.org/wiki/Special:FilePath/Columbia_ITT_bicycle.jpg"   # original orientation: front wheel LEFT
ffmpeg -v error -i bike_left.jpg -vf hflip -q:v 2 -y bike.jpg                                            # mirrored: front wheel RIGHT
```

Attribution/licence (CC BY-SA 3.0, Thomas Ducroquet) and the landmark table live in `testdata/ATTRIBUTION.md`; the harness assumes this specific photo — a verified near-lateral side view with both axle centers, the crank spindle and the saddle visible as click targets.
