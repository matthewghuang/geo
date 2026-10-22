# eSTA Photo Measurement Tool

Measure a bike's **effective seat tube angle (eSTA)** from a single lateral (side-on) photo. Load a photo, click four points — rear axle, front axle, crank spindle (BB), and the saddle's 80 mm point — and the tool reports eSTA plus the full saddle bookkeeping: **BB→saddle diagonal, setback, and height**, all in millimetres. **Height = the straight-line BB→point tape distance — the same number as the diagonal; the vertical component is internal** (it still drives eSTA and every drawn arc/line, it is simply never shown as a "height" readout). An optional fifth click on the **saddle tip (nose)** adds the standard **nose setback** and **tip height** (likewise the straight-line BB→tip distance), measured against the **BB vertical plane** — the same datum every setback number uses, drawn on the photo as a dashed steel-blue line. Two more optional clicks — the **head tube top** and a **handlebar** reference point — add frame **stack** and **reach** relative to the BB (plus a bar-vs-head-tube delta), the numbers framebuilders and fit tools quote. A built-in protractor overlay shows what *other* eSTA values would look like, including a pure-rotation preview (the saddle sliding along a constant-radius arc around the BB) and a schematic **ghost saddle** at the target angle, with the **altered setback** numbers for the move.

Everything runs **entirely in your browser**. There is no server, no upload, no network call. The photo is read locally (`FileReader`) and **never leaves your machine**. The UI font (Roboto, weights 400/500, latin subset) is vendored locally under `vendor/fonts/` (Apache-2.0, see `vendor/fonts/ATTRIBUTION.md`) so Material components render consistently — still fully offline, no CDN.

## How to open

**Double-click `index.html`.** That's it — no install, no server, no build step needed to *use* the tool. It works from `file://` in any modern browser (Chrome, Firefox, Safari, Edge).

(If you prefer a server: `python3 -m http.server` in this folder, then open `http://localhost:8000`.)

## The click flow (7 steps — the last three optional)

