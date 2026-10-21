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
  // The app's single calibration entry point (the only Geom.calibration call
  // site in app.js). §4.1 computes up = {x: forward.y, y: -forward.x}, which is
  // world-up only when the bike faces RIGHT in image coords. §2 assumes the
  // photo is roughly upright, so screen-up is world-up: when up points down the
  // screen (cal.up.y > 0, i.e. a left-facing bike), negate it so heights/eSTA
  // come out positive. forward is left unchanged — for a left-facing bike
  // rearward is +x in the image, so setback = -(d·forward) stays correct.
  // Degenerate-axle errors from Geom.calibration propagate to the callers'
  // existing try/catch guards (getCal, updateReadouts, demoCheck).
  // Scale source (§8.1): the axle line ALWAYS defines forward/up/rollDeg;
  // in 'diagonal' mode the mm scale is overridden with the entered
  // BB->saddle-diagonal reference (needs bb + saddle points + diagonalMm).
  function orientedCal() {
    var p = state.points;
    if (!Geom || !p.rear || !p.front) return null;
    var cal = Geom.calibration(p.rear, p.front, state.wheelbaseMm);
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
    if (state.scaleSource === 'diagonal') {
      if (!(state.diagonalMm > 0) || !p.bb || !p.saddle) return null;
      var sBB = Geom.len(Geom.sub(p.saddle, p.bb));
      if (!(sBB > 0)) return null;
      out.mmPerPx = state.diagonalMm / sBB;   // pxPerMm = |S - BB| px / diagonalMm
      out.pxPerMm = sBB / state.diagonalMm;
    }
    return out;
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

  function redraw() {
    var canvas = el.canvas;
    if (!canvas || !canvas.getContext) return;
    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    var dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var w = canvas.width / dpr, h = canvas.height / dpr;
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
    if (el.btnProtractor) el.btnProtractor.disabled = !(cal && p.bb);
    // §12.2: Level image needs a calibration and a nonzero roll; Reset rotation
    // only appears once a pre-level snapshot exists.
    if (el.btnLevel) el.btnLevel.disabled = !(cal && Math.abs(cal.rollDeg) > 0.05);
    if (el.btnResetRot) el.btnResetRot.disabled = !levelSnap;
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
    if (state.img) {
      // §14.2: while Space is held the canvas is a hand tool (grab / grabbing
      // during the space-pan drag); without Space the logic is unchanged.
      if (spaceDown) cur = drag ? 'grabbing' : 'grab';
      else if (drag) cur = 'grabbing';
      else if (state.activeStep) cur = 'crosshair';
      else cur = 'grab';
    }
    canvas.style.cursor = cur;
  }

  function refresh() {
    updateReadouts();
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
      chip.disabled = !state.img;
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
    if (el.btnScaleWheelbase) el.btnScaleWheelbase.selected = state.scaleSource !== 'diagonal';
    if (el.btnScaleDiagonal) el.btnScaleDiagonal.selected = state.scaleSource === 'diagonal';
  }

  function setTheta(v) {
    if (!isFinite(v)) return;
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
  function setPhoto(img, name) {
    state.img = img;
    photoName = stripExt(name);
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
  }

  function loadPhotoFile(file) {
    if (!file) return;
    if (!file.type || file.type.indexOf('image/') !== 0) {
      setWarnExtra('Not an image file: ' + file.name);
      refresh();
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () { setPhoto(img, file.name); };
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
  }
  window.rotateScene = rotateScene;   // test hook (§12.4 acceptance calls rotateScene(3))

  // Level image button: snapshot the current bitmap + points (single-level
  // undo; drags mutate points in place, so copy them), then bake the −roll
  // rotation — the axle line ends up level, roll reads 0.0 deg, and every
  // readout stays identical.
  function levelImage() {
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
    if (!levelSnap) return;
    state.img = levelSnap.img;
    state.points = levelSnap.points;
    state.rotationDeg = norm180(levelSnap.rot || 0);
    levelSnap = null;
    refresh();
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
    if (!el.canvas || !state.img) return;
    if (e.button !== 0) return;   // §13.3: right/middle buttons never mark/pan (contextmenu owns the right one)
    var s = canvasPos(e);
    pointer = { x: s.x, y: s.y, inside: true };
    if (spaceDown) {
      // §14.2: Space held -> ALWAYS start a pan drag, over a marker or empty
      // space and with any active step: no point is placed, no marker moves,
      // state.activeStep is untouched (marking resumes on release).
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
    if (state.activeStep && state.img) refresh();   // loupe follows the cursor
  }

  function onPointerUp() {
    if (!drag) return;
    drag = null;
    refresh();
  }

  function onPointerLeave() {
    pointer.inside = false;
    refresh();
  }

  function onWheel(e) {
    if (!state.img) return;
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
      // §13.3: with the tool menu open, Escape closes ONLY the menu — the
      // active marking tool is left unchanged.
      if (toolMenuOpen()) { closeToolMenu(); return; }
      if (state.activeStep) {
        state.activeStep = null;
        syncStepChips();
        refresh();
      }
      return;
    }
    if (!state.selected || !state.points[state.selected] || typingInField()) return;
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
    if (!state.img) return;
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
    var rect = el.canvasWrap.getBoundingClientRect();
    openToolMenu(e.clientX - rect.left, e.clientY - rect.top);
  }

  function onWheelbaseInput(e) {
    var v = parseFloat(String(e.target && e.target.value != null ? e.target.value : ''));
    if (isFinite(v) && v > 0) {
      state.wheelbaseMm = v;
      setWarnExtra('');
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
    } else if (isFinite(v) && v > 0) {
      state.diagonalMm = v;
      setWarnExtra('');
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

  function exportJSON() {
    if (!state.img) {
      setWarnExtra('Load a photo first');
      refresh();
      return;
    }
    var res = currentResults();
    var tq = tipResults();
    var ht = stackReachResults('headtube'), hb = stackReachResults('bar');
    var p = state.points;
    var pt = function (q) { return q ? { x: q.x, y: q.y } : null; };
    var r1 = function (v) { return v == null ? null : Math.round(v * 10) / 10; };
    var data = {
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
    var blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
    download(blob, safeName(photoName) + '-esta.json');
  }

  function importJSON(text) {
    var data;
    try { data = JSON.parse(String(text)); }
    catch (err) {
      setWarnExtra('Import failed: not valid JSON');
      refresh();
      return;
    }
    if (!data || data.tool !== 'esta-photo-tool' ||
        (data.version !== 1 && data.version !== 2 && data.version !== 3 &&
         data.version !== 4 && data.version !== 5 && data.version !== 6)) {
      setWarnExtra('Import failed: not an eSTA photo tool v1/v2/v3/v4/v5/v6 file');
      refresh();
      return;
    }
    if (!state.img) {
      setWarnExtra('Import: load the matching photo first');
      refresh();
      return;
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
    // state.rotationDeg is left unchanged.
    var fileRot = Number(data.imageRotationDeg) || 0;
    var delta = norm180(state.rotationDeg - fileRot);
    var rot = null;
    if (Math.abs(delta) > 1e-9) {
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
               'outTipH', 'outHT', 'outBar', 'outBarVsHT', 'warn'];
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
    }, true);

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
      refresh();
    });
    if (el.btnScaleDiagonal) el.btnScaleDiagonal.addEventListener('click', function () {
      state.scaleSource = 'diagonal';
      setWarnExtra('');
      syncScaleChips();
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
    if (window.ResizeObserver && el.canvasWrap) {
      try { new ResizeObserver(function () { resize(); }).observe(el.canvasWrap); }
      catch (err) { /* window resize fallback below */ }
    }
    window.addEventListener('resize', resize);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
