/* app.js — DOM, events, and canvas rendering for the eSTA photo tool.
   Classic script (no modules). Requires geometry.js (window.Geom) loaded first.
   Points are stored in image pixels; the canvas view is translate+scale. */
(function () {
  'use strict';

  var Geom = window.Geom || null;

  // ------------------------------------------------------------------ state
  var state = {
    img: null,                                  // HTMLImageElement or canvas
    view: { zoom: 1, x: 0, y: 0 },              // screen = image * zoom + (x, y)
    points: { rear: null, front: null, bb: null, saddle: null, tip: null,
              headtube: null, bar: null },      // image px
    activeStep: 'rear',                         // 'rear'|'front'|'bb'|'saddle'|'tip'|'headtube'|'bar'|null
    selected: null,                             // point key being dragged/nudged
    wheelbaseMm: 1000,
    scaleSource: 'wheelbase',                   // 'wheelbase' | 'diagonal'
    diagonalMm: null,                           // saddle diagonal reference (mm); null = not entered
    rotationDeg: 0,                             // net bitmap rotation vs the photo as loaded (§15.4)
    protractor: { on: false, theta: 76 }
  };

  var photoName = '';          // loaded photo base name (no extension)
  var levelSnap = null;        // pre-level {img, points} snapshot for Reset rotation (§12.2)
  var warnExtra = '';          // transient warning (import/demo/file errors)
  var drag = null;             // {mode:'pan'|'marker', ...} during pointer capture
  var pointer = { x: 0, y: 0, inside: false };
  var spaceDown = false;       // §14.2: Space held -> temporary pan modifier
  var el = {};                 // cached elements by id

  // ---- §17 multi-bike tabs + local persistence ------------------------------
  // Tab record: { id, name, createdAt, updatedAt, scene: buildScene() object
  // (null while empty), photo: { blob, type, name, width, height } | null,
  // pendingScene: transient, a scene waiting for its photo to be re-loaded }.
  // Storage: IndexedDB 'esta-photo-tool' v1 / store 'tabs' (record above, photo
  // blob = the original File) is PRIMARY; localStorage mirrors the tab index
  // (esta.tabs.index.v1) and each tab's scene JSON (esta.tabs.scene.<id>) so
  // the numbers survive even when IndexedDB or the blob write fails.
  // Protractor/zoom/pan state is app-global and deliberately NOT in a tab
  // (tab.scene is exactly the v6 export object — schema unchanged).
  var tabs = { list: [], activeId: null };
  var DB_NAME = 'esta-photo-tool', DB_VER = 1, DB_STORE = 'tabs';
  var LS_INDEX = 'esta.tabs.index.v1', LS_SCENE = 'esta.tabs.scene.';
  var idbDb = null, idbFailed = false;
  var tabSaveTimer = null;     // ~400 ms debounce after any scene change
  var restoreGen = 0;          // cancels in-flight async photo restores
  var menuTab = null;          // tab the #tabMenu acts on
  var renameCancel = false;    // Escape pressed inside #tabRenameInput
  var longPress = null, longPressFired = false;   // touch long-press -> #tabMenu
  var originalImg = null;      // ACTIVE tab's as-loaded bitmap (never rotated)
  var originalBlob = null;     // its Blob (the original File, or demo toBlob)
  var tabNoticeKind = '';      // 'noidb' | 'save' | 'nophoto' | ''
  var persistSuppress = false; // set by the __estaStorageWipe test hook only

  // ---- §18 Compare tab: BB-aligned, mm-matched multi-bike overlay ------------
  // The Compare tab is a SPECIAL tab id that is never in tabs.list: it is not a
  // bike, owns no photo, and cannot be renamed/duplicated/deleted (its strip
  // element carries no menu button). While it is active,
  // tabs.activeId === COMPARE_ID, so activeTab() is null — captureActiveTab
  // therefore captures nothing and persistIndex only ever serialises
  // tabs.list: a bike scene can never be written into a compare record (there
  // is no compare record in IndexedDB at all — settings live in the LS mirror
  // key LS_COMPARE, which the round-11 __estaStorageWipe prefix-sweep covers).
  // Settings: { included tab ids (null = default), reference id, photo overlay
  // on/off, opacity 0..1, align mode } through the round-11 storage layer.
  var COMPARE_ID = 'compare';           // data-tab-id; newTabId() always prefixes 'tab-'
  var LS_COMPARE = 'esta.tabs.compare.v1';
  var compare = { active: false, included: null, refId: null,
                  overlay: false, opacity: 0.5, alignMode: 'axle' };
  // photo-overlay cache: tabId -> { blob, cnv, iw, ih } (≤2048 px offscreen copy)
  var cmpPhotos = {}, cmpPhotoBusy = false;

  // §13.1: headtube (top center of the head tube, teal) + bar (handlebar
  // reference point, magenta) are OPTIONAL — every feature keeps working
  // without them and their readouts show — until placed.
  var KEYS = ['rear', 'front', 'bb', 'saddle', 'tip', 'headtube', 'bar'];
  var NEXT = { rear: 'front', front: 'bb', bb: 'saddle', saddle: 'tip',
               tip: 'headtube', headtube: 'bar', bar: null };
  var CHIP = { rear: 'btnRear', front: 'btnFront', bb: 'btnBB', saddle: 'btnSaddle',
               tip: 'btnTip', headtube: 'btnHeadtube', bar: 'btnBar' };
  var COLORS = { rear: '#3b82f6', front: '#3b82f6', bb: '#dc2626', saddle: '#16a34a',
                 tip: '#ef7d1a', headtube: '#0d9488', bar: '#c026d3' };
  var LBL2 = { rear: 'RE', front: 'FR', bb: 'BB', saddle: 'SD', tip: 'TIP',
               headtube: 'HT', bar: 'HB' };
  var PRESETS = [74, 76, 78, 80, 82];
  var EXPECTED_E = 77.84505830277777;   // demo fixture ground truth (deg)
  var EXPECTED_D = 664.9060083951716;   // demo fixture ground truth (mm)
  var BBV_COLOR = '#4682b4';            // BB vertical reference line (steel blue, §9.3)
  var GHOST_COLOR = '#8a48be';          // ghost saddle outline (violet, §10.3)
  var GHOST_FILL = 'rgba(138,72,190,0.30)';
  // §12.3: schematic side-profile silhouette (length x THICKNESS, not width)
  // for the ghost outline: [t, d] in mm — t along the nose→tail axis from the
  // ghost tip, d along the axis-perpendicular "up" direction. The top edge
  // (d = 0) runs through the ghost tip (0,0) and the ghost 80 mm point (which
  // sits at the CURRENT tip→80 mm spacing — ~51 mm in the demo — always on
  // the top edge), with a slight tail rise; the body hangs at d < 0
  // (frame-down): thickness ~25 mm at t=25, 38 mm from t≈51 (the demo's ghost
  // 80 mm point) through mid-saddle, ~48 mm near the rounded tail.
  var GHOST_PROFILE = [[0, 0], [12, -17], [25, -25], [40, -32], [51, -38],
                       [100, -39], [140, -41], [180, -44], [215, -47], [235, -48],
                       [244, -40], [250, -22], [250, 6], [230, 5], [180, 2.5],
                       [140, 1], [80, 0], [40, 0]];
  var ZOOM_MIN = 0.05, ZOOM_MAX = 40;
  var LOUPE_PX = 120, LOUPE_ZOOM = 4, HIT_PX = 8, MAX_EXPORT_PX = 3e7;
  var FONT = "'Roboto', system-ui, sans-serif";  // matches the page/typeface tokens (vendored Roboto)

  // --------------------------------------------------------------- utilities
  function $(id) { return document.getElementById(id); }
  function setText(id, txt) { var n = el[id] || $(id); if (n) n.textContent = txt; }
  function setHTML(id, html) { var n = el[id] || $(id); if (n) n.innerHTML = html; }
  function fmt1(v) { return v.toFixed(1).replace('-', '\u2212'); }
  function fmtSigned(v) { return (v < 0 ? '\u2212' : '+') + Math.abs(v).toFixed(1); }
  function fmtTheta(v) { return v.toFixed(2).replace(/\.?0+$/, '').replace('-', '\u2212'); }
  function stripExt(name) { return String(name || '').replace(/\.[^.]*$/, ''); }
  function safeName(name) { return (String(name || '').replace(/[\\/:*?"<>|]+/g, '-') || 'photo'); }

  function download(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function typingInField() {
    var ae = document.activeElement;
    if (!ae) return false;
    var node = (ae.shadowRoot && ae.shadowRoot.activeElement) || ae;
    var tag = (node.tagName || '').toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!node.isContentEditable;
  }

  function setWarnExtra(msg) { warnExtra = msg || ''; }

  // ------------------------------------------------------- geometry accessors
  // §18.1: sceneCalibration is the ONE calibration implementation (the only
  // Geom.calibration call site in app.js): the live single-bike path and the
  // compare overlay — which must calibrate from each tab's STORED scene, never
  // live state — share it, so a tab's compare scale can never drift from what
  // that tab displayed. scene = { points, wheelbaseMm, calibration } — exactly
  // the buildScene()/v6-export shape.
  // §4.1 computes up = {x: forward.y, y: -forward.x}, which is
  // world-up only when the bike faces RIGHT in image coords. §2 assumes the
  // photo is roughly upright, so screen-up is world-up: when up points down the
  // screen (cal.up.y > 0, i.e. a left-facing bike), negate it so heights/eSTA
  // come out positive. forward is left unchanged — for a left-facing bike
  // rearward is +x in the image, so setback = -(d·forward) stays correct.
  // Degenerate-axle errors from Geom.calibration propagate to the callers'
  // existing try/catch guards (getCal, updateReadouts, demoCheck, the compare
  // model). Scale source (§8.1): the axle line ALWAYS defines forward/up/rollDeg;
  // in 'diagonal' mode the mm scale is overridden with the entered
  // BB->saddle-diagonal reference (needs bb + saddle points + diagonalMm).
  function sceneCalibration(scene) {
    var p = scene.points;
    if (!Geom || !p.rear || !p.front) return null;
    var cal = Geom.calibration(p.rear, p.front, scene.wheelbaseMm);
    var up = cal.up.y > 0 ? { x: -cal.up.x, y: -cal.up.y } : cal.up;
    var out = {
      mmPerPx: cal.mmPerPx,
      pxPerMm: cal.pxPerMm,
      forward: cal.forward,
      up: up,
      // Camera roll folded into (-90, 90]: a left-facing photo's raw ~180 deg
      // reads 0.0 for a level shot. Identity for right-facing photos (their raw
      // roll is atan2(forward.y, forward.x) with forward.x > 0, already in range).
      rollDeg: foldRoll(cal.rollDeg)
    };
    var blk = scene.calibration || {};
    if (blk.source === 'diagonal') {
      var diag = Number(blk.diagonalMm);
      if (!(diag > 0) || !p.bb || !p.saddle) return null;
      var sBB = Geom.len(Geom.sub(p.saddle, p.bb));
      if (!(sBB > 0)) return null;
      out.mmPerPx = diag / sBB;   // pxPerMm = |S - BB| px / diagonalMm
      out.pxPerMm = sBB / diag;
    }
    return out;
  }

  function orientedCal() {
    if (!Geom || !state.points.rear || !state.points.front) return null;
    return sceneCalibration({
      points: state.points,
      wheelbaseMm: state.wheelbaseMm,
      calibration: { source: state.scaleSource === 'diagonal' ? 'diagonal' : 'wheelbase',
                     diagonalMm: state.diagonalMm > 0 ? state.diagonalMm : null }
    });
  }

  function foldRoll(rollDeg) {
    if (rollDeg > 90) return rollDeg - 180;
    if (rollDeg <= -90) return rollDeg + 180;
    return rollDeg;
  }

  function getCal() {
    try { return orientedCal(); }
    catch (err) { return null; }
  }

  // ------------------------------------------------------- cross-check (§8.1)
  // The NON-anchor measurement implied by the photo, vs its entered reference.
  // Diagonal mode -> implied wheelbase (always has a reference); wheelbase mode
  // -> implied saddle diagonal (delta shown only when a diagonal is entered).
  function crossCheckData() {
    var p = state.points;
    if (!Geom || !p.rear || !p.front || !p.bb || !p.saddle) return null;
    var cal = getCal();
    if (!cal) return null;
    var axlePx = Geom.len(Geom.sub(p.front, p.rear));
    var sBB = Geom.len(Geom.sub(p.saddle, p.bb));
    if (!(axlePx > 0 && sBB > 0)) return null;
    if (state.scaleSource === 'diagonal') {
      var impliedWheel = axlePx * cal.mmPerPx;
      var dW = impliedWheel - state.wheelbaseMm;
      return { label: 'wheelbase', reads: impliedWheel, ref: state.wheelbaseMm,
               delta: dW, pct: state.wheelbaseMm ? dW / state.wheelbaseMm * 100 : null };
    }
    var impliedDiag = sBB * cal.mmPerPx;
    if (!(state.diagonalMm > 0)) return { label: 'diagonal', reads: impliedDiag, ref: null };
    var dD = impliedDiag - state.diagonalMm;
    return { label: 'diagonal', reads: impliedDiag, ref: state.diagonalMm,
             delta: dD, pct: dD / state.diagonalMm * 100 };
  }

  function fmtCrossCheck(cc) {
    var txt = cc.label + ' reads ' + fmt1(cc.reads) + ' mm';
    if (cc.ref != null) txt += ' (\u0394 ' + fmtSigned(cc.delta) + ', ' + fmtSigned(cc.pct) + '%)';
    return txt;
  }

  function updateCrossCheck() {
    if (!el.crossCheck) return;
    var cc = crossCheckData();
    if (!cc) {
      el.crossCheck.textContent = '';
      el.crossCheck.classList.remove('amber');
      return;
    }
    el.crossCheck.textContent = fmtCrossCheck(cc);
    if (cc.pct != null && Math.abs(cc.pct) > 2) el.crossCheck.classList.add('amber');
    else el.crossCheck.classList.remove('amber');
  }

  // eSTA/diagonal/setback/height bundle, or null when inputs are incomplete.
  // NOTE (§11): res.d is the straight-line BB distance — the DISPLAY convention
  // for "height"; res.q.height (vertical) stays internal to eSTA/drawing math.
  function currentResults() {
    var cal = getCal(), p = state.points;
    if (!cal || !p.bb || !p.saddle) return null;
    return {
      e: Geom.eSTA(p.saddle, p.bb, cal),
      d: Geom.distanceMm(p.saddle, p.bb, cal),
      q: Geom.project(p.saddle, p.bb, cal),
      roll: cal.rollDeg,
      cal: cal
    };
  }

  // §9.4: BB→tip projection {setback, height, dist, ...}; null until the optional tip is placed.
  // Same Geom.project contract as the saddle readouts: setback is measured from the
  // BB vertical plane (positive = behind it), height is above the BB. dist is the
  // straight-line BB→tip distance — the display convention for "tip height" (§11).
  function tipResults() {
    var cal = getCal(), p = state.points;
    if (!cal || !p.bb || !p.tip) return null;
    var q = Geom.project(p.tip, p.bb, cal);
    q.dist = Geom.distanceMm(p.tip, p.bb, cal);
    return q;
  }

  // §13.2: stack/reach of an optional point (headtube/bar) relative to the BB —
  // the STANDARD vertical/horizontal convention, NOT the round-5 diagonal one
  // (that applies only to the saddle/tip Height rows). stack = projection of
  // (point − BB) onto the calibrated frame-up vector (mm, vertical above the
  // BB); reach = forward projection = −Geom.project(...).setback (mm, forward
  // of the BB vertical plane, signed: negative = below / behind the plane).
  // Both come from the calibrated up/forward vectors, so they are rotation
  // invariant. Null until the point (and a calibration + BB) exist.
  function stackReachResults(key) {
    var cal = getCal(), p = state.points;
    if (!cal || !p.bb || !p[key]) return null;
    var q = Geom.project(p[key], p.bb, cal);
    return { stack: q.height, reach: -q.setback };
  }

  // §10.2 model (level-saddle translation): changing eSTA on the same bike
  // slides the saddle along the constant-radius arc (the 80 mm point keeps its
  // BB radius R at angle θ) while the saddle stays LEVEL — so every saddle
  // point translates by the SAME image-px vector. The ghost 80 mm point rides
  // the arc; the ghost tip = ghost 80 mm point + (tip − saddle) px, the fixed
  // current offset, unrotated. Consequence (asserted in test/acceptance.js):
  // the tip's setback change EQUALS the 80 mm point's setback change.
  function ghostData() {
    var cal = getCal(), p = state.points;
    if (!cal || !p.bb || !p.saddle || !p.tip) return null;
    var Rmm = Geom.distanceMm(p.saddle, p.bb, cal);
    var g80 = Geom.pointAtAngle(p.bb, cal, state.protractor.theta, Rmm);
    var off = Geom.sub(p.tip, p.saddle);
    var gtip = { x: g80.x + off.x, y: g80.y + off.y };
    var now80 = Geom.project(p.saddle, p.bb, cal);
    var nowTip = Geom.project(p.tip, p.bb, cal);
    var q80 = Geom.project(g80, p.bb, cal);
    var qTip = Geom.project(gtip, p.bb, cal);
    return {
      theta: state.protractor.theta,
      g80: g80, gtip: gtip,
      setback80: q80.setback, setbackTip: qTip.setback,
      now80: now80.setback, nowTip: nowTip.setback,
      d80: q80.setback - now80.setback, dTip: qTip.setback - nowTip.setback
    };
  }

  // ---------------------------------------------------------- view transforms
  function screenToImage(sx, sy) {
    return { x: (sx - state.view.x) / state.view.zoom, y: (sy - state.view.y) / state.view.zoom };
  }

  function fitView() {
    if (compare.active) return;             // §18: never re-fit the bike viewport under Compare
    var canvas = el.canvas, img = state.img;
    if (!canvas || !img) return;
    var dpr = window.devicePixelRatio || 1;
    var w = canvas.width / dpr, h = canvas.height / dpr;
    var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!(iw > 0 && ih > 0) || !(w > 0 && h > 0)) return;
    var zoom = Math.min(w / iw, h / ih) * 0.98;
    state.view.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));
    state.view.x = (w - iw * state.view.zoom) / 2;
    state.view.y = (h - ih * state.view.zoom) / 2;
  }

  // ----------------------------------------------------------------- drawing
  // drawScene renders image + overlay; shared by the live canvas and PNG export.
  // opts: { tx, ty, zoom, w, h, image, legend, loupe, L } (L = screen-size scale)
  function drawScene(ctx, opts) {
    ctx.save();
    ctx.translate(opts.tx, opts.ty);
    ctx.scale(opts.zoom, opts.zoom);
    ctx.drawImage(opts.image, 0, 0);
    var labels = [];
    var cal = getCal();
    // §10.3 state hook for the acceptance suite: set to the rendered ghost px
    // inside drawGhostSaddle, nulled here so a hidden ghost can't go stale.
    window.__estaGhost = null;
    if (cal && state.points.bb) drawBBVertical(ctx, cal, opts, labels);
    if (state.protractor.on && cal && state.points.bb) drawProtractor(ctx, cal, opts, labels);
    if (state.protractor.on && cal && state.points.bb && state.points.saddle && state.points.tip)
      drawGhostSaddle(ctx, cal, opts, labels);
    drawMarkers(ctx, opts, labels);
    ctx.restore();
    drawLabels(ctx, labels, opts);
    if (opts.legend) drawLegend(ctx, opts);
    if (opts.loupe) drawLoupe(ctx, opts);
  }

  // §9.3: the vertical plane through the BB — the datum every setback number is
  // measured from — seen edge-on in a side photo. Direction = the calibrated up
  // vector (frame-vertical, perpendicular to the axle line). Spans from 350 mm
  // below the BB to 60 mm above the highest of the saddle/tip markers.
  // Always drawn when applicable (live canvas + PNG export share drawScene).
  function drawBBVertical(ctx, cal, o, labels) {
    var bb = state.points.bb, L = o.L, z = o.zoom;
    var topMm = 60, marks = [state.points.saddle, state.points.tip], i, h;
    for (i = 0; i < marks.length; i++) {
      if (!marks[i]) continue;
      h = Geom.project(marks[i], bb, cal).height;
      if (h + 60 > topMm) topMm = h + 60;
    }
    var ppm = cal.pxPerMm;
    var x0 = bb.x - cal.up.x * 350 * ppm, y0 = bb.y - cal.up.y * 350 * ppm;
    var x1 = bb.x + cal.up.x * topMm * ppm, y1 = bb.y + cal.up.y * topMm * ppm;
    ctx.save();
    ctx.strokeStyle = BBV_COLOR;
    ctx.lineWidth = 1.2 * L / z;
    ctx.setLineDash([6 * L / z, 5 * L / z]);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.restore();
    labels.push({ x: x1, y: y1, text: 'BB vertical', color: '#cfe1f0',
                  outline: '#274055', size: 10, dx: 6, dy: 10 });
  }

  function drawProtractor(ctx, cal, o, labels) {
    var bb = state.points.bb;
    var L = o.L, z = o.zoom;
    var Rmm = state.points.saddle ? Geom.distanceMm(state.points.saddle, bb, cal) : null;
    var rayMm = Math.max(state.wheelbaseMm * 0.55, Rmm ? Rmm * 1.1 : 0);
    var a, end, lp;

    // faint rays every 1 deg
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(70,80,90,0.5)';
    ctx.lineWidth = 1 * L / z;
    ctx.beginPath();
    for (a = 60; a <= 90; a++) {
      if (a % 5 === 0) continue;
      end = Geom.pointAtAngle(bb, cal, a, rayMm);
      ctx.moveTo(bb.x, bb.y);
      ctx.lineTo(end.x, end.y);
    }
    ctx.stroke();
    // extended rays every 5 deg
    ctx.strokeStyle = 'rgba(55,65,75,0.7)';
    ctx.lineWidth = 1.2 * L / z;
    ctx.beginPath();
    for (a = 60; a <= 90; a += 5) {
      end = Geom.pointAtAngle(bb, cal, a, rayMm * 1.1);
      ctx.moveTo(bb.x, bb.y);
      ctx.lineTo(end.x, end.y);
    }
    ctx.stroke();
    ctx.restore();
    for (a = 60; a <= 90; a += 5) {
      lp = Geom.pointAtAngle(bb, cal, a, rayMm * 1.17);
      labels.push({ x: lp.x, y: lp.y, text: a + '\u00b0', color: '#f4f6f7', outline: '#2b3238', size: 11 });
    }

    // current actual eSTA ray, thicker, labelled with its value
    if (Rmm != null) {
      var eNow = Geom.eSTA(state.points.saddle, bb, cal);
      end = Geom.pointAtAngle(bb, cal, eNow, rayMm * 1.1);
      ctx.save();
      ctx.strokeStyle = '#cf7018';
      ctx.lineWidth = 2.5 * L / z;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(bb.x, bb.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
      ctx.restore();
      labels.push({
        x: state.points.saddle.x, y: state.points.saddle.y,
        text: 'eSTA ' + eNow.toFixed(1) + '\u00b0',
        color: '#ffd9a8', outline: '#5b3608', dx: 10, dy: -10
      });

      // constant-radius arc (pure-rotation model)
      var Rpx = Rmm * cal.pxPerMm;
      ctx.save();
      ctx.strokeStyle = 'rgba(207,112,24,0.85)';
      ctx.lineWidth = 1.5 * L / z;
      ctx.setLineDash([6 * L / z, 5 * L / z]);
      ctx.beginPath();
      ctx.arc(bb.x, bb.y, Rpx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // ghost dots on the arc at the preset angles
      var g, gp;
      for (g = 0; g < PRESETS.length; g++) {
        gp = Geom.pointAtAngle(bb, cal, PRESETS[g], Rmm);
        ctx.save();
        ctx.strokeStyle = 'rgba(105,112,118,0.95)';
        ctx.lineWidth = 1.2 * L / z;
        ctx.beginPath();
        ctx.arc(gp.x, gp.y, 3.5 * L / z, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        lp = Geom.pointAtAngle(bb, cal, PRESETS[g], Rmm * 1.055);
        labels.push({ x: lp.x, y: lp.y, text: String(PRESETS[g]), color: '#eef0f1', outline: '#2b3238', size: 10 });
      }

      // pure-rotation preview at theta
      var th = state.protractor.theta;
      var pp = Geom.pointAtAngle(bb, cal, th, Rmm);
      ctx.save();
      ctx.strokeStyle = 'rgba(224,123,0,0.95)';
      ctx.lineWidth = 1.6 * L / z;
      ctx.setLineDash([4 * L / z, 4 * L / z]);
      ctx.beginPath();
      ctx.moveTo(bb.x, bb.y);
      ctx.lineTo(pp.x, pp.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#e07b00';
      ctx.beginPath();
      ctx.arc(pp.x, pp.y, 5 * L / z, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      lp = Geom.pointAtAngle(bb, cal, th, Rmm * 1.05);
      labels.push({ x: lp.x, y: lp.y, text: fmtTheta(th) + '\u00b0', color: '#ffd08a', outline: '#5b3608' });
    }
  }

  // §10.3/§12.3: schematic ghost saddle at the target eSTA — semi-transparent
  // violet fill + dashed border. The outline is a SIDE-PROFILE silhouette
  // (length x thickness, not a top-down footprint) built along the tip→80 mm
  // axis: the top edge runs through the ghost tip and the ghost 80 mm point
  // (~250 mm total to the tail), and the body hangs frame-down below it
  // (GHOST_PROFILE in mm: ~25 mm at t=25, 38 mm at the ghost 80 mm point,
  // ~48 mm near the tail). Drawn only when the protractor is on and cal + bb + saddle + tip
  // are all placed (drawScene guards this); live canvas + PNG export share
  // drawScene, so exports carry it too.
  function drawGhostSaddle(ctx, cal, o, labels) {
    var g = ghostData();
    if (!g) return;
    var L = o.L, z = o.zoom, ppm = cal.pxPerMm;
    var ax = Geom.sub(g.g80, g.gtip);
    var alen = Geom.len(ax);
    if (!(alen > 0)) return;
    var axis = { x: ax.x / alen, y: ax.y / alen };      // nose -> tail, image px
    // §12.3: positive profile d runs along the perpendicular that points
    // frame-UP (cal.up); the body hangs at d < 0, i.e. on the frame-down side,
    // away from cal.up. Handle the left-facing case: cal.up is folded to
    // screen-up, so the dot picks the correct side for either orientation.
    var perp = { x: -axis.y, y: axis.x };
    if (perp.x * cal.up.x + perp.y * cal.up.y < 0) { perp.x = -perp.x; perp.y = -perp.y; }
    var i, t, w, vx, vy;
    ctx.save();
    ctx.beginPath();
    for (i = 0; i < GHOST_PROFILE.length; i++) {
      t = GHOST_PROFILE[i][0] * ppm;
      w = GHOST_PROFILE[i][1] * ppm;
      vx = g.gtip.x + axis.x * t + perp.x * w;
      vy = g.gtip.y + axis.y * t + perp.y * w;
      if (i === 0) ctx.moveTo(vx, vy); else ctx.lineTo(vx, vy);
    }
    ctx.closePath();
    ctx.fillStyle = GHOST_FILL;
    ctx.fill();
    ctx.strokeStyle = GHOST_COLOR;
    ctx.lineWidth = 1.5 * L / z;
    ctx.setLineDash([6 * L / z, 5 * L / z]);
    ctx.stroke();
    ctx.setLineDash([]);
    // ghost dots: filled at the ghost tip, hollow ring at the ghost 80 mm point
    ctx.fillStyle = GHOST_COLOR;
    ctx.beginPath();
    ctx.arc(g.gtip.x, g.gtip.y, 3.5 * L / z, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 1.5 * L / z;
    ctx.beginPath();
    ctx.arc(g.g80.x, g.g80.y, 6.5 * L / z, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    labels.push({ x: g.gtip.x, y: g.gtip.y, text: 'tip @ ' + fmtTheta(g.theta) + '\u00b0',
                  color: '#ecd9fb', outline: '#452065', dx: 10, dy: -16 });
    labels.push({ x: g.g80.x, y: g.g80.y, text: '80 mm @ ' + fmtTheta(g.theta) + '\u00b0',
                  color: '#ecd9fb', outline: '#452065', dx: 9, dy: 14 });
    // state hook: the exact image px the renderer used (test/acceptance.js §s)
    window.__estaGhost = { tip: { x: g.gtip.x, y: g.gtip.y },
                           point80: { x: g.g80.x, y: g.g80.y },
                           theta: g.theta };
  }

  function drawMarkers(ctx, o, labels) {
    var L = o.L, z = o.zoom;
    for (var i = 0; i < KEYS.length; i++) {
      var k = KEYS[i], p = state.points[k];
      if (!p) continue;
      var col = COLORS[k];
      ctx.save();
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.5 * L / z;
      var arm = 7 * L / z;
      ctx.beginPath();
      ctx.moveTo(p.x - arm, p.y); ctx.lineTo(p.x + arm, p.y);
      ctx.moveTo(p.x, p.y - arm); ctx.lineTo(p.x, p.y + arm);
      ctx.stroke();
      if (state.selected === k) {
        ctx.setLineDash([3 * L / z, 3 * L / z]);
        ctx.lineWidth = 1 * L / z;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 10 * L / z, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.5 * L / z, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      labels.push({ x: p.x, y: p.y, text: LBL2[k], color: col, dx: 9, dy: -8 });
    }
  }

  // Labels are drawn in screen space so text stays crisp at any zoom.
  function drawLabels(ctx, labels, o) {
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (var i = 0; i < labels.length; i++) {
      var s = labels[i];
      var sx = s.x * o.zoom + o.tx + (s.dx || 0) * o.L;
      var sy = s.y * o.zoom + o.ty + (s.dy || 0) * o.L;
      ctx.font = '600 ' + ((s.size || 12) * o.L).toFixed(1) + 'px ' + FONT;
      ctx.strokeStyle = s.outline || 'rgba(0,0,0,0.75)';
      ctx.lineWidth = 3 * o.L;
      ctx.strokeText(s.text, sx, sy);
      ctx.fillStyle = s.color || '#ffffff';
      ctx.fillText(s.text, sx, sy);
    }
    ctx.restore();
  }

  // 4x loupe inset, follows the cursor while a step is active.
  function drawLoupe(ctx, o) {
    if (!state.activeStep || !state.img || !pointer.inside) return;
    var L = o.L;
    var size = LOUPE_PX * L;
    var x0 = o.w - size - 10 * L, y0 = 10 * L;
    var cx = x0 + size / 2, cy = y0 + size / 2;
    var imgPt = screenToImage(pointer.x, pointer.y);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, size, size);
    ctx.clip();
    ctx.fillStyle = '#1b1d1f';
    ctx.fillRect(x0, y0, size, size);
    var lz = o.zoom * LOUPE_ZOOM;
    ctx.translate(cx, cy);
    ctx.scale(lz, lz);
    ctx.translate(-imgPt.x, -imgPt.y);
    ctx.drawImage(state.img, 0, 0);
    ctx.restore();
    // center crosshair + frame + caption
    ctx.save();
    var ca = 8 * L;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 1 * L;
    ctx.beginPath();
    ctx.moveTo(cx - ca, cy); ctx.lineTo(cx + ca, cy);
    ctx.moveTo(cx, cy - ca); ctx.lineTo(cx, cy + ca);
    ctx.stroke();
    ctx.strokeStyle = '#888f95';
    ctx.strokeRect(x0 + 0.5 * L, y0 + 0.5 * L, size - L, size - L);
    ctx.font = '600 ' + (10 * L) + 'px ' + FONT;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(LOUPE_ZOOM + '\u00d7', x0 + size - 3 * L, y0 + size - 3 * L);
    ctx.restore();
  }

  // Legend box bottom-left of exported PNG.
  function drawLegend(ctx, o) {
    var res = currentResults();
    var cal = getCal();
    var tq = tipResults();
    var lines = [
      'eSTA photo tool \u00b7 ' + (photoName || 'untitled'),
      'eSTA ' + (res ? fmt1(res.e) + '\u00b0' : '\u2014') +
        '    diagonal ' + (res ? fmt1(res.d) + ' mm' : '\u2014'),
      'setback ' + (res ? fmt1(res.q.setback) + ' mm' : '\u2014') +
        '    height ' + (res ? fmt1(res.d) + ' mm' : '\u2014'),
      'wheelbase ' + state.wheelbaseMm + ' mm    ' +
        (cal ? cal.pxPerMm.toFixed(3) + ' px/mm' : '\u2014') +
        '    roll ' + (cal ? fmt1(cal.rollDeg) + '\u00b0' : '\u2014'),
      'exported ' + new Date().toLocaleString()
    ];
    if (tq) lines.splice(3, 0,
      'tip setback ' + (tq.setback < 0 ? fmt1(-tq.setback) + ' mm ahead' : fmt1(tq.setback) + ' mm') +
      '    tip height ' + fmt1(tq.dist) + ' mm');
    // §13.4: head tube / handlebar stack+reach rows when those points are placed
    var li = 3 + (tq ? 1 : 0), sr = stackReachResults('headtube');
    if (sr) lines.splice(li++, 0,
      'head tube stack ' + fmt1(sr.stack) + ' mm    reach ' + fmt1(sr.reach) + ' mm');
    sr = stackReachResults('bar');
    if (sr) lines.splice(li++, 0,
      'handlebar stack ' + fmt1(sr.stack) + ' mm    reach ' + fmt1(sr.reach) + ' mm');
    var fs = Math.max(11, Math.round(o.h * 0.02));
    var lh = fs * 1.35, pad = fs * 0.6;
    ctx.save();
    ctx.font = '600 ' + fs + 'px ' + FONT;
    var maxw = 0, i;
    for (i = 0; i < lines.length; i++) maxw = Math.max(maxw, ctx.measureText(lines[i]).width);
    var bw = maxw + pad * 2, bh = lines.length * lh + pad;
    var bx = fs, by = o.h - bh - fs;
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = Math.max(1, fs * 0.08);
    ctx.beginPath();
    ctx.rect(bx, by, bw, bh);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#1c2126';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    for (i = 0; i < lines.length; i++) ctx.fillText(lines[i], bx + pad, by + pad * 0.6 + i * lh);
    ctx.restore();
  }

  // ================================================================ §18 compare
  // ---- stable colour per tab (§18.2) ---------------------------------------
  // Fixed palette cycled by the tab's position in tabs.list: the index is
  // persisted, so the same tab id keeps the same colour across reloads and
  // across include/exclude toggles, and with ≤6 tabs every bike gets a
  // DISTINCT colour (a hash into a small palette would collide and make two
  // bikes indistinguishable on the canvas and in the legend probes).
  var CMP_PALETTE = ['#ffd43b', '#69db7c', '#66d9e8', '#74c0fc', '#da77f2', '#ff8787'];
  function cmpColor(tab) {
    var i = tabs.list.indexOf(tab);
    return CMP_PALETTE[(i < 0 ? 0 : i) % CMP_PALETTE.length];
  }
  // fit margins + scale clamps (§18.1 auto-fit; mirrored by test/acceptance.js)
  var CMP_MARGIN = 44, CMP_PX_MIN = 0.02, CMP_PX_MAX = 20, CMP_PHOTO_CAP = 2048;
  // Lines (axle, BB vertical, saddle segment, eSTA ray, stack/reach guides)
  // are drawn translucent and markers opaque: the acceptance colour probes
  // match the exact marker colour only (≤3/channel). At 0.75 alpha a SINGLE
  // line blend is ≥38/channel from pure and even a DOUBLE overlap (segment +
  // ray are collinear) is ≥11/channel away — AA/gamma rounding can never pull
  // a line pixel into the ≤3 marker match.
  var CMP_LINE_A = 0.75;

  function cmpCalibrated(tab) {
    var s = tab && tab.scene;
    if (!s || !s.points || !s.points.rear || !s.points.front || !s.points.bb) return false;
    try { return !!sceneCalibration(s); } catch (err) { return false; }
  }
  // included id set: null = DEFAULT (every calibrated bike); otherwise an
  // explicit list the user toggled. New tabs are pushed into the list when
  // created (onNewBike/duplicateTab); deleted ids are pruned on the next sync.
  function cmpIsIncluded(id) {
    return !compare.included || compare.included.indexOf(id) >= 0;
  }
  function cmpSyncIncluded() {
    if (compare.included === null) return;
    var out = [], i, t;
    for (i = 0; i < tabs.list.length; i++) {
      t = tabs.list[i];
      if (cmpCalibrated(t) && compare.included.indexOf(t.id) >= 0) out.push(t.id);
    }
    compare.included = out;
  }
  function cmpMaterialize() {              // pin the current default explicitly
    if (compare.included !== null) return;
    compare.included = [];
    for (var i = 0; i < tabs.list.length; i++) {
      if (cmpCalibrated(tabs.list[i])) compare.included.push(tabs.list[i].id);
    }
  }

  // readout bundle for a STORED scene — the exact currentResults/tipResults/
  // stackReachResults conventions (height = straight-line BB distance), but
  // computed from scene points instead of live state.
  function cmpValues(scene, cal) {
    var p = scene.points, bb = p.bb;
    var v = { eSTA: null, diagonalMm: null, setbackMm: null, tipSetbackMm: null,
              tipHeightMm: null, headtubeStackMm: null, headtubeReachMm: null,
              barStackMm: null, barReachMm: null };
    if (p.saddle) {
      v.eSTA = Geom.eSTA(p.saddle, bb, cal);
      v.diagonalMm = Geom.distanceMm(p.saddle, bb, cal);
      v.setbackMm = Geom.project(p.saddle, bb, cal).setback;
    }
    if (p.tip) {
      v.tipSetbackMm = Geom.project(p.tip, bb, cal).setback;
      v.tipHeightMm = Geom.distanceMm(p.tip, bb, cal);
    }
    var sr;
    if (p.headtube) { sr = Geom.project(p.headtube, bb, cal);
      v.headtubeStackMm = sr.height; v.headtubeReachMm = -sr.setback; }
    if (p.bar) { sr = Geom.project(p.bar, bb, cal);
      v.barStackMm = sr.height; v.barReachMm = -sr.setback; }
    return v;
  }

  // ---- §18.1 the shared compare frame --------------------------------------
  // For each included bike: q = Geom.project(P, bb, cal) with the FOLDED up;
  // local mm x = −q.setback (+ = forward), y = q.height (+ = up);
  // canvas logical px with ONE common PX (px/mm):
  //   X = origin.x + x·PX ,  Y = origin.y − y·PX .
  // Consequences: both axles share one local y (equal, horizontal — 0 only
  // when the BB sits on the axle line), every BB lands on `origin`, and the
  // BB vertical plane is the line X = origin.x.
  // state.view (wheel zoom / space pan) is applied ON TOP of this in
  // paintCompare, so the round-8 pan/zoom handlers work unchanged.
  function compareModel() {
    var canvas = el.canvas;
    var dpr = window.devicePixelRatio || 1;
    var W = canvas ? canvas.width / dpr : 800;
    var H = canvas ? canvas.height / dpr : 600;
    var bikes = [], excluded = [], drawn = [], i, k;
    for (i = 0; i < tabs.list.length; i++) {
      var t = tabs.list[i], s = t.scene;
      var rec = { id: t.id, name: t.name, tab: t, color: cmpColor(t),
                  included: false, pxPerMm: null, mmPerPx: null, eSTA: null,
                  rollDeg: null, bb: null, pts: null, rayEnd: null, values: null,
                  cal: null, scene: null, lp: null };
      var cal = null;
      try { if (s && s.points) cal = sceneCalibration(s); } catch (err) { cal = null; }
      if (!cal || !s || !s.points || !s.points.bb) {
        // no usable calibration (missing axles, bad wheelbase, or a diagonal
        // source without diagonal+b+s): never drawn, flagged in the legend
        excluded.push({ id: t.id, name: t.name, reason: 'not calibrated' });
        bikes.push(rec);
        continue;
      }
      var bb = s.points.bb, lp = {}, key, p, q;
      for (k = 0; k < KEYS.length; k++) {
        key = KEYS[k]; p = s.points[key];
        if (!p) { lp[key] = null; continue; }
        q = Geom.project(p, bb, cal);        // folded-up cal -> rotation invariant
        lp[key] = { x: -q.setback, y: q.height };
      }
      rec.cal = cal; rec.scene = s; rec.lp = lp;
      rec.included = cmpIsIncluded(t.id);
      rec.pxPerMm = cal.pxPerMm; rec.mmPerPx = cal.mmPerPx; rec.rollDeg = cal.rollDeg;
      rec.eSTA = s.points.saddle ? Geom.eSTA(s.points.saddle, bb, cal) : null;
      rec.values = cmpValues(s, cal);
      bikes.push(rec);
      if (rec.included) drawn.push(rec);
      else excluded.push({ id: t.id, name: t.name, reason: 'excluded by user' });
    }
    // ---- auto-fit: union of the INCLUDED bikes' drawn local-mm bounding box
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, any = false;
    for (i = 0; i < drawn.length; i++) {
      for (k = 0; k < KEYS.length; k++) {
        var v = drawn[i].lp[KEYS[k]];
        if (!v) continue;
        any = true;
        if (v.x < minX) minX = v.x;
        if (v.x > maxX) maxX = v.x;
        if (v.y < minY) minY = v.y;
        if (v.y > maxY) maxY = v.y;
      }
    }
    var PX, origin, spanX, spanY;
    if (!any) {
      spanX = 1000; spanY = 800; PX = 0.5; origin = { x: W / 2, y: H / 2 };
    } else {
      spanX = Math.max(1e-6, maxX - minX);
      spanY = Math.max(1e-6, maxY - minY);
      PX = Math.min((W - 2 * CMP_MARGIN) / spanX, (H - 2 * CMP_MARGIN) / spanY);
      PX = Math.min(CMP_PX_MAX, Math.max(CMP_PX_MIN, PX));
      origin = { x: W / 2 - (minX + maxX) / 2 * PX,
                 y: H / 2 + (minY + maxY) / 2 * PX };
    }
    var R = Math.max(28, 0.42 * Math.min(spanX * PX, spanY * PX));
    // canvas points + reference + eSTA ray end (all LOGICAL px, pre-view)
    var refId = null;
    for (i = 0; i < drawn.length; i++) {
      if (drawn[i].id === compare.refId) refId = drawn[i].id;
    }
    if (!refId && drawn.length) refId = drawn[0].id;   // default = first included
    for (i = 0; i < bikes.length; i++) {
      var b = bikes[i];
      if (!b.lp) continue;
      b.bb = { x: origin.x, y: origin.y };
      b.pts = {};
      for (k = 0; k < KEYS.length; k++) {
        var lv = b.lp[KEYS[k]];
        b.pts[KEYS[k]] = lv
          ? { x: origin.x + lv.x * PX, y: origin.y - lv.y * PX } : null;
      }
      if (b.eSTA != null) {
        var th = b.eSTA * Math.PI / 180;
        b.rayEnd = { x: origin.x - R * 1.1 * PX * Math.cos(th),
                     y: origin.y - R * 1.1 * PX * Math.sin(th) };
      }
    }
    return { W: W, H: H, PX: PX, origin: origin, R: R,
             bikes: bikes, excluded: excluded, drawn: drawn, refId: refId };
  }

  function cmpX(m, x) { return m.origin.x + x * m.PX; }
  function cmpY(m, y) { return m.origin.y - y * m.PX; }

  // Shared protractor arc 70–82° at the COMMON scale, centred on `origin`,
  // with 1°/5° ticks like the single-bike protractor — computed in the local
  // frame (angle from the rearward horizontal: pos = (−r·cos a, +r·sin a)),
  // mapped by the single PX. NEVER Geom.pointAtAngle with a per-bike cal.
  function drawCompareProtractor(ctx, m, labels) {
    var ox = m.origin.x, oy = m.origin.y, PX = m.PX, R = m.R;
    var at = function (a, r) {
      var t = a * Math.PI / 180;
      return { x: ox - r * PX * Math.cos(t), y: oy - r * PX * Math.sin(t) };
    };
    var a, p;
    ctx.save();
    ctx.lineCap = 'round';
    // faint rays every 1°
    ctx.strokeStyle = 'rgba(70,80,90,0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (a = 70; a <= 82; a++) {
      if (a % 5 === 0) continue;
      p = at(a, R);
      ctx.moveTo(ox, oy);
      ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
    // extended rays every 5°
    ctx.strokeStyle = 'rgba(55,65,75,0.7)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (a = 70; a <= 80; a += 5) {
      p = at(a, R * 1.1);
      ctx.moveTo(ox, oy);
      ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
    // tick marks on the arc: short at every 1°, longer at every 5°
    ctx.strokeStyle = 'rgba(90,100,110,0.95)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (a = 70; a <= 82; a++) {
      var e = a % 5 === 0 ? 7 : 4;
      var p1 = at(a, R - e), p2 = at(a, R + e);
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
    }
    ctx.stroke();
    // the 70–82° arc itself (dashed, like the single-bike constant-radius arc)
    ctx.strokeStyle = 'rgba(207,112,24,0.85)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    for (a = 70; a <= 82; a += 0.5) {
      p = at(a, R);
      if (a === 70) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
    for (a = 70; a <= 80; a += 5) {
      p = at(a, R * 1.17);
      labels.push({ x: p.x, y: p.y, text: a + '°', color: '#f4f6f7',
                    outline: '#2b3238', size: 11 });
    }
  }

  // Per-bike LINES (phase 1, translucent — all bikes before any marker so a
  // ray/segment crossing another bike's BB can never tint its disc pixels).
  function drawCompareLines(ctx, m, b, idx, labels) {
    var pts = b.pts, lp = b.lp, i, key;
    ctx.save();
    ctx.globalAlpha = CMP_LINE_A;
    ctx.strokeStyle = b.color;
    // rear/front axle line (both axles share one local y -> horizontal)
    if (pts.rear && pts.front) {
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 5]);
      ctx.lineDashOffset = -idx * 3.7;
      ctx.beginPath();
      ctx.moveTo(pts.rear.x, pts.rear.y);
      ctx.lineTo(pts.front.x, pts.front.y);
      ctx.stroke();
      ctx.lineDashOffset = 0;
      ctx.setLineDash([]);
    }
    // BB vertical plane: the line X = origin.x, from 350 mm below the BB to
    // 60 mm above the highest of saddle/tip (same span as the single-bike view)
    var topMm = 60;
    var marks = ['saddle', 'tip'];
    for (i = 0; i < marks.length; i++) {
      if (lp[marks[i]] && lp[marks[i]].y + 60 > topMm) topMm = lp[marks[i]].y + 60;
    }
    ctx.lineWidth = 1.2;
    ctx.setLineDash([6, 5]);
    ctx.lineDashOffset = -idx * 4.3;
    ctx.beginPath();
    ctx.moveTo(cmpX(m, 0), cmpY(m, -350));
    ctx.lineTo(cmpX(m, 0), cmpY(m, topMm));
    ctx.stroke();
    ctx.lineDashOffset = 0;
    ctx.setLineDash([]);
    // BB -> saddle segment + the bike's eSTA ray from origin, with angle label
    if (pts.saddle) {
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(m.origin.x, m.origin.y);
      ctx.lineTo(pts.saddle.x, pts.saddle.y);
      ctx.stroke();
      if (b.rayEnd) {
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(m.origin.x, m.origin.y);
        ctx.lineTo(b.rayEnd.x, b.rayEnd.y);
        ctx.stroke();
        labels.push({ x: b.rayEnd.x, y: b.rayEnd.y,
                      text: 'eSTA ' + b.eSTA.toFixed(1) + '°',
                      color: b.color, outline: '#23262a', size: 11,
                      dx: 10, dy: -10 });
      }
    }
    // head tube / bar stack+reach guides: horizontal + vertical legs from the
    // BB frame (x = 0 / y = 0) out to the marker
    var guide = ['headtube', 'bar'];
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    for (i = 0; i < guide.length; i++) {
      key = guide[i];
      if (!pts[key]) continue;               // missing marker -> nothing drawn
      ctx.beginPath();
      ctx.moveTo(cmpX(m, 0), cmpY(m, lp[key].y));      // horizontal leg
      ctx.lineTo(pts[key].x, pts[key].y);
      ctx.moveTo(pts[key].x, cmpY(m, 0));              // vertical leg
      ctx.lineTo(pts[key].x, pts[key].y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  // Per-bike MARKERS (phase 2, opaque). BB and saddle discs get staggered
  // radii (larger first): every bike's BB shares `origin` — and B/C-class
  // saddles can coincide too — so equal discs would hide each other and the
  // probes would find only the topmost colour. Concentric/scaled discs keep
  // every colour visible with an exact common centroid; the steps (4 px for BB,
  // 3 px for saddle) are wide enough that the neighbour's anti-aliased
  // edge never eats the visible annulus's core, so each centroid stays exact.
  function drawCompareMarkers(ctx, m, b, idx) {
    var n = m.drawn.length, pts = b.pts;
    var bbR = 10 + (n - 1 - idx) * 4;
    var sdR = 5 + (n - 1 - idx) * 3;
    var keys = ['tip', 'headtube', 'bar'], i;
    ctx.save();
    ctx.fillStyle = b.color;
    if (pts.bb) { ctx.beginPath(); ctx.arc(pts.bb.x, pts.bb.y, bbR, 0, Math.PI * 2); ctx.fill(); }
    if (pts.saddle) { ctx.beginPath(); ctx.arc(pts.saddle.x, pts.saddle.y, sdR, 0, Math.PI * 2); ctx.fill(); }
    for (i = 0; i < keys.length; i++) {
      if (!pts[keys[i]]) continue;
      ctx.beginPath();
      ctx.arc(pts[keys[i]].x, pts[keys[i]].y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // ---- optional photo overlay (§18.2, default OFF) --------------------------
  // Sequential loader: one photo at a time so at most ONE full-size decode is
  // transient; the build bakes rotation (scene.imageRotationDeg, same centre/
  // convention as rotateScene) directly into a ≤2048 px offscreen canvas —
  // never a full-size copy — so 3–4 12 MP photos stay inside the memory
  // budget. The blob is read via FileReader (data URL, not a blob URL) so the
  // live canvas stays untaintable under file:// (PNG export + pixel probes).
  function cmpPhotoSync(m) {
    if (cmpPhotoBusy) return;
    for (var i = 0; i < m.drawn.length; i++) {
      var t = m.drawn[i].tab;
      var blob = t.photo && t.photo.blob;
      if (!blob) continue;
      var e = cmpPhotos[t.id];
      if (e && e.blob === blob) continue;     // built OR failed: never retried for the same blob
      cmpPhotoBusy = true;
      cmpBuildPhoto(t, blob, function () {
        cmpPhotoBusy = false;
        if (compare.active && compare.overlay) redraw();
      });
      return;
    }
  }
  function cmpBuildPhoto(t, blob, done) {
    var settled = false;
    function finish(skip) {                  // cache even failures: no redraw loop
      if (settled) return;
      settled = true;
      if (skip && !cmpPhotos[t.id]) cmpPhotos[t.id] = { blob: blob, cnv: null };
      done();
    }
    try {
      var reader = new FileReader();
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          try {
            var out = cmpRotateCap(img, t.scene);
            if (out) {
              cmpPhotos[t.id] = { blob: blob, cnv: out.cnv, iw: out.iw, ih: out.ih };
              finish(false);
              return;
            }
          } catch (err) { /* fall through: skip this photo */ }
          finish(true);
        };
        img.onerror = function () { finish(true); };
        img.src = String(reader.result);
      };
      reader.onerror = function () { finish(true); };
      reader.readAsDataURL(blob);
    } catch (err) { finish(true); }
  }
  function cmpRotateCap(img, scene) {
    var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!(iw > 0 && ih > 0)) return null;
    var rot = norm180(Number(scene && scene.imageRotationDeg) || 0) * Math.PI / 180;
    var long = Math.max(iw, ih);
    var scale = long > CMP_PHOTO_CAP ? CMP_PHOTO_CAP / long : 1;
    var w = Math.max(1, Math.round(iw * scale)), h = Math.max(1, Math.round(ih * scale));
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var x = c.getContext('2d');
    if (!x) return null;
    x.fillStyle = '#23262a';                 // rotateScene's letterbox convention
    x.fillRect(0, 0, w, h);
    x.translate(w / 2, h / 2);
    if (rot) x.rotate(rot);
    x.scale(scale, scale);
    x.drawImage(img, -iw / 2, -ih / 2);
    return { cnv: c, iw: iw, ih: ih };
  }
  // Composite under the vectors: rotate by −roll (baked into the cal's folded
  // forward/up basis — plus the mirror a left-facing photo needs), scale to
  // the common PX via the bike's own mmPerPx, translate its BB onto origin:
  //   canvas = origin + K·(p − bb),  K = PX·mmPerPx·[forward; −up]
  function cmpPhotoPaint(ctx, m) {
    var alpha = Number(compare.opacity);
    alpha = isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 0.5;
    for (var i = 0; i < m.drawn.length; i++) {
      var b = m.drawn[i];
      var e = cmpPhotos[b.id];
      if (!e || !e.cnv || !b.cal || !b.scene.points.bb) continue;
      var S = m.PX * b.cal.mmPerPx;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(m.origin.x, m.origin.y);
      ctx.transform(S * b.cal.forward.x, -S * b.cal.up.x,
                    S * b.cal.forward.y, -S * b.cal.up.y, 0, 0);
      ctx.translate(-b.scene.points.bb.x, -b.scene.points.bb.y);
      ctx.drawImage(e.cnv, 0, 0, e.cnv.width, e.cnv.height, 0, 0, e.iw, e.ih);
      ctx.restore();
    }
  }

  // §18.4.1 state hook (same style as window.__estaGhost): refreshed on EVERY
  // compare (re)render — live canvas AND PNG export. ALL coordinates are
  // canvas LOGICAL px BEFORE state.view:
  //   screen = coord · view.zoom + (view.x, view.y).
  function setCompareHook(m, photos) {
    var list = [], i;
    for (i = 0; i < m.bikes.length; i++) {
      var b = m.bikes[i];
      list.push({ id: b.id, name: b.name, color: b.color, included: b.included,
                  pxPerMm: b.pxPerMm, mmPerPx: b.mmPerPx, eSTA: b.eSTA,
                  rollDeg: b.rollDeg, bb: b.bb, pts: b.pts, rayEnd: b.rayEnd,
                  values: b.values });
    }
    window.__estaCompare = {
      active: true,
      commonPxPerMm: m.PX,
      origin: { x: m.origin.x, y: m.origin.y },
      refId: m.refId,
      overlay: !!compare.overlay,
      opacity: Number(compare.opacity),
      alignMode: compare.alignMode || 'axle',
      view: { zoom: state.view.zoom, x: state.view.x, y: state.view.y },
      excluded: m.excluded,
      bikes: list,
      photos: photos                // extra: overlay loader progress {ready, wanted}
    };
  }
  function cmpInactiveHook() {
    window.__estaCompare = {
      active: false, commonPxPerMm: null, origin: null, refId: null,
      overlay: !!compare.overlay, opacity: Number(compare.opacity),
      alignMode: compare.alignMode || 'axle',
      view: { zoom: state.view.zoom, x: state.view.x, y: state.view.y },
      excluded: [], bikes: [], photos: { ready: 0, wanted: 0 }
    };
  }

  // Paint the compare view at the canvas' logical size:
  // bg → photo overlay (optional) → shared protractor → per-bike lines →
  // per-bike markers → screen-space labels. Builds + publishes __estaCompare.
  function paintCompare(ctx, w, h) {
    ctx.fillStyle = '#23262a';
    ctx.fillRect(0, 0, w, h);
    var m = compareModel();
    var labels = [];
    ctx.save();
    ctx.translate(state.view.x, state.view.y);
    ctx.scale(state.view.zoom, state.view.zoom);
    if (compare.overlay) cmpPhotoPaint(ctx, m);
    drawCompareProtractor(ctx, m, labels);
    var i;
    for (i = 0; i < m.drawn.length; i++) drawCompareLines(ctx, m, m.drawn[i], i, labels);
    for (i = 0; i < m.drawn.length; i++) drawCompareMarkers(ctx, m, m.drawn[i], i);
    ctx.restore();
    drawLabels(ctx, labels, { tx: state.view.x, ty: state.view.y,
                              zoom: state.view.zoom, L: 1 });
    var wanted = 0, ready = 0;
    if (compare.overlay) {
      for (i = 0; i < m.drawn.length; i++) {
        if (!m.drawn[i].tab.photo || !m.drawn[i].tab.photo.blob) continue;
        wanted++;
        if (cmpPhotos[m.drawn[i].id]) ready++;
      }
    }
    setCompareHook(m, { ready: ready, wanted: wanted });
    if (compare.overlay && ready < wanted) cmpPhotoSync(m);
  }

  // ---- compare panel (§18.2/§18.3) ------------------------------------------
  function cmpSyncControls() {
    var off = compare.active;
    var ids = ['btnPhoto', 'btnDemo', 'btnJson', 'btnImport', 'thetaSlider',
               'wheelbaseInput', 'diagonalInput'];
    for (var i = 0; i < ids.length; i++) {
      var n = el[ids[i]];
      if (n) n.disabled = off;               // no stale-scene actions in compare
    }
    if (el.cmpOverlay) el.cmpOverlay.selected = !!compare.overlay;
    if (el.cmpOpacity) el.cmpOpacity.value = String(compare.opacity);
  }
  function cmpEnterUI() {
    if (el.comparePanel) el.comparePanel.hidden = false;
    if (el.drop) el.drop.style.display = 'none';   // restoreTab re-derives it on exit
    cmpSyncControls();
    syncStepChips();
    syncScaleChips();
  }
  function cmpExitUI() {
    if (el.comparePanel) el.comparePanel.hidden = true;
    cmpSyncControls();
    syncStepChips();
    syncScaleChips();
    // #drop is intentionally untouched: restoreTab's setPhoto/restoreSceneOnly
    // puts it back to exactly the target tab's state.
  }
  function renderComparePanel() {
    if (!compare.active) return;
    cmpSyncIncluded();                         // prune deleted ids
    // reference default = FIRST included bike (kept valid across toggles)
    var first = null, i, t;
    for (i = 0; i < tabs.list.length; i++) {
      if (cmpCalibrated(tabs.list[i]) && cmpIsIncluded(tabs.list[i].id)) {
        first = tabs.list[i].id; break;
      }
    }
    if (!compare.refId || !(tabById(compare.refId) && cmpCalibrated(tabById(compare.refId)) &&
                            cmpIsIncluded(compare.refId))) {
      if (compare.refId !== first) { compare.refId = first; persistCompareSettings(); }
    }
    // per-bike include checkboxes (native inputs — the vendored bundle has no
    // md-checkbox); tabs without a calibration are shown disabled
    var host = el.cmpBikes;
    if (host) {
      host.innerHTML = '';
      for (i = 0; i < tabs.list.length; i++) {
        (function (item) {
          var calib = cmpCalibrated(item);
          var lab = document.createElement('label');
          lab.className = 'cmp-inc';
          var cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.id = 'cmp-inc-' + item.id;
          cb.setAttribute('data-tab-id', item.id);
          cb.disabled = !calib;
          cb.checked = !!(calib && cmpIsIncluded(item.id));
          var nm = document.createElement('span');
          nm.textContent = item.name + (calib ? '' : ' · not calibrated');
          lab.appendChild(cb);
          lab.appendChild(nm);
          host.appendChild(lab);
        })(tabs.list[i]);
      }
    }
    // reference <select>: included + calibrated bikes only
    var sel = el.cmpRef;
    if (sel) {
      sel.innerHTML = '';
      for (i = 0; i < tabs.list.length; i++) {
        t = tabs.list[i];
        if (!cmpCalibrated(t) || !cmpIsIncluded(t.id)) continue;
        var opt = document.createElement('option');
        opt.value = t.id;
        opt.textContent = t.name;
        sel.appendChild(opt);
      }
      sel.value = compare.refId || '';
    }
    renderCompareLegend();
  }
  // legend/table: one row per INCLUDED bike (swatch + name + values + Δ vs the
  // reference, bike minus reference) and one flagged row per tab excluded
  // because it has no calibration. Rows carry data-tab-id + data-color so the
  // acceptance suite can map colour → tab.
  function renderCompareLegend() {
    var host = el.cmpLegend;
    if (!host) return;
    var m = compareModel();
    var METRICS = ['eSTA', 'diagonalMm', 'setbackMm', 'tipSetbackMm', 'tipHeightMm',
                   'headtubeStackMm', 'headtubeReachMm', 'barStackMm', 'barReachMm'];
    var HEAD = ['eSTA', 'diag', 'setback', 'tip s', 'tip h', 'HT stk', 'HT rch',
                'bar stk', 'bar rch'];
    var ref = null, i, k;
    for (i = 0; i < m.drawn.length; i++) if (m.drawn[i].id === m.refId) ref = m.drawn[i];
    var html = '<thead><tr><th class="cmp-sw"></th><th class="cmp-name">bike</th>';
    for (k = 0; k < HEAD.length; k++) html += '<th>' + HEAD[k] + '</th>';
    html += '<th>&#916; vs ref</th></tr></thead><tbody>';
    for (i = 0; i < m.bikes.length; i++) {
      var b = m.bikes[i];
      if (b.included) {
        html += '<tr data-tab-id="' + b.id + '" data-color="' + b.color + '">' +
          '<td class="cmp-sw" style="background:' + b.color + '"></td>' +
          '<td class="cmp-name">' + String(b.name).replace(/[<>&]/g, '') + '</td>';
        for (k = 0; k < METRICS.length; k++) {
          var v = b.values ? b.values[METRICS[k]] : null;
          html += '<td data-metric="' + METRICS[k] + '">' +
            (v == null ? '—' : fmt1(v) + (METRICS[k] === 'eSTA' ? '°' : '')) + '</td>';
        }
        html += '<td class="cmp-delta">';
        for (k = 0; k < METRICS.length; k++) {
          var d = '—';
          if (b !== ref && b.values && ref && ref.values &&
              b.values[METRICS[k]] != null && ref.values[METRICS[k]] != null) {
            d = fmtSigned(b.values[METRICS[k]] - ref.values[METRICS[k]]) +
                (METRICS[k] === 'eSTA' ? '°' : '');
          }
          html += '<span data-delta-metric="' + METRICS[k] + '">' + d + '</span>';
        }
        html += '</td></tr>';
      } else {
        var reason = null;
        for (k = 0; k < m.excluded.length; k++) {
          if (m.excluded[k].id === b.id) reason = m.excluded[k].reason;
        }
        if (reason === 'not calibrated') {
          html += '<tr class="cmp-excluded" data-tab-id="' + b.id +
            '" data-color="' + b.color + '"><td class="cmp-sw" style="background:' +
            b.color + '"></td><td class="cmp-name">' +
            String(b.name).replace(/[<>&]/g, '') +
            '</td><td colspan="' + (METRICS.length + 1) +
            '">excluded &mdash; not calibrated</td></tr>';
        }
        // calibrated-but-unchecked bikes: no legend row (their checkbox shows it)
      }
    }
    html += '</tbody>';
    host.innerHTML = html;
  }

  // ---- persistence (§18.3 through the round-11 storage layer) ---------------
  function persistCompareSettings() {
    if (persistSuppress) return;            // test wipe (§17.5): this document must not re-write
    try {
      localStorage.setItem(LS_COMPARE, JSON.stringify({
        v: 1,
        included: compare.included,          // null = default (all calibrated)
        reference: compare.refId || null,
        overlay: !!compare.overlay,
        opacity: isFinite(Number(compare.opacity)) ? Number(compare.opacity) : 0.5,
        alignMode: compare.alignMode || 'axle'
      }));
    } catch (err) { /* storage off/full: settings stay session-local */ }
  }
  function loadCompareSettings() {
    var s = null;
    try { s = JSON.parse(localStorage.getItem(LS_COMPARE) || 'null'); }
    catch (err) { s = null; }
    if (!s || typeof s !== 'object') return;
    compare.included = Array.isArray(s.included)
      ? s.included.filter(function (x) { return typeof x === 'string'; })
      : null;
    compare.refId = typeof s.reference === 'string' ? s.reference : null;
    compare.overlay = !!s.overlay;
    var op = Number(s.opacity);
    compare.opacity = isFinite(op) ? Math.max(0, Math.min(1, op)) : 0.5;
    if (typeof s.alignMode === 'string' && s.alignMode) compare.alignMode = s.alignMode;
  }

  function enterCompare() {                 // §18.3 reachable via + Compare / the tab
    if (compare.active) return;
    flushTabSave();                         // save the CURRENT bike first …
    cancelScheduledTabSave();               // … and no debounce fires mid-transition
    compare.active = true;
    tabs.activeId = COMPARE_ID;             // activeTab() -> null: autosave captures nothing
    persistIndex();
    setTabNotice('tab', '');
    cmpSyncIncluded();
    persistCompareSettings();
    state.view = { zoom: 1, x: 0, y: 0 };   // compare fitView: identity viewport
    cmpEnterUI();
    renderTabs();                           // appends the Compare md-primary-tab
    renderComparePanel();
    refresh();                              // redraw -> paintCompare + __estaCompare
  }
  function leaveCompare() {                 // called by switchTab BEFORE restoreTab
    if (!compare.active) return;
    compare.active = false;
    cmpExitUI();
  }

  function redraw() {
    var canvas = el.canvas;
    if (!canvas || !canvas.getContext) return;
    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    var dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var w = canvas.width / dpr, h = canvas.height / dpr;
    if (compare.active) {
      // §18: Compare owns the canvas — the stale bike scene must not render
      window.__estaGhost = null;
      paintCompare(ctx, w, h);
      return;
    }
    cmpInactiveHook();
    ctx.fillStyle = '#23262a';
    ctx.fillRect(0, 0, w, h);
    if (!state.img) return;
    drawScene(ctx, {
      tx: state.view.x, ty: state.view.y, zoom: state.view.zoom,
      w: w, h: h, image: state.img, legend: false, loupe: true, L: 1
    });
  }

  function resize() {
    var canvas = el.canvas, wrap = el.canvasWrap;
    if (!canvas || !wrap) return;
    var dpr = window.devicePixelRatio || 1;
    var w = Math.max(1, Math.round(wrap.clientWidth * dpr));
    var h = Math.max(1, Math.round(wrap.clientHeight * dpr));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    canvas.style.width = (w / dpr) + 'px';
    canvas.style.height = (h / dpr) + 'px';
    redraw();
  }

  // --------------------------------------------------------------- readouts
  function updateReadouts() {
    var p = state.points;
    var cal = null, calErr = null;
    try { cal = orientedCal(); }
    catch (err) { calErr = err.message || String(err); }
    var warns = [];
    if (cal) {
      var px = Geom.len(Geom.sub(p.front, p.rear));
      var scaleTxt = state.scaleSource === 'diagonal'
        ? state.diagonalMm + ' mm (saddle diagonal) = ' +
          fmt1(Geom.len(Geom.sub(p.saddle, p.bb))) + ' px'
        : state.wheelbaseMm + ' mm = ' + fmt1(px) + ' px';
      setText('calOut', scaleTxt + ' \u2192 ' +
        cal.pxPerMm.toFixed(3) + ' px/mm \u00b7 roll ' + fmt1(cal.rollDeg) + '\u00b0');
    } else {
      setText('calOut', '\u2014');
      if (calErr) warns.push(calErr);
      else if (state.scaleSource === 'diagonal' && p.rear && p.front && !(state.diagonalMm > 0)) {
        warns.push('enter the saddle diagonal to scale');
      }
    }
    var res = currentResults();
    setText('outE', res ? fmt1(res.e) + '\u00b0' : '\u2014');
    setText('outD', res ? fmt1(res.d) : '\u2014');
    setText('outS', res ? fmt1(res.q.setback) : '\u2014');
    setText('outH', res ? fmt1(res.d) : '\u2014');   // §11: straight-line BB distance, == #outD
    var tq = tipResults();
    setText('outTipS', tq ? fmt1(tq.setback < 0 ? -tq.setback : tq.setback) : '\u2014');
    setText('outTipSUnit', tq && tq.setback < 0 ? 'mm ahead' : 'mm');
    setText('outTipH', tq ? fmt1(tq.dist) : '\u2014');
    // §13.2: head tube / handlebar stack & reach vs the BB (vertical/horizontal
    // convention — NOT the round-5 diagonal). Both optional: — until placed.
    var ht = stackReachResults('headtube'), hb = stackReachResults('bar');
    setText('outHT', 'Head tube: ' + (ht
      ? 'stack ' + fmt1(ht.stack) + ' \u00b7 reach ' + fmt1(ht.reach) + ' mm'
      : 'stack \u2014 \u00b7 reach \u2014 mm'));
    setText('outBar', 'Handlebar: ' + (hb
      ? 'stack ' + fmt1(hb.stack) + ' \u00b7 reach ' + fmt1(hb.reach) + ' mm'
      : 'stack \u2014 \u00b7 reach \u2014 mm'));
    setText('outBarVsHT', ht && hb
      ? 'Bar vs head tube: ' + fmtSigned(hb.reach - ht.reach) + ' reach / ' +
        fmtSigned(hb.stack - ht.stack) + ' stack'
      : '');
    if (res) {
      if (res.e < 60 || res.e > 90) warns.push('check points');
      if (res.q.setback < 20) warns.push('saddle forward of BB?');
    }
    if (warnExtra) warns.push(warnExtra);
    setText('warn', warns.join(' \u00b7 '));
    // §18: while Compare is active these all act on a stale scene — disabled
    el.btnProtractor.disabled = compare.active || !(cal && p.bb);
    // §12.2: Level image needs a bitmap + a calibration and a nonzero roll;
    // Reset rotation only appears once a pre-level snapshot exists.
    el.btnLevel.disabled = compare.active || !(state.img && cal && Math.abs(cal.rollDeg) > 0.05);
    el.btnResetRot.disabled = compare.active || !levelSnap;
    updateCrossCheck();
    updateArcOut(res);
    updateGhostOut();
  }

  // §10.4: altered (ghost) setback readout — now → ghost, signed Δ — live with θ
  // and marker drags. Hidden with the protractor; hint until saddle + tip placed.
  function updateGhostOut() {
    var txt;
    if (!state.protractor.on) txt = '\u2014';
    else {
      var g = ghostData();
      if (!g) txt = 'Place the saddle tip to enable the ghost saddle.';
      else {
        txt = 'Ghost tip setback: ' + fmt1(g.nowTip) + ' \u2192 ' + fmt1(g.setbackTip) +
          ' mm (\u0394 ' + fmtSigned(g.dTip) + ')\n' +
          'Ghost 80 mm setback: ' + fmt1(g.now80) + ' \u2192 ' + fmt1(g.setback80) +
          ' mm (\u0394 ' + fmtSigned(g.d80) + ')';
      }
    }
    setText('ghostOut', txt);
  }

  function updateArcOut(res) {
    var txt = '\u2014';
    if (state.protractor.on && res) {
      var c = Geom.arcComponents(res.d, state.protractor.theta);
      // §11: the displayed height is the constant BB radius (= the diagonal), so
      // it reads res.d at every angle and its Δ is 0 by construction.
      txt = 'at ' + fmtTheta(state.protractor.theta) + '\u00b0: setback ' + fmt1(c.setback) +
        ', height ' + fmt1(res.d) + ' \u00b7 \u0394 vs now: ' +
        fmtSigned(c.setback - res.q.setback) + ' / ' + fmt1(0) + ' mm';
    }
    setText('arcOut', txt);
  }

  function updateCursor() {
    var canvas = el.canvas;
    if (!canvas) return;
    var cur = 'default';
    if (state.img || compare.active) {
      // §14.2: while Space is held the canvas is a hand tool (grab / grabbing
      // during the space-pan drag); without Space the logic is unchanged.
      if (spaceDown) cur = drag ? 'grabbing' : 'grab';
      else if (drag) cur = 'grabbing';
      else if (state.activeStep && !compare.active) cur = 'crosshair';
      else cur = 'grab';                   // §18: compare mode pans, never marks
    }
    canvas.style.cursor = cur;
  }

  function refresh() {
    updateReadouts();
    updateTabLabels();   // §17.4: live eSTA in the active tab's label
    updateCursor();
    redraw();
  }

  // ------------------------------------------------------------- UI syncing
  function syncStepChips() {
    for (var i = 0; i < KEYS.length; i++) {
      var chip = el[CHIP[KEYS[i]]];
      if (!chip) continue;
      var on = state.activeStep === KEYS[i];
      chip.selected = on;
      if (on) chip.classList.add('on');
      else chip.classList.remove('on');
      chip.disabled = !state.img || compare.active;   // §18: no marking while Compare owns the canvas
    }
    // §13.3: the tool menu highlights the same active tool as the chips
    if (el.toolMenu) {
      var items = el.toolMenu.querySelectorAll('[data-step]');
      for (i = 0; i < items.length; i++) {
        if (state.activeStep === items[i].getAttribute('data-step')) items[i].classList.add('on');
        else items[i].classList.remove('on');
      }
    }
  }

  function syncPresets() {
    var host = el.presets;
    if (!host) return;
    var chips = host.querySelectorAll('md-filter-chip');
    for (var i = 0; i < chips.length; i++) {
      chips[i].selected = Math.abs(state.protractor.theta - Number(chips[i].getAttribute('data-theta'))) < 0.251;
    }
  }

  function syncScaleChips() {
    if (el.btnScaleWheelbase) {
      el.btnScaleWheelbase.selected = state.scaleSource !== 'diagonal';
      el.btnScaleWheelbase.disabled = compare.active;   // §18: stale scene is read-only
    }
    if (el.btnScaleDiagonal) {
      el.btnScaleDiagonal.selected = state.scaleSource === 'diagonal';
      el.btnScaleDiagonal.disabled = compare.active;
    }
  }

  function setTheta(v) {
    if (!isFinite(v) || compare.active) return;   // §18: preset clicks are inert in compare mode
    state.protractor.theta = Math.min(90, Math.max(60, v));
    if (el.thetaSlider) el.thetaSlider.value = state.protractor.theta;
    syncPresets();
    refresh();
  }

  function buildPresets() {
    var host = el.presets;
    if (!host) return;
    for (var i = 0; i < PRESETS.length; i++) {
      (function (v) {
        var chip = document.createElement('md-filter-chip');
        chip.setAttribute('data-theta', String(v));
        chip.textContent = v + '\u00b0';
        chip.addEventListener('click', function () { setTheta(v); });
        host.appendChild(chip);
      })(PRESETS[i]);
    }
    syncPresets();
  }

  // -------------------------------------------------------------- photo load
  // setPhoto is the ONE load entry (file picker, drag-drop, demo, tab restore).
  // originalImg/originalBlob keep the AS-LOADED bitmap + its File (§17.2): the
  // tab stores those, never the baked leveled canvas, and restore re-applies
  // scene.imageRotationDeg exactly once. restoreGen++ cancels any in-flight
  // async tab restore so it can never clobber a newer user load.
  function setPhoto(img, name, blob) {
    restoreGen++;
    state.img = img;
    photoName = stripExt(name);
    originalImg = img;
    originalBlob = blob || null;
    levelSnap = null;                    // a new photo invalidates the rotation undo
    state.rotationDeg = 0;               // fresh photo = the original orientation (§15.4)
    state.points = { rear: null, front: null, bb: null, saddle: null, tip: null,
                     headtube: null, bar: null };
    state.activeStep = 'rear';
    state.selected = null;
    setWarnExtra('');
    if (el.drop) el.drop.style.display = 'none';
    setText('checkOut', '');
    syncStepChips();
    fitView();
    refresh();
    // §17.2: the demo path hands us a canvas (no File exists) — capture the
    // original bitmap as a PNG blob a tick later; photos pass their File.
    if (!originalBlob && img && typeof img.toBlob === 'function') {
      try {
        img.toBlob(function (b) {
          if (state.img === img && b && !originalBlob) {
            originalBlob = b;
            scheduleTabSave();
          }
        }, 'image/png');
      } catch (err) { /* blob stays null; the localStorage mirror keeps the numbers */ }
    }
    var t = activeTab();
    if (t) {
      // §17.4: a fresh empty tab takes the photo's base name once chosen.
      if (!t.scene && !t.photo && photoName) {
        t.name = photoName;
        renderTabs();
      }
      setTabNotice('nophoto', '');       // this tab has a photo again
      // degraded restore left a scene waiting for its photo (§17.2): once the
      // SAME photo is re-loaded, bring the markers back via the import path.
      if (t.pendingScene) {
        var ps = t.pendingScene;
        t.pendingScene = null;
        if (ps.photoName && stripExt(ps.photoName) === photoName) {
          applyScene(ps);
          setWarnExtra('Restored saved markers for \u201c' + t.name + '\u201d');
          refresh();
        }
      }
    }
    scheduleTabSave();
  }

  function loadPhotoFile(file) {
    if (!file) return;
    if (compare.active) return;               // §18: no photo loads into the stale bike scene
    if (!file.type || file.type.indexOf('image/') !== 0) {
      setWarnExtra('Not an image file: ' + file.name);
      refresh();
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        setPhoto(img, file.name, file);   // §17.2: persist the ORIGINAL File as the blob
        window.__estaPhotoSeq = (window.__estaPhotoSeq || 0) + 1;   // test hook: user photo load count
      };
      img.onerror = function () {
        setWarnExtra('Could not decode image: ' + file.name);
        refresh();
      };
      img.src = String(reader.result);
    };
    reader.onerror = function () {
      setWarnExtra('Could not read file: ' + file.name);
      refresh();
    };
    reader.readAsDataURL(file);
  }

  // ------------------------------------------------------- image rotation (§12.2)
  // Rotate the bitmap AND every stored point by deg about the image center,
  // baking a new same-size canvas in place of state.img. Rotation preserves
  // distances and eSTA is axle-line-relative, so every measurement is
  // invariant — only the pixels and the point coordinates move (minor corner
  // clipping at small angles is acceptable). The photo name is unchanged.
  // state.img may be an HTMLImageElement or a canvas (the demo path stores
  // one) — drawImage accepts both, and every consumer uses the
  // naturalWidth || width pattern, so a canvas drops straight in.
  // §15.4: fold an angle into (−180, 180] so the tracked net rotation stays
  // bounded no matter how many rotate/level/reset calls accumulate.
  function norm180(deg) {
    var d = ((deg + 180) % 360 + 360) % 360 - 180;
    return d <= -180 ? 180 : d;
  }

  function rotateScene(deg) {
    if (!state.img || !isFinite(deg) || !deg) return;
    var img = state.img;
    var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!(iw > 0 && ih > 0)) return;
    var c = document.createElement('canvas');
    c.width = iw;
    c.height = ih;
    var x = c.getContext('2d');
    if (!x) return;
    x.fillStyle = '#23262a';             // same fill as the live/export letterbox bg
    x.fillRect(0, 0, iw, ih);
    var rad = deg * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
    var cx = iw / 2, cy = ih / 2;        // image center = rotation center
    x.save();
    x.translate(cx, cy);
    x.rotate(rad);
    x.drawImage(img, -cx, -cy);
    x.restore();
    for (var i = 0; i < KEYS.length; i++) {   // points: same center, same angle
      var p = state.points[KEYS[i]];
      if (!p) continue;
      var dx = p.x - cx, dy = p.y - cy;
      state.points[KEYS[i]] = { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
    }
    state.img = c;
    state.rotationDeg = norm180(state.rotationDeg + deg);   // net rotation vs the original (§15.4)
    refresh();
    scheduleTabSave();   // §17.2: level/rotate is a scene change (rotation + points)
  }
  window.rotateScene = rotateScene;   // test hook (§12.4 acceptance calls rotateScene(3))

  // Level image button: snapshot the current bitmap + points (single-level
  // undo; drags mutate points in place, so copy them), then bake the −roll
  // rotation — the axle line ends up level, roll reads 0.0 deg, and every
  // readout stays identical.
  function levelImage() {
    if (compare.active) return;               // §18: never rotate the stale scene
    var cal = getCal();
    if (!cal) return;
    var pts = {}, i, p;
    for (i = 0; i < KEYS.length; i++) {
      p = state.points[KEYS[i]];
      pts[KEYS[i]] = p ? { x: p.x, y: p.y } : null;
    }
    levelSnap = { img: state.img, points: pts, rot: state.rotationDeg };   // + the rotation to undo (§15.4)
    rotateScene(-cal.rollDeg);
  }

  // Reset rotation button: restore the pre-level bitmap + points + tracked
  // rotation. A fresh snapshot is taken on each Level click, so the image can
  // be leveled again.
  function resetRotation() {
    if (compare.active || !levelSnap) return; // §18: never restore onto the stale scene
    state.img = levelSnap.img;
    state.points = levelSnap.points;
    state.rotationDeg = norm180(levelSnap.rot || 0);
    levelSnap = null;
    refresh();
    scheduleTabSave();   // §17.2: rotation/points changed again
  }

  // ------------------------------------------------------------- interactions
  function hitMarker(sx, sy) {
    // §13.1: bar/headtube are drawn last (KEYS order) -> topmost -> tested first
    var order = ['bar', 'headtube', 'tip', 'saddle', 'bb', 'front', 'rear'];   // topmost drawn last, tested first
    for (var i = 0; i < order.length; i++) {
      var p = state.points[order[i]];
      if (!p) continue;
      var x = p.x * state.view.zoom + state.view.x;
      var y = p.y * state.view.zoom + state.view.y;
      if (Math.hypot(x - sx, y - sy) <= HIT_PX) return order[i];
    }
    return null;
  }

  function canvasPos(e) {
    var rect = el.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function onPointerDown(e) {
    if (!el.canvas) return;
    var cmp = compare.active;               // §18: compare mode never marks, only pans
    if (!cmp && !state.img) return;
    if (e.button !== 0) return;   // §13.3: right/middle buttons never mark/pan (contextmenu owns the right one)
    var s = canvasPos(e);
    pointer = { x: s.x, y: s.y, inside: true };
    if (cmp || spaceDown) {
      // §14.2: Space held -> ALWAYS start a pan drag, over a marker or empty
      // space and with any active step: no point is placed, no marker moves,
      // state.activeStep is untouched (marking resumes on release).
      // §18: while Compare is active every drag is a pan drag (same as Space).
      drag = { mode: 'pan', sx: s.x, sy: s.y, vx: state.view.x, vy: state.view.y };
    } else {
      var hit = hitMarker(s.x, s.y);
      if (hit) {
        state.selected = hit;
        drag = { mode: 'marker', key: hit };
      } else if (state.activeStep) {
        var ip = screenToImage(s.x, s.y);
        var key = state.activeStep;
        state.points[key] = { x: ip.x, y: ip.y };
        state.selected = key;
        state.activeStep = NEXT[key];
        setWarnExtra('');
        drag = { mode: 'marker', key: key };   // allow immediate fine-drag of the fresh point
        syncStepChips();
      } else {
        drag = { mode: 'pan', sx: s.x, sy: s.y, vx: state.view.x, vy: state.view.y };
      }
    }
    try { el.canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    refresh();
  }

  function onPointerMove(e) {
    if (!el.canvas) return;
    var s = canvasPos(e);
    pointer = { x: s.x, y: s.y, inside: true };
    // §14.2: the marker branch can never run while Space is held (space-started
    // drags are mode 'pan'; this guard also covers Space pressed mid-drag).
    if (drag && drag.mode === 'marker' && !spaceDown) {
      var p = state.points[drag.key];
      if (p) {
        var ip = screenToImage(s.x, s.y);
        p.x = ip.x;
        p.y = ip.y;
        setWarnExtra('');
      }
      refresh();
      return;
    }
    if (drag && drag.mode === 'pan') {
      state.view.x = drag.vx + (s.x - drag.sx);
      state.view.y = drag.vy + (s.y - drag.sy);
      refresh();
      return;
    }
    if (state.activeStep && state.img && !compare.active) refresh();   // loupe follows the cursor
  }

  function onPointerUp() {
    if (!drag) return;
    var wasMarker = drag.mode === 'marker';
    drag = null;
    if (wasMarker) scheduleTabSave();   // §17.2: point place/drag finished
    refresh();
  }

  function onPointerLeave() {
    pointer.inside = false;
    refresh();
  }

  function onWheel(e) {
    if (!state.img && !compare.active) return;   // §18: wheel zoom works in compare mode too
    e.preventDefault();
    var s = canvasPos(e);
    var before = screenToImage(s.x, s.y);
    var z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, state.view.zoom * Math.exp(-e.deltaY * 0.001)));
    state.view.zoom = z;
    state.view.x = s.x - before.x * z;
    state.view.y = s.y - before.y * z;
    refresh();
  }

  function onKeyDown(e) {
    // §14.2: Space held -> temporary pan modifier. preventDefault stops the
    // page scroll AND (together with the blur) keeps a focused chip/button
    // from being activated by the Space keyup; typing fields keep focus —
    // they have nothing to toggle. Escape/arrows below are unaffected.
    if (e.code === 'Space' || e.key === ' ') {
      // §17.4: inside a text field (e.g. #tabRenameInput) Space must type a
      // space — fields keep native editing; the pan modifier only applies
      // outside fields (round-8 behaviour otherwise unchanged).
      if (typingInField()) return;
      e.preventDefault();
      if (!spaceDown) {
        spaceDown = true;
        var ae = document.activeElement;
        if (ae && ae !== document.body && !typingInField() && ae.blur) ae.blur();
        updateCursor();
      }
      return;
    }
    if (e.key === 'Escape') {
      // §17.4: with the tab menu open, Escape closes ONLY that menu first,
      // then §13.3's tool menu, then the active marking tool.
      if (tabMenuOpen()) { closeTabMenu(); return; }
      if (toolMenuOpen()) { closeToolMenu(); return; }
      if (state.activeStep) {
        state.activeStep = null;
        syncStepChips();
        refresh();
      }
      return;
    }
    if (!state.selected || !state.points[state.selected] || typingInField()) return;
    if (compare.active) return;               // §18: no arrow-nudging the stale scene
    var step = e.shiftKey ? 5 : 1;
    var dx = 0, dy = 0;
    if (e.key === 'ArrowLeft') dx = -step;
    else if (e.key === 'ArrowRight') dx = step;
    else if (e.key === 'ArrowUp') dy = -step;
    else if (e.key === 'ArrowDown') dy = step;
    else return;
    e.preventDefault();
    var p = state.points[state.selected];
    p.x += dx;
    p.y += dy;
    setWarnExtra('');
    scheduleTabSave();   // §17.2: arrow nudge is a scene change
    refresh();
  }

  function onKeyUp(e) {
    // §14.2: Space released -> normal tools again. A space-pan drag already in
    // progress keeps going until pointerup (the button is still held).
    if (e.code !== 'Space' && e.key !== ' ') return;
    if (!spaceDown) return;
    spaceDown = false;
    updateCursor();
  }

  function onWindowBlur() {
    // §14.2: window blur -> drop the modifier and end any in-progress space-pan
    // drag cleanly, so pan mode can never get stuck after focus is lost.
    if (!spaceDown) return;
    spaceDown = false;
    if (drag && drag.mode === 'pan') drag = null;
    refresh();
  }

  function onStepClick(key) {
    if (!state.img || compare.active) return; // §18: marking tools are inert in compare mode
    state.activeStep = (state.activeStep === key) ? null : key;
    syncStepChips();
    refresh();
  }

  // ------------------------------------------------ §13.3 right-click tool menu
  // Small absolutely-positioned list inside #canvasWrap, opened by the canvas'
  // contextmenu event at the cursor. Selecting an item is identical to
  // clicking the toolbar chip (same onStepClick state); closes on selection,
  // Escape, or a pointerdown anywhere outside the menu.
  function toolMenuOpen() { return !!(el.toolMenu && !el.toolMenu.hidden); }

  function closeToolMenu() {
    if (el.toolMenu) el.toolMenu.hidden = true;
  }

  function openToolMenu(sx, sy) {
    if (!el.toolMenu || !el.canvasWrap) return;
    el.toolMenu.hidden = false;
    var wrap = el.canvasWrap.getBoundingClientRect();
    var mw = el.toolMenu.offsetWidth, mh = el.toolMenu.offsetHeight;
    var x = Math.max(2, Math.min(sx, wrap.width - mw - 4));
    var y = Math.max(2, Math.min(sy, wrap.height - mh - 4));
    el.toolMenu.style.left = x + 'px';
    el.toolMenu.style.top = y + 'px';
  }

  function onContextMenu(e) {
    if (!el.canvas) return;
    e.preventDefault();
    if (compare.active) return;               // §18: no marking-tool menu over Compare
    var rect = el.canvasWrap.getBoundingClientRect();
    openToolMenu(e.clientX - rect.left, e.clientY - rect.top);
  }

  function onWheelbaseInput(e) {
    var v = parseFloat(String(e.target && e.target.value != null ? e.target.value : ''));
    if (isFinite(v) && v > 0) {
      state.wheelbaseMm = v;
      setWarnExtra('');
      scheduleTabSave();   // §17.2: calibration field edit
    } else {
      setWarnExtra('wheelbase must be a number > 0');
    }
    refresh();
  }

  function onDiagonalInput(e) {
    var raw = String(e.target && e.target.value != null ? e.target.value : '').trim();
    var v = parseFloat(raw);
    if (raw === '') {
      state.diagonalMm = null;
      setWarnExtra('');
      scheduleTabSave();
    } else if (isFinite(v) && v > 0) {
      state.diagonalMm = v;
      setWarnExtra('');
      scheduleTabSave();
    } else {
      setWarnExtra('saddle diagonal must be a number > 0');
    }
    refresh();
  }

  // ----------------------------------------------------------- demo self-test
  function buildDemoCanvas() {
    var c = document.createElement('canvas');
    c.width = 1200;
    c.height = 800;
    var x = c.getContext('2d');
    var g;
    x.fillStyle = '#f4f4f1';
    x.fillRect(0, 0, 1200, 800);
    x.strokeStyle = 'rgba(0,0,0,0.07)';
    x.lineWidth = 1;
    x.beginPath();
    for (g = 100; g < 1200; g += 100) { x.moveTo(g, 0); x.lineTo(g, 800); }
    for (g = 100; g < 800; g += 100) { x.moveTo(0, g); x.lineTo(1200, g); }
    x.stroke();
    x.strokeStyle = 'rgba(0,0,0,0.55)';
    x.lineWidth = 2;
    x.beginPath();
    x.moveTo(30, 700);
    x.lineTo(1170, 700);
    x.stroke();
    x.fillStyle = '#222';
    x.beginPath(); x.arc(100, 700, 6, 0, Math.PI * 2); x.fill();
    x.beginPath(); x.arc(1100, 700, 6, 0, Math.PI * 2); x.fill();
    x.strokeStyle = '#d32f2f';
    x.lineWidth = 3;
    x.beginPath();
    x.moveTo(488, 700); x.lineTo(512, 700);
    x.moveTo(500, 688); x.lineTo(500, 712);
    x.stroke();
    x.beginPath(); x.arc(500, 700, 8, 0, Math.PI * 2); x.stroke();
    x.fillStyle = '#1f9d55';
    x.beginPath(); x.arc(360, 50, 7, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#ef7d1a';
    x.beginPath(); x.arc(410, 60, 7, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#0d9488';   // §13.1: head tube fixture dot (teal)
    x.beginPath(); x.arc(880, 160, 7, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#c026d3';   // §13.1: handlebar fixture dot (magenta)
    x.beginPath(); x.arc(970, 90, 7, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#666';
    x.font = '13px ' + FONT;
    x.textAlign = 'left';
    x.textBaseline = 'alphabetic';
    x.fillText('rear axle (100, 700)', 80, 680);
    x.textAlign = 'right';
    x.fillText('front axle (1100, 700)', 1125, 680);
    x.textAlign = 'center';
    x.fillText('BB (500, 700)', 500, 735);
    x.fillText('wheelbase 1000 mm', 800, 690);
    x.textAlign = 'left';
    x.fillText('saddle 80 mm point (360, 50)', 375, 55);
    x.fillStyle = '#b35c00';
    x.fillText('saddle tip (410, 60)', 422, 82);
    x.fillStyle = '#0d9488';   // §13.1: head tube fixture label
    x.fillText('head tube (880, 160)', 895, 185);
    x.fillStyle = '#c026d3';   // §13.1: handlebar fixture label
    x.fillText('handlebar (970, 90)', 855, 120);
    x.fillStyle = '#666';
    x.fillText('ground', 40, 692);
    return c;
  }

  function demoCheck() {
    if (!Geom) { setHTML('checkOut', 'Demo check \u2014 geometry.js missing'); return; }
    try {
      var cal = orientedCal();
      var e = Geom.eSTA(state.points.saddle, state.points.bb, cal);
      var d = Geom.distanceMm(state.points.saddle, state.points.bb, cal);
      var dE = Math.abs(e - EXPECTED_E), dD = Math.abs(d - EXPECTED_D);
      var okE = dE < 0.1, okD = dD < 0.5;
      var mark = function (ok) { return ok ? '<b>PASS</b>' : '<b class="fail">FAIL</b>'; };
      var line =
        'Demo check \u2014 eSTA ' + e.toFixed(2) + '\u00b0 vs expected ' + EXPECTED_E.toFixed(3) +
        '\u00b0 (\u0394 ' + dE.toFixed(2) + '\u00b0) ' + mark(okE) +
        ' \u00b7 diagonal ' + d.toFixed(1) + ' vs ' + EXPECTED_D.toFixed(2) + ' mm ' + mark(okD);
      // §8.1: exercise diagonal mode too — enter the fixture diagonal; the
      // wheelbase cross-check must imply the 1000 mm axle-to-axle distance.
      var prevSource = state.scaleSource, prevDiag = state.diagonalMm;
      state.scaleSource = 'diagonal';
      state.diagonalMm = 664.9;
      if (el.diagonalInput) el.diagonalInput.value = '664.9';
      syncScaleChips();
      refresh();
      var cc = crossCheckData();
      var okW = cc && Math.abs(cc.delta) < 0.1;
      line += ' \u00b7 diagonal mode @ 664.9 mm \u2014 wheelbase reads ' +
        (cc ? cc.reads.toFixed(1) : '\u2014') + ' mm ' + mark(okW);
      // §9.2/§11: tip fixture (410, 60) vs BB (500, 700) at 1 px/mm -> setback 90.0,
      // tip height 646.3 (straight-line BB distance; the 640.0 vertical is internal)
      if (state.points.tip) {
        var tqD = Geom.project(state.points.tip, state.points.bb, cal);
        var tqH = Geom.distanceMm(state.points.tip, state.points.bb, cal);
        var okT = Math.abs(tqD.setback - 90) < 0.1 && Math.abs(tqH - 646.3) < 0.1;
        line += ' \u00b7 tip setback ' + tqD.setback.toFixed(1) + ' / height ' +
          tqH.toFixed(1) + ' mm ' + mark(okT);
      }
      // restore wheelbase mode
      state.scaleSource = prevSource;
      state.diagonalMm = prevDiag;
      if (el.diagonalInput) el.diagonalInput.value = prevDiag == null ? '' : String(prevDiag);
      syncScaleChips();
      refresh();
      setHTML('checkOut', line);
    } catch (err) {
      setHTML('checkOut', 'Demo check failed: ' + (err.message || err));
    }
  }

  function runDemo() {
    if (compare.active) return;               // §18: the demo must not load into the stale scene
    setPhoto(buildDemoCanvas(), 'demo');
    state.wheelbaseMm = 1000;
    if (el.wheelbaseInput) el.wheelbaseInput.value = '1000';
    state.scaleSource = 'wheelbase';
    state.diagonalMm = null;
    if (el.diagonalInput) el.diagonalInput.value = '';
    syncScaleChips();
    state.points.rear = { x: 100, y: 700 };
    state.points.front = { x: 1100, y: 700 };
    state.points.bb = { x: 500, y: 700 };
    state.points.saddle = { x: 360, y: 50 };
    state.points.tip = { x: 410, y: 60 };
    // §13.1 demo fixture: head tube (880,160) -> stack 540.0 / reach 380.0;
    // handlebar (970,90) -> stack 610.0 / reach 470.0 (BB (500,700), 1 px = 1 mm)
    state.points.headtube = { x: 880, y: 160 };
    state.points.bar = { x: 970, y: 90 };
    state.activeStep = null;
    state.selected = null;
    state.protractor.on = true;
    if (el.btnProtractor) el.btnProtractor.selected = true;
    demoCheck();
    setTheta(77.845);
    syncStepChips();
    fitView();
    refresh();
  }

  // --------------------------------------------------------- export / import
  function exportPNG() {
    if (compare.active) { exportComparePNG(); return; }   // §18: compare view at the canvas size
    if (!state.img) {
      setWarnExtra('Load a photo first');
      refresh();
      return;
    }
    var img = state.img;
    var iw = img.naturalWidth || img.width || 0;
    var ih = img.naturalHeight || img.height || 0;
    if (!(iw > 0 && ih > 0)) {
      setWarnExtra('Photo has no size');
      refresh();
      return;
    }
    var scale = Math.min(1, Math.sqrt(MAX_EXPORT_PX / (iw * ih)));
    var w = Math.max(1, Math.round(iw * scale));
    var h = Math.max(1, Math.round(ih * scale));
    try {
      var c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      var x = c.getContext('2d');
      if (!x) throw new Error('no 2d context');
      x.fillStyle = '#23262a';
      x.fillRect(0, 0, w, h);
      drawScene(x, {
        tx: 0, ty: 0, zoom: scale, w: w, h: h, image: img,
        legend: true, loupe: false, L: Math.max(1, h / 900)
      });
      if (!c.toBlob) throw new Error('canvas.toBlob unavailable');
      c.toBlob(function (blob) {
        if (!blob) {
          setWarnExtra('PNG export failed');
          refresh();
          return;
        }
        download(blob, safeName(photoName) + '-esta.png');
      }, 'image/png');
    } catch (err) {
      setWarnExtra('PNG export failed: ' + (err.message || err));
      refresh();
    }
  }

  // §18: export the compare view at the live canvas size (same transform the
  // on-screen render uses). The single-bike legend belongs to the bike view;
  // the compare legend is the HTML table, so none is baked in here.
  function exportComparePNG() {
    var canvas = el.canvas;
    var dpr = window.devicePixelRatio || 1;
    var w = canvas ? Math.max(1, Math.round(canvas.width / dpr)) : 800;
    var h = canvas ? Math.max(1, Math.round(canvas.height / dpr)) : 600;
    try {
      var c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * dpr));
      c.height = Math.max(1, Math.round(h * dpr));
      var x = c.getContext('2d');
      if (!x) throw new Error('no 2d context');
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
      paintCompare(x, w, h);
      if (!c.toBlob) throw new Error('canvas.toBlob unavailable');
      c.toBlob(function (blob) {
        if (!blob) {
          setWarnExtra('PNG export failed');
          refresh();
          return;
        }
        download(blob, 'compare-esta.png');
      }, 'image/png');
    } catch (err) {
      setWarnExtra('PNG export failed: ' + (err.message || err));
      refresh();
    }
  }

  // §17.3: buildScene returns EXACTLY the object exportJSON writes (v6 schema,
  // unchanged) — the single serialize path shared by JSON download, tab save
  // and (via applyScene) tab restore.
  function buildScene() {
    var res = currentResults();
    var tq = tipResults();
    var ht = stackReachResults('headtube'), hb = stackReachResults('bar');
    var p = state.points;
    var pt = function (q) { return q ? { x: q.x, y: q.y } : null; };
    var r1 = function (v) { return v == null ? null : Math.round(v * 10) / 10; };
    return {
      version: 6,
      tool: 'esta-photo-tool',
      photoName: photoName,
      // §15.4/§16.2: net bitmap rotation vs the photo as loaded, stored at
      // FULL precision (never rounded to 3 dp) so repeated
      // level/export/import cycles cannot accumulate drift — lets an import
      // map the points below into whatever orientation the display is in.
      imageRotationDeg: norm180(state.rotationDeg),
      wheelbaseMm: state.wheelbaseMm,
      calibration: {
        source: state.scaleSource === 'diagonal' ? 'diagonal' : 'wheelbase',
        diagonalMm: state.diagonalMm > 0 ? state.diagonalMm : null
      },
      points: { rear: pt(p.rear), front: pt(p.front), bb: pt(p.bb),
                saddle: pt(p.saddle), tip: pt(p.tip),
                headtube: pt(p.headtube), bar: pt(p.bar) },
      results: {
        eSTA: res ? r1(res.e) : null,
        diagonalMm: res ? r1(res.d) : null,
        setbackMm: res ? r1(res.q.setback) : null,
        heightMm: res ? r1(res.d) : null,
        rollDeg: res ? r1(res.roll) : null,
        tipSetbackMm: tq ? r1(tq.setback) : null,
        tipHeightMm: tq ? r1(tq.dist) : null,
        headtubeStackMm: ht ? r1(ht.stack) : null,   // §13.4 (v5)
        headtubeReachMm: ht ? r1(ht.reach) : null,
        barStackMm: hb ? r1(hb.stack) : null,
        barReachMm: hb ? r1(hb.reach) : null
      }
    };
  }

  function exportJSON() {
    if (!state.img) {
      setWarnExtra('Load a photo first');
      refresh();
      return;
    }
    var data = buildScene();
    var blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
    download(blob, safeName(photoName) + '-esta.json');
  }

  // §17.3: applyScene is the single apply path (import + tab restore). The
  // validation, warn strings, rotation-delta point mapping and state assignment
  // are the round-9/10 import behaviour verbatim; returns success. The optional
  // allowNoPhoto flag is used ONLY by tab restore in the degraded no-photo
  // case (importJSON always passes no flag -> photo check unchanged).
  function applyScene(data, allowNoPhoto) {
    if (!data || data.tool !== 'esta-photo-tool' ||
        (data.version !== 1 && data.version !== 2 && data.version !== 3 &&
         data.version !== 4 && data.version !== 5 && data.version !== 6)) {
      setWarnExtra('Import failed: not an eSTA photo tool v1/v2/v3/v4/v5/v6 file');
      refresh();
      return false;
    }
    if (!state.img && !allowNoPhoto) {
      setWarnExtra('Import: load the matching photo first');
      refresh();
      return false;
    }
    var norm = function (q) {
      if (!q) return null;
      var x = Number(q.x), y = Number(q.y);
      return isFinite(x) && isFinite(y) ? { x: x, y: y } : null;
    };
    // §15.4: the file's points are in the frame of the bitmap at EXPORT time
    // (imageRotationDeg; v5-and-earlier files have no field => 0). Map them
    // across the rotation DELTA into the CURRENT display frame — same image
    // center and same convention as rotateScene — so they land on the same
    // physical features at any orientation. Same orientation => delta 0 =>
    // points copy verbatim. Import never rotates the bitmap, so
    // state.rotationDeg is left unchanged. (No bitmap => no mapping possible;
    // points restore verbatim — degraded tab restore only.)
    var fileRot = Number(data.imageRotationDeg) || 0;
    var delta = norm180(state.rotationDeg - fileRot);
    var rot = null;
    if (Math.abs(delta) > 1e-9 && state.img) {
      var iw = state.img.naturalWidth || state.img.width;
      var ih = state.img.naturalHeight || state.img.height;
      if (iw > 0 && ih > 0) {
        var rad = delta * Math.PI / 180, cs = Math.cos(rad), sn = Math.sin(rad);
        var cx = iw / 2, cy = ih / 2;
        rot = function (p) {
          var dx = p.x - cx, dy = p.y - cy;
          return { x: cx + dx * cs - dy * sn, y: cy + dx * sn + dy * cs };
        };
      }
    }
    var mapPt = function (q) {
      var p = norm(q);
      return p && rot ? rot(p) : p;
    };
    var src = data.points || {};
    state.points.rear = mapPt(src.rear);
    state.points.front = mapPt(src.front);
    state.points.bb = mapPt(src.bb);
    state.points.saddle = mapPt(src.saddle);
    state.points.tip = mapPt(src.tip);   // absent (v1/v2 files) => null
    state.points.headtube = mapPt(src.headtube);   // absent (pre-v5 files) => null
    state.points.bar = mapPt(src.bar);
    var wb = Number(data.wheelbaseMm);
    if (isFinite(wb) && wb > 0) {
      state.wheelbaseMm = wb;
      if (el.wheelbaseInput) el.wheelbaseInput.value = String(wb);
    }
    // calibration block: absent (v1) => wheelbase mode, no diagonal entered
    var calBlk = data.calibration || {};
    state.scaleSource = calBlk.source === 'diagonal' ? 'diagonal' : 'wheelbase';
    var dm = Number(calBlk.diagonalMm);
    state.diagonalMm = isFinite(dm) && dm > 0 ? dm : null;
    if (el.diagonalInput) el.diagonalInput.value = state.diagonalMm == null ? '' : String(state.diagonalMm);
    syncScaleChips();
    state.activeStep = null;
    state.selected = null;
    syncStepChips();
    if (data.photoName && photoName && stripExt(data.photoName) !== photoName) {
      setWarnExtra('Imported points are for "' + stripExt(data.photoName) +
        '" but the loaded photo is "' + photoName + '"');
    } else {
      setWarnExtra('Imported ' + stripExt(data.photoName || 'session'));
    }
    refresh();
    return true;
  }

  function importJSON(text) {
    if (compare.active) return;               // §18: imports target the (inactive) bike path
    var data;
    try { data = JSON.parse(String(text)); }
    catch (err) {
      setWarnExtra('Import failed: not valid JSON');
      refresh();
      return;
    }
    if (applyScene(data)) scheduleTabSave();   // §17.3: imports target the CURRENT tab
  }

  // ================================================================ §17 tabs
  // ---- tab model -----------------------------------------------------------
  function newTabId() {
    return 'tab-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }
  function newTabRec(name) {
    var now = Date.now();
    return { id: newTabId(), name: name, createdAt: now, updatedAt: now,
             scene: null, photo: null, pendingScene: null };
  }
  function tabById(id) {
    for (var i = 0; i < tabs.list.length; i++) if (tabs.list[i].id === id) return tabs.list[i];
    return null;
  }
  function activeTab() { return tabById(tabs.activeId); }
  function tabByName(name) {
    for (var i = 0; i < tabs.list.length; i++) if (tabs.list[i].name === name) return tabs.list[i];
    return null;
  }

  // ---- one-line status / degradation notice (#tabNotice) -------------------
  // Last message wins; a clear ('') only removes its own kind, so e.g. a
  // storage failure notice is not wiped by clearing a transient one.
  function setTabNotice(kind, msg) {
    if (!el.tabNotice) return;
    if (!msg) {
      if (tabNoticeKind === kind) {
        tabNoticeKind = '';
        el.tabNotice.textContent = '';
        el.tabNotice.hidden = true;
      }
      return;
    }
    tabNoticeKind = kind;
    el.tabNotice.textContent = msg;
    el.tabNotice.hidden = false;
  }

  // ---- IndexedDB helpers (EVERY call wrapped — storage can never crash the UI)
  function idbOpen(cb) {
    if (idbDb) { cb(idbDb); return; }
    if (idbFailed || typeof indexedDB === 'undefined') { cb(null); return; }
    var called = false;
    function finish(db) { if (called) return; called = true; cb(db); }
    var req;
    try { req = indexedDB.open(DB_NAME, DB_VER); }
    catch (err) { idbFailed = true; finish(null); return; }
    req.onupgradeneeded = function () {
      try {
        var db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE, { keyPath: 'id' });
      } catch (err2) { /* the error handler below reports it */ }
    };
    req.onsuccess = function () { idbDb = req.result || null; finish(idbDb); };
    req.onerror = function () { idbFailed = true; finish(null); };
    req.onblocked = function () { finish(null); };
  }
  function idbGetAll(cb) {
    idbOpen(function (db) {
      if (!db) { cb([], false); return; }
      var done = false;
      try {
        var rq = db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).getAll();
        rq.onsuccess = function () { if (done) return; done = true; cb(rq.result || [], true); };
        rq.onerror = function () { if (done) return; done = true; cb([], true); };
      } catch (err) { cb([], false); }
    });
  }
  function idbPut(tab, cb) {
    idbOpen(function (db) {
      // Unavailable DB: the localStorage mirror already holds the numbers —
      // silently skip the write (the noidb notice covers the degradation).
      if (!db) { cb(null); return; }
      var settled = false;
      function done(err) { if (settled) return; settled = true; cb(err); }
      try {
        var rec = { id: tab.id, name: tab.name, createdAt: tab.createdAt,
                    updatedAt: tab.updatedAt, scene: tab.scene, photo: tab.photo };
        var tx = db.transaction(DB_STORE, 'readwrite');
        var rq = tx.objectStore(DB_STORE).put(rec);
        rq.onerror = function () { done(rq.error || new Error('put failed')); };
        tx.onabort = function () { done(tx.error || rq.error || new Error('put aborted')); };
        tx.onerror = function () { done(tx.error || rq.error || new Error('put failed')); };
        tx.oncomplete = function () { done(null); };
      } catch (err) { done(err); }   // e.g. a QuotaExceededError thrown synchronously
    });
  }
  function idbDelete(id) {
    idbOpen(function (db) {
      if (!db) return;
      var settled = false;
      function done() { settled = true; }
      try {
        var tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).delete(id);
        tx.onabort = done;
        tx.onerror = done;
        tx.oncomplete = done;
      } catch (err) { settled = true; }
    });
  }

  // ---- localStorage mirror + persistence -----------------------------------
  function persistIndex() {
    try {
      localStorage.setItem(LS_INDEX, JSON.stringify({ v: 1, activeId: tabs.activeId,
        tabs: tabs.list.map(function (t) {
          return { id: t.id, name: t.name, createdAt: t.createdAt, updatedAt: t.updatedAt };
        }) }));
    } catch (err) { /* storage off/full: never break the session */ }
  }

  function captureActiveTab() {
    var t = activeTab();
    if (!t || !state.img) return t;       // empty tab: nothing to capture
    t.scene = buildScene();
    var w = originalImg ? (originalImg.naturalWidth || originalImg.width) : 0;
    var h = originalImg ? (originalImg.naturalHeight || originalImg.height) : 0;
    t.photo = { blob: originalBlob || null, type: originalBlob ? originalBlob.type : '',
                name: photoName, width: w, height: h };
    t.updatedAt = Date.now();
    return t;
  }

  function persistTabsNow() {
    if (persistSuppress) return;          // test wipe (§17.5): this document must not re-write
    captureActiveTab();
    persistIndex();
    try {                                  // localStorage mirror: scene JSON per tab
      for (var i = 0; i < tabs.list.length; i++) {
        var tb = tabs.list[i], key = LS_SCENE + tb.id;
        if (tb.scene) localStorage.setItem(key, JSON.stringify(tb.scene));
        else localStorage.removeItem(key);
      }
    } catch (err) { /* quota/ privacy mode: IDB may still hold it; never crash */ }
    idbOpen(function (db) {
      if (!db) return;
      // One notice per completed save cycle: clear only when EVERY put
      // succeeded, otherwise name a failed tab (preferring the active one —
      // that is the photo the user is looking at). Retried every cycle, so a
      // later full success clears the notice truthfully.
      var queue = [];
      for (var j = 0; j < tabs.list.length; j++) {
        if (tabs.list[j].scene || tabs.list[j].photo) queue.push(tabs.list[j]);
      }
      if (!queue.length) return;
      var active = activeTab();
      var failed = [];                      // { tab, err } pairs
      var pending = queue.length;
      for (var k = 0; k < queue.length; k++) {
        (function (tab) {
          idbPut(tab, function (err) {
            if (err) failed.push({ tab: tab, err: err });
            pending--;
            if (pending > 0) return;
            if (!failed.length) { setTabNotice('save', ''); return; }
            var blame = failed[0];
            for (var m = 0; m < failed.length; m++) {
              if (failed[m].tab === active) { blame = failed[m]; break; }   // active first
            }
            // §17.2: QuotaExceeded (or any write failure) names the tab, keeps
            // the metadata (index + scene mirror are already written) and the
            // session fully usable.
            setTabNotice('save', blame.err.name === 'QuotaExceededError'
              ? 'Storage full \u2014 photo for \u201c' + blame.tab.name + '\u201d not saved (its numbers are kept)'
              : 'Could not save \u201c' + blame.tab.name + '\u201d locally (' + (blame.err.name || 'write error') + ')');
          });
        })(queue[k]);
      }
    });
  }

  function scheduleTabSave() {             // ~400 ms trailing debounce (§17.2)
    clearTimeout(tabSaveTimer);
    tabSaveTimer = setTimeout(function () { tabSaveTimer = null; persistTabsNow(); }, 400);
  }
  function flushTabSave() {
    if (tabSaveTimer) { clearTimeout(tabSaveTimer); tabSaveTimer = null; }
    persistTabsNow();
  }
  function cancelScheduledTabSave() {
    if (tabSaveTimer) { clearTimeout(tabSaveTimer); tabSaveTimer = null; }
  }

  // ---- restore -------------------------------------------------------------
  function blobToImage(blob, cb) {
    try {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); cb(img); };
      img.onerror = function () { URL.revokeObjectURL(url); cb(null); };
      img.src = url;
    } catch (err) { cb(null); }
  }

  // Restore = "load photo + applyScene(scene)" (§17.3): setPhoto resets to the
  // as-loaded original, rotateScene re-bakes imageRotationDeg exactly ONCE (no
  // points exist yet, so nothing moves), then applyScene maps the points with
  // a zero rotation delta -> verbatim, never double-rotated, then fitView.
  function restoreTab(tab) {
    if (!tab) return;
    var gen = ++restoreGen;               // supersedes any older in-flight restore
    cancelScheduledTabSave();             // a stale capture must not race us
    var blob = tab.photo && tab.photo.blob;
    if (!blob) { restoreSceneOnly(tab, gen); return; }
    blobToImage(blob, function (img) {
      if (gen !== restoreGen) return;     // a newer user load won the race
      cancelScheduledTabSave();
      if (!img) { restoreSceneOnly(tab, gen); return; }
      tab.pendingScene = null;
      setPhoto(img, tab.photo.name || tab.name, blob);   // bumps gen — we are past our check
      var rot = Number(tab.scene && tab.scene.imageRotationDeg) || 0;
      if (tab.scene && Math.abs(rot) > 1e-12) rotateScene(rot);
      if (tab.scene) { applyScene(tab.scene); setWarnExtra(''); }
      fitView();
      setTabNotice('nophoto', '');
      refresh();
    });
  }

  // Degraded restore (no photo blob): clear the bitmap, re-show #drop, and put
  // the numbers back from the scene via the import path (allowNoPhoto — no
  // bitmap means no rotation mapping, points restore verbatim). The scene is
  // kept as pendingScene so re-loading the SAME photo re-applies the markers.
  function restoreSceneOnly(tab, gen) {
    if (gen != null && gen !== restoreGen) return;
    cancelScheduledTabSave();
    state.img = null;
    originalImg = null;
    originalBlob = null;
    photoName = tab.photo ? stripExt(tab.photo.name) : '';
    levelSnap = null;
    state.rotationDeg = 0;
    state.points = { rear: null, front: null, bb: null, saddle: null, tip: null,
                     headtube: null, bar: null };
    state.activeStep = null;
    state.selected = null;
    setWarnExtra('');
    if (el.drop) el.drop.style.display = '';     // no photo -> invite a re-load
    setText('checkOut', '');
    syncScaleChips();
    syncStepChips();
    if (tab.scene) {
      applyScene(tab.scene, true);               // the numbers restore (§17.2)
      setWarnExtra('');
      tab.pendingScene = tab.scene;
    }
    if (tab.scene || tab.photo) {
      setTabNotice('nophoto', 'Photo for \u201c' + tab.name + '\u201d is not stored \u2014 load it again to see it (its numbers are restored)');
    } else {
      setTabNotice('nophoto', '');
    }
    refresh();
  }

  function switchTab(id) {
    if (id === COMPARE_ID) { enterCompare(); return; }   // §18: + Compare / strip click
    var target = tabById(id);
    if (!target || (id === tabs.activeId && !compare.active)) return;
    flushTabSave();                       // §17.4: save the CURRENT tab first (no-op while Compare)
    leaveCompare();                       // §18: leave Compare BEFORE the bike restores
    tabs.activeId = id;
    persistIndex();
    setTabNotice('tab', '');
    restoreTab(target);
    renderTabs();
  }

  function onNewBike() {                  // §17.4: + New bike
    flushTabSave();
    leaveCompare();                       // §18: creating a bike exits Compare
    var n = tabs.list.length + 1;
    var name = 'Bike ' + n;
    while (tabByName(name)) { n++; name = 'Bike ' + n; }
    var t = newTabRec(name);
    tabs.list.push(t);
    if (compare.included !== null) {      // §18: a new bike tab is included by default
      compare.included.push(t.id);
      persistCompareSettings();
    }
    tabs.activeId = t.id;
    persistIndex();
    setTabNotice('tab', '');
    restoreTab(t);                        // fresh empty tab: clear the live scene
    renderTabs();
    if (el.fileInput) el.fileInput.click();
  }

  function duplicateTab(tab) {
    flushTabSave();                       // make sure the source is up to date
    var i = tabs.list.indexOf(tab);
    if (i < 0) return;
    var copy = { id: newTabId(), name: tab.name + ' copy',
                 createdAt: Date.now(), updatedAt: Date.now(),
                 scene: tab.scene ? JSON.parse(JSON.stringify(tab.scene)) : null,
                 photo: tab.photo ? { blob: tab.photo.blob, type: tab.photo.type,
                                      name: tab.photo.name, width: tab.photo.width,
                                      height: tab.photo.height } : null,
                 pendingScene: null };
    tabs.list.splice(i + 1, 0, copy);     // §17.4: right after the source
    if (copy.scene) {
      try { localStorage.setItem(LS_SCENE + copy.id, JSON.stringify(copy.scene)); }
      catch (err) { /* mirror best-effort */ }
    }
    if (compare.included !== null && cmpCalibrated(copy)) {   // §18: duplicates are included by default
      compare.included.push(copy.id);
      persistCompareSettings();
    }
    persistIndex();
    switchTab(copy.id);                   // and make it active
  }

  function deleteTab(tab) {
    if (tabs.list.length <= 1) {          // §17.4: never allow zero tabs
      setTabNotice('tab', 'Cannot delete the only bike tab');
      return;
    }
    var i = tabs.list.indexOf(tab);
    if (i < 0) return;
    cancelScheduledTabSave();             // no stale capture may land on a neighbour
    var wasActive = tab.id === tabs.activeId;
    tabs.list.splice(i, 1);
    try { localStorage.removeItem(LS_SCENE + tab.id); } catch (err) { /* ignore */ }
    idbDelete(tab.id);
    if (wasActive) {
      var next = tabs.list[i - 1] || tabs.list[i];   // previous, else next (§17.4)
      tabs.activeId = next.id;
      restoreTab(next);                   // replaces the live scene wholesale
    }
    // deleting a NON-active tab never touches state — the current scene stays
    persistIndex();
    renderTabs();
  }

  function exportTabJSON(tab) {
    if (tab.id === tabs.activeId && state.img) { exportJSON(); return; }   // reuse the live path
    if (!tab.scene) { setTabNotice('tab', 'Nothing saved for \u201c' + tab.name + '\u201d yet'); return; }
    var blob = new Blob([JSON.stringify(tab.scene, null, 2) + '\n'], { type: 'application/json' });
    download(blob, safeName(stripExt(tab.scene.photoName || tab.name)) + '-esta.json');
  }
  function exportTabPNG(tab) {
    if (tab.id === tabs.activeId && state.img) { exportPNG(); return; }    // reuse the live path
    setTabNotice('tab', 'Switch to \u201c' + tab.name + '\u201d to export its annotated PNG');
  }

  // ---- #tabMenu ------------------------------------------------------------
  function tabMenuOpen() { return !!(el.tabMenu && !el.tabMenu.hidden); }
  function closeTabMenu() {
    if (!el.tabMenu) return;
    el.tabMenu.hidden = true;
    if (el.tabRenameInput) el.tabRenameInput.hidden = true;
    menuTab = null;
  }
  function openTabMenu(tab, sx, sy, anchor) {
    if (!el.tabMenu || !tab) return;
    menuTab = tab;
    var only = tabs.list.length <= 1;     // delete disabled on the last tab (§17.4)
    var items = el.tabMenu.querySelectorAll('[data-act]');
    for (var i = 0; i < items.length; i++) {
      var del = items[i].getAttribute('data-act') === 'delete';
      if (del) {
        if (only) items[i].classList.add('disabled');
        else items[i].classList.remove('disabled');
      }
    }
    if (el.tabRenameInput) { el.tabRenameInput.hidden = true; el.tabRenameInput.value = ''; }
    el.tabMenu.hidden = false;
    var mw = el.tabMenu.offsetWidth, mh = el.tabMenu.offsetHeight;
    var x = sx, y = sy;
    if (anchor) { var r = anchor.getBoundingClientRect(); x = r.right - mw; y = r.bottom + 2; }
    x = Math.max(4, Math.min(x, window.innerWidth - mw - 4));
    y = Math.max(4, Math.min(y, window.innerHeight - mh - 4));
    el.tabMenu.style.left = x + 'px';
    el.tabMenu.style.top = y + 'px';
  }
  function startTabRename() {
    if (!el.tabRenameInput || !menuTab) return;
    el.tabRenameInput.hidden = false;
    el.tabRenameInput.value = menuTab.name;
    el.tabRenameInput.focus();
    el.tabRenameInput.select();
  }
  function commitTabRename() {
    if (renameCancel) { renameCancel = false; return; }
    if (!el.tabRenameInput || el.tabRenameInput.hidden) return;
    var v = String(el.tabRenameInput.value || '').trim();
    var t = menuTab;
    if (t && v && v !== t.name) {
      t.name = v;
      persistIndex();
      renderTabs();
    }
    closeTabMenu();
  }
  function cancelTabRename() {            // Escape: value untouched, menu closes
    renameCancel = true;
    closeTabMenu();
  }

  // ---- tab strip rendering -------------------------------------------------
  function tabLabel(tab) {
    var e = null;
    if (tab.id === tabs.activeId) {
      var res = currentResults();
      e = res ? res.e : null;
    } else if (tab.scene && tab.scene.results) {
      e = tab.scene.results.eSTA;         // last-saved eSTA for inactive tabs
    }
    if (e == null || !isFinite(e)) return tab.name;
    return tab.name + ' - ' + fmt1(e) + '\u00b0';   // e.g. "Aero - 73.6°"
  }
  function updateTabLabels() {
    var host = el.bikeTabs;
    if (!host || !host.querySelectorAll) return;
    var kids = host.querySelectorAll('md-primary-tab');
    for (var i = 0; i < kids.length; i++) {
      var tab = tabById(kids[i].getAttribute('data-tab-id'));
      if (!tab) continue;
      var lbl = tabLabel(tab);
      var span = kids[i].querySelector('.tab-lbl');
      if (span && span.textContent !== lbl) span.textContent = lbl;
    }
  }
  function renderTabs() {
    var host = el.bikeTabs;
    if (!host) return;
    while (host.firstChild) host.removeChild(host.firstChild);
    for (var i = 0; i < tabs.list.length; i++) {
      (function (tab) {
        var t = document.createElement('md-primary-tab');
        t.setAttribute('data-tab-id', tab.id);
        var isActive = tab.id === tabs.activeId;
        if (isActive) t.active = true;
        var lbl = document.createElement('span');
        lbl.className = 'tab-lbl';
        lbl.textContent = tabLabel(tab);
        t.appendChild(lbl);
        if (isActive) {
          var mb = document.createElement('span');
          mb.id = 'btnTabMenu';
          mb.className = 'tab-menu-btn';
          mb.textContent = '\u22ee';
          mb.setAttribute('role', 'button');
          mb.setAttribute('aria-label', 'Bike tab menu');
          // direct listener: must stopPropagation BEFORE md's internal
          // content-click re-dispatch would activate the tab (§17.4 menu
          // button opens the menu, it never switches tabs)
          mb.addEventListener('click', function (ev) {
            ev.stopPropagation();
            blurActiveElement();
            if (tabMenuOpen() && menuTab === tab) closeTabMenu();
            else openTabMenu(tab, ev.clientX, ev.clientY, mb);
          });
          t.appendChild(mb);
        }
        host.appendChild(t);
      })(tabs.list[i]);
    }
    // §18.3: the Compare tab lives OUTSIDE tabs.list — appended only while it
    // is active. It is not a bike, owns no photo, and carries NO menu button
    // (never renameable/duplicable/deletable).
    if (compare.active) {
      var ct = document.createElement('md-primary-tab');
      ct.setAttribute('data-tab-id', COMPARE_ID);
      ct.active = true;
      var cl = document.createElement('span');
      cl.className = 'tab-lbl';
      cl.textContent = 'Compare';
      ct.appendChild(cl);
      host.appendChild(ct);
    }
    var act = host.querySelector('md-primary-tab[active]') || host.firstElementChild;
    if (act) { try { host.activeTab = act; } catch (err) { /* component tracks it itself */ } }
    el.btnTabMenu = $('btnTabMenu');      // dynamic id: keep the cache fresh (§17.4)
    if (compare.active) renderComparePanel();
  }

  function blurActiveElement() {
    var ae = document.activeElement;
    if (ae && ae !== document.body && typeof ae.blur === 'function') ae.blur();
  }

  // ---- strip events --------------------------------------------------------
  function onTabStripClick(e) {
    if (longPressFired) { longPressFired = false; return; }   // menu already opened
    var tgt = e.target;
    if (!tgt || !tgt.closest) return;
    if (tgt.closest('#tabMenu')) return;      // the menu owns its clicks/focus (rename input!)
    var tabEl = tgt.closest('[data-tab-id]');
    if (!tabEl) return;
    // §17.4 (5c): blur after activation so a click-focused tab can never
    // swallow arrow keys / Space — they keep driving the canvas handlers.
    blurActiveElement();
    var id = tabEl.getAttribute('data-tab-id');
    if (tabMenuOpen() && menuTab && menuTab.id === id) closeTabMenu();
    switchTab(id);
  }
  function onTabStripContextMenu(e) {
    var tabEl = e.target && e.target.closest ? e.target.closest('[data-tab-id]') : null;
    if (!tabEl) return;
    e.preventDefault();                   // desktop right-click -> #tabMenu
    var tab = tabById(tabEl.getAttribute('data-tab-id'));
    if (tab) openTabMenu(tab, e.clientX, e.clientY, null);
  }
  function onTabStripPointerDown(e) {
    cancelTabLongPress();
    if (e.pointerType !== 'touch') return; // long-press is the touch affordance (§17.4)
    var tabEl = e.target && e.target.closest ? e.target.closest('[data-tab-id]') : null;
    if (!tabEl) return;
    var tab = tabById(tabEl.getAttribute('data-tab-id'));
    if (!tab) return;
    longPress = { x: e.clientX, y: e.clientY, tab: tab,
                  timer: setTimeout(function () {
                    if (!longPress) return;
                    longPressFired = true;   // the follow-up click must not switch
                    openTabMenu(tab, longPress.x, longPress.y, null);
                  }, 550) };
  }
  function onTabStripPointerMove(e) {
    if (!longPress) return;
    if (Math.abs(e.clientX - longPress.x) > 10 || Math.abs(e.clientY - longPress.y) > 10)
      cancelTabLongPress();               // finger scrolled instead of long-pressing
  }
  function cancelTabLongPress() {
    if (!longPress) return;
    clearTimeout(longPress.timer);
    longPress = null;
  }

  // ---- startup: index + scenes from localStorage, photos from IndexedDB ----
  function tabsInit() {
    var idx = null;
    try { idx = JSON.parse(localStorage.getItem(LS_INDEX) || 'null'); }
    catch (err) { idx = null; }
    if (idx && idx.tabs && idx.tabs.length) {
      for (var i = 0; i < idx.tabs.length; i++) {
        var it = idx.tabs[i];
        if (!it || !it.id) continue;
        var rec = { id: String(it.id), name: String(it.name || 'Bike'),
                    createdAt: Number(it.createdAt) || Number(it.updatedAt) || Date.now(),
                    updatedAt: Number(it.updatedAt) || Date.now(),
                    scene: null, photo: null, pendingScene: null };
        try {
          var s = localStorage.getItem(LS_SCENE + rec.id);
          if (s) rec.scene = JSON.parse(s);
        } catch (err2) { rec.scene = null; }
        tabs.list.push(rec);
      }
      tabs.activeId = idx.activeId || null;
    }
    if (!tabs.list.length) {              // §17.2: first-ever load -> exactly one empty tab
      tabs.list.push(newTabRec('Bike 1'));
    }
    if (!tabById(tabs.activeId)) tabs.activeId = tabs.list[0].id;
    loadCompareSettings();                // §18: compare settings ride the round-11 LS layer
    persistIndex();
    renderTabs();
    hydrateFromIDB();
  }

  function hydrateFromIDB() {
    var restored = false;
    var timer = setTimeout(function () {   // an open() that never settles == unavailable
      if (restored) return;
      setTabNotice('noidb', 'Local photo storage is unavailable \u2014 photos won\u2019t be kept; your numbers are saved in this browser');
      if (!state.img) restoreTab(activeTab());
      restored = true;
    }, 1500);
    idbGetAll(function (recs, dbOk) {
      if (dbOk) setTabNotice('noidb', ''); // storage healthy: clear a stale degrade notice
      else setTabNotice('noidb', 'Local photo storage is unavailable \u2014 photos won\u2019t be kept; your numbers are saved in this browser');
      if (dbOk) {
        for (var i = 0; i < recs.length; i++) {
          var r = recs[i], t = r && tabById(r.id);
          if (!t) continue;                // record for a deleted tab: ignore
          // names/active come from the localStorage index only — an IDB record
          // may be older (a rename never reaches the store until the next save)
          if (!t.scene && r.scene) t.scene = r.scene;   // LS mirror wins when present
          if (r.photo) t.photo = r.photo;
        }
      }
      if (!restored) {
        restored = true;
        clearTimeout(timer);
        if (!state.img) restoreTab(activeTab());
      } else if (dbOk && !state.img) {
        restoreTab(activeTab());           // late-arriving DB: photo still restorable
      }
      renderTabs();
    });
  }

  // ------------------------------------------------------------------- wiring
  function cacheElements() {
    var ids = ['app', 'left', 'toolbar', 'sidebar', 'canvas', 'canvasWrap', 'drop',
               'fileInput', 'importInput', 'btnPhoto', 'btnRear', 'btnFront', 'btnBB',
               'btnSaddle', 'btnTip', 'btnHeadtube', 'btnBar', 'toolMenu',
               'btnScaleWheelbase', 'btnScaleDiagonal', 'wheelbaseInput',
               'diagonalInput', 'crossCheck', 'btnProtractor', 'btnLevel', 'btnResetRot',
               'btnDemo', 'btnPng',
               'btnJson', 'btnImport', 'thetaSlider', 'presets', 'arcOut', 'ghostOut', 'checkOut',
               'calOut', 'outE', 'outD', 'outS', 'outH', 'outTipS', 'outTipSUnit',
               'outTipH', 'outHT', 'outBar', 'outBarVsHT', 'warn',
               'tabStrip', 'bikeTabs', 'btnNewBike', 'btnCompare', 'tabMenu', 'tabRenameInput',
               'tabNotice', 'btnTabMenu',
               'comparePanel', 'cmpBikes', 'cmpRef', 'cmpOverlay', 'cmpOpacity', 'cmpLegend'];
    for (var i = 0; i < ids.length; i++) el[ids[i]] = $(ids[i]);
  }

  function wireEvents() {
    if (el.btnPhoto) el.btnPhoto.addEventListener('click', function () {
      if (el.fileInput) el.fileInput.click();
    });
    if (el.fileInput) el.fileInput.addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) loadPhotoFile(f);
    });
    document.addEventListener('dragover', function (e) { e.preventDefault(); });
    document.addEventListener('drop', function (e) {
      e.preventDefault();
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) loadPhotoFile(f);
    });

    for (var i = 0; i < KEYS.length; i++) {
      (function (key) {
        var chip = el[CHIP[key]];
        if (chip) chip.addEventListener('click', function () { onStepClick(key); });
      })(KEYS[i]);
    }

    // §13.3: right-click tool menu — items behave exactly like the toolbar
    // chips; the menu closes on selection and on any outside pointerdown.
    if (el.toolMenu) {
      var menuItems = el.toolMenu.querySelectorAll('[data-step]');
      for (i = 0; i < menuItems.length; i++) {
        (function (item) {
          item.addEventListener('click', function () {
            closeToolMenu();
            onStepClick(item.getAttribute('data-step'));
          });
        })(menuItems[i]);
      }
    }
    if (el.canvas) el.canvas.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('pointerdown', function (e) {
      if (toolMenuOpen() && !(el.toolMenu && el.toolMenu.contains(e.target))) closeToolMenu();
      // §17.4: the tab menu closes on any outside pointerdown — but never when
      // the pointerdown is on the menu button itself (that click toggles it).
      if (tabMenuOpen() && !(el.tabMenu && el.tabMenu.contains(e.target)) &&
          !(e.target && e.target.closest && e.target.closest('#btnTabMenu'))) closeTabMenu();
    }, true);

    // ---- §17.4 tab strip: delegated clicks, right-click menu, touch long-press
    if (el.tabStrip) {
      el.tabStrip.addEventListener('click', onTabStripClick);
      el.tabStrip.addEventListener('contextmenu', onTabStripContextMenu);
      el.tabStrip.addEventListener('pointerdown', onTabStripPointerDown);
      el.tabStrip.addEventListener('pointermove', onTabStripPointerMove);
      el.tabStrip.addEventListener('pointerup', cancelTabLongPress);
      el.tabStrip.addEventListener('pointercancel', cancelTabLongPress);
    }
    if (el.btnNewBike) el.btnNewBike.addEventListener('click', onNewBike);
    // §18.3: + Compare opens the special Compare tab (switchTab branches on it)
    if (el.btnCompare) el.btnCompare.addEventListener('click', function () {
      switchTab(COMPARE_ID);
    });
    // §18.3: compare panel — delegated: per-bike include checkboxes, reference
    // select, overlay md-switch (change) and opacity md-slider (input).
    if (el.comparePanel) {
      el.comparePanel.addEventListener('change', function (e) {
        var t = e.target;
        if (!t || !t.getAttribute) return;
        var id = t.getAttribute('data-tab-id');
        if (id && t.type === 'checkbox') {
          if (t.checked) {
            cmpMaterialize();               // pin the current default, then add
            if (compare.included.indexOf(id) < 0) compare.included.push(id);
          } else if (compare.included === null) {
            cmpMaterialize();
            var k0 = compare.included.indexOf(id);
            if (k0 >= 0) compare.included.splice(k0, 1);
          } else {
            var k = compare.included.indexOf(id);
            if (k >= 0) compare.included.splice(k, 1);
          }
          if (compare.refId === id) compare.refId = null;   // re-pick below
          persistCompareSettings();
          renderComparePanel();
          refresh();
          return;
        }
        if (t === el.cmpRef) {
          compare.refId = el.cmpRef.value || null;
          persistCompareSettings();
          renderCompareLegend();
          refresh();
          return;
        }
        if (t === el.cmpOverlay) {
          compare.overlay = !!(el.cmpOverlay && el.cmpOverlay.selected);
          persistCompareSettings();
          refresh();
        }
      });
      el.comparePanel.addEventListener('input', function (e) {
        if (e.target === el.cmpOpacity) {
          var v = parseFloat(String(el.cmpOpacity.value));
          if (isFinite(v)) {
            compare.opacity = Math.max(0, Math.min(1, v));
            persistCompareSettings();
            refresh();
          }
        }
      });
    }
    if (el.tabMenu) {
      var tabItems = el.tabMenu.querySelectorAll('[data-act]');
      for (i = 0; i < tabItems.length; i++) {
        (function (item) {
          item.addEventListener('click', function () {
            var act = item.getAttribute('data-act');
            if (act === 'rename') { startTabRename(); return; }
            var t = menuTab;
            closeTabMenu();
            if (!t) return;
            if (act === 'duplicate') duplicateTab(t);
            else if (act === 'delete') deleteTab(t);
            else if (act === 'export-json') exportTabJSON(t);
            else if (act === 'export-png') exportTabPNG(t);
          });
        })(tabItems[i]);
      }
    }
    if (el.tabRenameInput) {
      el.tabRenameInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); commitTabRename(); }
        else if (e.key === 'Escape') { e.stopPropagation(); cancelTabRename(); }
      });
      el.tabRenameInput.addEventListener('blur', commitTabRename);
    }

    if (el.wheelbaseInput) {
      el.wheelbaseInput.addEventListener('input', onWheelbaseInput);
      el.wheelbaseInput.addEventListener('change', onWheelbaseInput);
    }
    if (el.diagonalInput) {
      el.diagonalInput.addEventListener('input', onDiagonalInput);
      el.diagonalInput.addEventListener('change', onDiagonalInput);
    }
    if (el.btnScaleWheelbase) el.btnScaleWheelbase.addEventListener('click', function () {
      state.scaleSource = 'wheelbase';
      setWarnExtra('');
      syncScaleChips();
      scheduleTabSave();   // §17.2: scale-source switch
      refresh();
    });
    if (el.btnScaleDiagonal) el.btnScaleDiagonal.addEventListener('click', function () {
      state.scaleSource = 'diagonal';
      setWarnExtra('');
      syncScaleChips();
      scheduleTabSave();
      refresh();
    });
    if (el.btnProtractor) el.btnProtractor.addEventListener('change', function (e) {
      state.protractor.on = !!(e.target && e.target.selected);
      refresh();
    });
    if (el.btnLevel) el.btnLevel.addEventListener('click', levelImage);
    if (el.btnResetRot) el.btnResetRot.addEventListener('click', resetRotation);
    if (el.thetaSlider) el.thetaSlider.addEventListener('input', function (e) {
      setTheta(parseFloat(String(e.target && e.target.value)));
    });
    if (el.btnDemo) el.btnDemo.addEventListener('click', runDemo);
    if (el.btnPng) el.btnPng.addEventListener('click', exportPNG);
    if (el.btnJson) el.btnJson.addEventListener('click', exportJSON);
    if (el.btnImport) el.btnImport.addEventListener('click', function () {
      if (el.importInput) el.importInput.click();
    });
    if (el.importInput) el.importInput.addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () { importJSON(String(reader.result)); };
      reader.onerror = function () {
        setWarnExtra('Import failed: could not read file');
        refresh();
      };
      reader.readAsText(f);
    });

    if (el.canvas) {
      el.canvas.addEventListener('pointerdown', onPointerDown);
      el.canvas.addEventListener('pointermove', onPointerMove);
      el.canvas.addEventListener('pointerup', onPointerUp);
      el.canvas.addEventListener('pointercancel', onPointerUp);
      el.canvas.addEventListener('pointerleave', onPointerLeave);
      el.canvas.addEventListener('wheel', onWheel, { passive: false });
    }
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);        // §14.2: Space released -> end pan modifier
    window.addEventListener('blur', onWindowBlur);    // §14.2: never leave pan mode stuck
  }

  function init() {
    cacheElements();
    wireEvents();
    buildPresets();
    if (!Geom) setWarnExtra('geometry.js missing \u2014 measurements unavailable');
    resize();
    syncStepChips();
    syncScaleChips();
    refresh();
    tabsInit();                           // §17: restore the tab strip + active tab
    if (window.ResizeObserver && el.canvasWrap) {
      try { new ResizeObserver(function () { resize(); }).observe(el.canvasWrap); }
      catch (err) { /* window resize fallback below */ }
    }
    window.addEventListener('resize', resize);
    // §17.2: flush any pending autosave when the page is hidden/unloaded
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) flushTabSave();
    });
    window.addEventListener('pagehide', flushTabSave);
  }

  // Test hook (§17.5): close the app's IndexedDB handle so a test can delete
  // the database deterministically before reloading.
  window.__estaCloseIDB = function () {
    try { if (idbDb) { idbDb.close(); idbDb = null; } } catch (err) { /* ignore */ }
  };
  // Test hook (§17.5): wipe ALL tab storage (localStorage index + scene keys +
  // the IndexedDB database) and suppress further persistence from THIS document
  // — otherwise the visibilitychange/pagehide flush would re-write everything
  // during the reload that follows the wipe. Resolves once the delete settles.
  window.__estaStorageWipe = function () {
    persistSuppress = true;
    if (tabSaveTimer) { clearTimeout(tabSaveTimer); tabSaveTimer = null; }
    try {
      var keys = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf('esta.tabs.') === 0) keys.push(k);
      }
      for (var j = 0; j < keys.length; j++) localStorage.removeItem(keys[j]);
    } catch (err) { /* ignore */ }
    window.__estaCloseIDB();
    return new Promise(function (resolve) {
      var settled = false;
      function finish() { if (settled) return; settled = true; resolve(true); }
      setTimeout(finish, 3000);          // blocked-open fallback: never hang the test
      try {
        if (typeof indexedDB === 'undefined') { finish(); return; }
        var rq = indexedDB.deleteDatabase(DB_NAME);
        rq.onsuccess = finish;
        rq.onerror = finish;
        rq.onblocked = finish;
      } catch (err3) { finish(); }
    });
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