1. Load a photo (file picker, or drag-and-drop onto the canvas).
2. Click **1 · Rear axle** — then click the **center of the rear axle**.
3. Click **2 · Front axle** — then click the **center of the front axle**.
4. Click **3 · Crank spindle** — then click the **center of the crank spindle (bottom bracket)**.
5. Click **4 · Saddle 80 mm point** — then click the point on the saddle where its local width is **80 mm** (the Ronan McLaughlin convention — the same reference point used for all your saddle numbers).
6. *(Optional)* Click **5 · Saddle tip** — then click the tip (nose) of the saddle to get the standard nose setback and tip height. Everything else works without it; the tip readouts show **—** until it is placed.
7. *(Optional)* Click **6 · Head tube** — then click the **top center of the head tube** (the frame's stack/reach reference point). The teal `HT` marker and the head-tube stack/reach line appear; without it those readouts show **—**.
8. *(Optional)* Click **7 · Handlebar** — then click the **handlebar reference point** (bar top center at the stem, or the hoods — it is whatever point you want to measure). The magenta `HB` marker and the handlebar stack/reach line appear; without it those readouts show **—**.

The step buttons auto-advance as you go. Click any marker to select and drag it; **arrow keys nudge** the selected marker by 1 image pixel (**Shift** = 5 px). **Escape** cancels the active step.

**Hold Space to pan.** Press and hold **Space** and left-drag anywhere on the canvas to pan the photo (the cursor turns into a hand). While Space is held the left button **never places or moves a point** — even with a marking tool active — and the active tool/step chip stays exactly as it was, so marking resumes as soon as you release Space. If the window loses focus while Space is down, the pan mode is dropped automatically — it can never get stuck.

**Right-click marking-tool menu.** Right-clicking the canvas opens a small tool menu at the cursor listing all seven marking tools (Rear axle, Front axle, Crank spindle, Saddle 80 mm point, Saddle tip, Head tube, Handlebar), with the currently-active tool highlighted. Picking an item activates that tool exactly like clicking the toolbar chip; the toolbar chips keep working as-is. The menu closes on selection, on **Escape** (which closes *only* the menu — the active tool is left unchanged), or on clicking anywhere else. A right-click never places a marker and never pans the view.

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

- **PNG** — the photo with all overlays burned in (markers, protractor, BB vertical line, and the ghost saddle when the protractor is on), plus a legend (eSTA, diagonal, setback, height, tip setback/height when the tip is placed, head tube / handlebar stack+reach when those points are placed, wheelbase, px/mm, roll, photo name, date). After **Level image**, the leveled bitmap is baked in. Saved as `<photoName>-esta.png`.
- **JSON** — the session (schema **version 6**): points (including the optional `tip`, `headtube` and `bar`), the `imageRotationDeg` rotation field, wheelbase, and the computed results (including `tipSetbackMm` / `tipHeightMm` and the v5 `headtubeStackMm` / `headtubeReachMm` / `barStackMm` / `barReachMm`, each `null` when its point is unplaced; `heightMm` / `tipHeightMm` follow the straight-line height convention, so `heightMm` equals `diagonalMm`). Saved as `<photoName>-esta.json`. Imports accept schema versions 1–6.

**The JSON contains no photo data** (that's why the files stay small). It stores only point coordinates and numbers — the coordinates are **image-relative** and the file carries `imageRotationDeg`, the bitmap's net rotation at export time. On import the points are mapped across the rotation difference between the file and the current display, so they land **on the same physical features** whether or not **Level image** was ever used (same orientation → an exact no-op). **Keep the photo next to its JSON** — to restore a session later, load the photo first, then click **Import** and pick the JSON. The readouts come back identical. The tool warns if the JSON's photo name doesn't match the loaded photo.

## Bike tabs — several bikes, saved locally

The tab strip at the top of the window holds **one tab per bike** — each tab keeps that bike's own photo, markers, calibration and image rotation, and the label shows the bike name with its eSTA at a glance (e.g. `Aero - 73.6°`): live on the active tab, last-saved on the others.

- **`+ New bike`** creates a tab, makes it active, and opens the photo picker. The tab is named after the photo's base name once you choose one, else `Bike N`.
- **Switching tabs** saves the current bike first, then restores the target: photo → rotation → scene → fitted view, so measurements are identical to when you left them.
- **The tab menu** — the `⋮` button on the active tab, **right-click** on desktop, **long-press** on touch — offers **Rename** (inline field: Enter commits, Escape cancels), **Duplicate** (scene + photo copied into a new tab inserted right after the source), **Delete** (removes the tab; deleting the *active* tab selects the previous neighbour, falling forward to the next one when it was first; deleting a *non-active* tab never touches the scene you're looking at; the last remaining tab cannot be deleted), **Export JSON** and **Export PNG** (both reuse the normal export paths for that tab — the menu offers to switch first when a non-active tab's PNG is requested).
- The strip never steals canvas input: Space still pans, right-click still opens the marker menu, markers drag and the wheel zooms exactly as before.

**Where the data lives — everything stays on your machine:**

- **IndexedDB (primary):** database `esta-photo-tool`, version 1, object store `tabs`, keyed by the tab id. A record is `{ id, name, createdAt, updatedAt, scene, photo }` where `scene` is *exactly* the version-6 JSON export object and `photo.blob` is the **original as-loaded bitmap** (the picked `File`, or a PNG of the demo canvas) — never the baked leveled copy. Restore re-applies `imageRotationDeg` once on that original and then applies the scene — identical to "load photo + import JSON", so a tab saved while leveled comes back with identical measurements *and* identical point coordinates.
- **localStorage (mirror):** `esta.tabs.index.v1` (tab ids, names, active tab) and `esta.tabs.scene.<tab-id>` (the scene JSON per tab). The mirror keeps the *numbers* alive even when a photo write fails or IndexedDB is unavailable.
- **Autosave:** debounced ~400 ms after any scene change (marker place/drag/nudge, calibration edits, scale-source switch, Level / Rotate / Reset, imports), plus on tab switch and on `visibilitychange`/`pagehide`.
- **Degradation (never a crash):** if IndexedDB can't be opened, tabs restore their numbers from the localStorage mirror and a one-line notice in the strip explains; switching to a tab whose photo isn't stored shows a "load it again" notice — re-loading the same photo re-applies the saved markers automatically. A `QuotaExceededError` on the write shows a friendly notice naming the tab whose photo couldn't be saved; the metadata, the numbers and the session keep working.
- **Not per-tab:** viewport pan/zoom, protractor on/off and the preview angle θ are app-global. A tab's `scene` is the v6 export object verbatim — the JSON schema and its v1–v6 import acceptance are unchanged.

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

The app itself is **three static files** — `index.html`, `app.js`, `geometry.js` — with no runtime dependencies. The `package.json`, `vendor-entry.js`, and `vendor/material.js` files are **build-time only**: they produce the locally-bundled Material Web Components (`vendor/material.js`) so the UI works from `file://`. You never need them to *use* the tool.

Rebuild the vendor bundle (only needed if you add/remove Material components):

```
npm install                      # installs @material/web + esbuild (dev only)
npx esbuild vendor-entry.js --bundle --format=iife --minify --outfile=vendor/material.js
```

`vendor/material.js` is a classic-script IIFE — checked into the repo so the app opens from `file://` without any build step.

The geometry math (`geometry.js`) is pure and unit-tested in Node with zero dependencies:

```
node test/geometry.test.js       # or: npm test
```

Expected output ends with `10 tests passed`.

### Tests

- **Unit tests** — `node test/geometry.test.js` (or `npm test`). 10 tests, plain Node, zero dependencies.
- **Browser acceptance** — `node test/acceptance.js`. Loads the real `index.html` from `file://` in headless Chromium and exercises the full app: Material component upgrade, demo scene, protractor (slider/presets/switch), wheelbase scaling, PNG/JSON export, import round-trip, a real-photo click flow (load photo → 4 clicks → readouts → export → re-import), orientation invariance (the left-facing case via `testdata/bike_left.jpg` must measure identically to its right-facing mirror), interaction fidelity (a dragged marker lands where it was dropped, the readouts track the drag and restore when it's dragged back, arrow-key nudge is 1 image px / Shift = 5 px, the `#calOut` px/mm figure updates live when an axle marker moves, step-chip select / Escape cancel / no point placed on an empty click, wheel zoom about the cursor (the image point under the cursor stays fixed), drag-pan keeps markers' image-space coordinates, and the loupe inset is drawn only while a step is active), and the warning paths ("saddle forward of BB?" setback warning and the import photoName-mismatch warning). Round-2 coverage: the saddle-diagonal calibration mode (diagonal-mode px/mm, readouts, scale-invariance of eSTA across modes, the amber cross-check at a wrong diagonal), JSON v2 export + v1/v2 import compat, and the vendored-Roboto font checks (`document.fonts.check`, `md-*` computed font-family). Round-3 coverage: the optional saddle tip (demo readouts 90.0/646.3 under the straight-line height convention, live drag updates, the "mm ahead" rendering when the tip lands in front of the BB, JSON round-trip carrying `points.tip` + `results.tipSetbackMm`/`tipHeightMm`, and v1/v2/pre-v4 import compat), the always-on BB vertical line (canvas pixel probe at the expected column), and the current schema version. Round-4 coverage: the ghost saddle at the target eSTA — the `#ghostOut` altered-setback readout against the demo fixture at θ=80 and θ=74 (tol 0.15), the ghost tip pixel position (state hook, ±1.5 px), the equal tip/80 mm-point Δ consequence, a violet-pixel probe of the ghost in the PNG export (with a protractor-off control), tip-drag offset preservation, and the hint text when the tip is missing. Round-5 coverage: the height = diagonal convention (`#outH` text-equals-`#outD`, constant preview height with 0.0 height Δ, `heightMm === diagonalMm` in the JSON). Round-6 coverage: the Level image / Reset rotation buttons (disabled-state gating on roll and on the snapshot, the `rotateScene(3)` test hook, roll → 0.00 with every readout invariant and BB back at (500,700), the leveled bitmap proven in the PNG export via the baked "wheelbase 1000 mm" text position, reset restoring the +3° state and re-leveling) and the ghost's side-profile silhouette (perpendicular violet extent at the ghost 80 mm point inside 25–55 mm — the old top-down footprint measured 58.15 mm there — plus the unchanged nose-box probe). Round-7 coverage: the optional head tube + handlebar markers (demo stack/reach 540.0/380.0 and 610.0/470.0, the `+90.0 reach / +70.0 stack` bar-vs-head-tube delta, live head-tube drag updates, the left-facing mirrored demo reproducing the same values via the calibrated up/forward vectors, rotation invariance under `rotateScene(3)`, and em-dash readouts when the points are absent from v2/v4 imports), the v5 JSON schema (`points.headtube`/`points.bar` + `headtubeStackMm`/`headtubeReachMm`/`barStackMm`/`barReachMm`, v1–v5 import compat), and the right-click marking-tool menu (7 items in chip order, active-tool highlight, Escape closes only the menu, and a right-click/right-drag never marks or pans). Round-9 coverage: the rotation-aware JSON schema v6 — `imageRotationDeg` tracked through rotate / Level image / Reset rotation and exported (0 on a fresh photo), imports mapping points across orientations onto the same physical features (same-session round-trip with unchanged readouts, the rotated export onto the original photo and the original export onto the rotated display landing on the fixture coords, the Level-button flow with a non-cancelling follow-up rotation, a v5 file without the field behaving as rotation 0, and the v1–v6 version guard text). Round-10 coverage: the level-import fixtures (`testdata/levelbug-unrotated.json` / `levelbug-rotated.json`, two exports of the same 4080×3072 photo) exercised through a synthetic blank 4080×3072 bitmap — a leveled export imported onto the original photo landing on the unrotated fixture coords with the results-block readouts, the Level-button flow with a re-import asserted against `R(currentRotationDeg − 0)` computed in-test (plus the cross-check against the rotated fixture), `imageRotationDeg` stored at full precision (−roll to 1e-9, never 3-dp rounded), the fixture-based same-orientation identity, and an export/import round trip at rotation 3 reproducing the measurements in both directions. Round-11 coverage: the multi-bike tab strip (three tabs on three different synthetic photos with fixture-exact numbers, switch round trips with byte-identical readouts, reload persistence of names/labels/points/readouts/active tab, storage evidence via direct IndexedDB object-store reads plus the localStorage mirror, rename Enter/Escape, duplicate, delete with non-active isolation, previous/next neighbour selection and the zero-tab guard, the leveled rotation round trip with identical point coordinates, Space/arrow input safety with a focused `md-primary-tab`, and both storage degradations — `indexedDB.open()` failing and a `QuotaExceededError` on write — with restore, notice and session-continuity assertions). 243 checks; exits nonzero on any failure. Needs `npm i -D playwright` once; it reuses the cached Chromium in `~/.cache/ms-playwright` (no browser download required).
- **Large-photo robustness** — `node test/large-photo.test.js` (or `npm run test:large`). Loads a generated ~42 MP photo (8000 px wide, upscaled from `testdata/bike.jpg`), places four points, and checks the readouts, the PNG export's 30 MP downscale cap (`MAX_EXPORT_PX` — asserted both ≤ 3.1×10⁷ and ≥ 2×10⁷ px² so the big path really ran), the JSON export/import round-trip on the big image (including the version-6 JSON contract: `calibration` block, `imageRotationDeg`, points/results/wheelbase fields, the optional `tip`/`headtube`/`bar` points and their `tipSetbackMm`/`tipHeightMm`/`headtubeStackMm`/`headtubeReachMm`/`barStackMm`/`barReachMm` results, `heightMm` equal to `diagonalMm`, no photo data embedded), and a degenerate 8×8 image that must not break the page (the demo self-check has to PASS again afterwards). Zero console errors and zero page errors throughout. The fixtures are generated into the gitignored `testdata/` on first run — the ffmpeg commands live in the test script itself.

The `testdata/` directory (the acceptance photos `bike.jpg` / `bike_left.jpg` + `ATTRIBUTION.md`, plus the round-10 level-import fixtures `levelbug-unrotated.json` / `levelbug-rotated.json` — both required: the harness fails outright without them) is **gitignored** — it is test input only, not part of the shipped app. Recreate the two photos from a fresh clone (the Commons original faces left; `bike.jpg` is its mirror so the harness covers both orientations):

```
mkdir -p testdata && cd testdata
curl -L -o bike_left.jpg "https://commons.wikimedia.org/wiki/Special:FilePath/Columbia_ITT_bicycle.jpg"   # original orientation: front wheel LEFT
ffmpeg -v error -i bike_left.jpg -vf hflip -q:v 2 -y bike.jpg                                            # mirrored: front wheel RIGHT
```

Attribution/licence (CC BY-SA 3.0, Thomas Ducroquet) and the landmark table live in `testdata/ATTRIBUTION.md`; the harness assumes this specific photo — a verified near-lateral side view with both axle centers, the crank spindle and the saddle visible as click targets.
