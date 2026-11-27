import type { AppStore } from "./store";
import {
  currentResults,
  tipResults,
  crossCheckData,
} from "../domain/measurements";
const FONT = "'Roboto', system-ui, sans-serif";
export function buildDemoCanvas(): HTMLCanvasElement {
  var c = document.createElement("canvas");
  c.width = 1200;
  c.height = 800;
  var x = c.getContext("2d");
  if (!x) throw new Error("no 2d context");
  var g;
  x.fillStyle = "#f4f4f1";
  x.fillRect(0, 0, 1200, 800);
  x.strokeStyle = "rgba(0,0,0,0.07)";
  x.lineWidth = 1;
  x.beginPath();
  for (g = 100; g < 1200; g += 100) {
    x.moveTo(g, 0);
    x.lineTo(g, 800);
  }
  for (g = 100; g < 800; g += 100) {
    x.moveTo(0, g);
    x.lineTo(1200, g);
  }
  x.stroke();
  x.strokeStyle = "rgba(0,0,0,0.55)";
  x.lineWidth = 2;
  x.beginPath();
  x.moveTo(30, 700);
  x.lineTo(1170, 700);
  x.stroke();
  x.fillStyle = "#222";
  x.beginPath();
  x.arc(100, 700, 6, 0, Math.PI * 2);
  x.fill();
  x.beginPath();
  x.arc(1100, 700, 6, 0, Math.PI * 2);
  x.fill();
  x.strokeStyle = "#d32f2f";
  x.lineWidth = 3;
  x.beginPath();
  x.moveTo(488, 700);
  x.lineTo(512, 700);
  x.moveTo(500, 688);
  x.lineTo(500, 712);
  x.stroke();
  x.beginPath();
  x.arc(500, 700, 8, 0, Math.PI * 2);
  x.stroke();
  x.fillStyle = "#1f9d55";
  x.beginPath();
  x.arc(360, 50, 7, 0, Math.PI * 2);
  x.fill();
  x.fillStyle = "#ef7d1a";
  x.beginPath();
  x.arc(410, 60, 7, 0, Math.PI * 2);
  x.fill();
  x.fillStyle = "#0d9488"; // §13.1: head tube fixture dot (teal)
  x.beginPath();
  x.arc(880, 160, 7, 0, Math.PI * 2);
  x.fill();
  x.fillStyle = "#c026d3"; // §13.1: handlebar fixture dot (magenta)
  x.beginPath();
  x.arc(970, 90, 7, 0, Math.PI * 2);
  x.fill();
  x.fillStyle = "#666";
  x.font = "13px " + FONT;
  x.textAlign = "left";
  x.textBaseline = "alphabetic";
  x.fillText("rear axle (100, 700)", 80, 680);
  x.textAlign = "right";
  x.fillText("front axle (1100, 700)", 1125, 680);
  x.textAlign = "center";
  x.fillText("BB (500, 700)", 500, 735);
  x.fillText("wheelbase 1000 mm", 800, 690);
  x.textAlign = "left";
  x.fillText("saddle 80 mm point (360, 50)", 375, 55);
  x.fillStyle = "#b35c00";
  x.fillText("saddle tip (410, 60)", 422, 82);
  x.fillStyle = "#0d9488"; // §13.1: head tube fixture label
  x.fillText("head tube (880, 160)", 895, 185);
  x.fillStyle = "#c026d3"; // §13.1: handlebar fixture label
  x.fillText("handlebar (970, 90)", 855, 120);
  x.fillStyle = "#666";
  x.fillText("ground", 40, 692);
  return c;
}

const EXPECTED_ANGLE = 77.84505830277777;
const EXPECTED_DIAGONAL = 664.9060083951716;
const mark = (passed: boolean) => (passed ? "PASS" : "FAIL");

export function runDemo(store: AppStore): void {
  const snapshot = store.getSnapshot();
  if (
    snapshot.compare.active ||
    snapshot.editor.chartScene ||
    snapshot.chartForm.open
  )
    return;
  store.installBitmap(buildDemoCanvas(), null, "demo");
  store.update((draft) => {
    draft.editor.points = {
      rear: { x: 100, y: 700 },
      front: { x: 1100, y: 700 },
      bb: { x: 500, y: 700 },
      saddle: { x: 360, y: 50 },
      tip: { x: 410, y: 60 },
      headtube: { x: 880, y: 160 },
      bar: { x: 970, y: 90 },
      headbottom: null,
      seattop: null,
      toprear: null,
      topfront: null,
    };
    draft.editor.wheelbaseMm = 1000;
    draft.editor.wheelbaseRaw = "1000";
    draft.editor.scaleSource = "wheelbase";
    draft.editor.diagonalMm = null;
    draft.editor.diagonalRaw = "";
    draft.editor.selected = null;
    draft.menu.tool = false;
    draft.menu.point = null;
    draft.protractor.on = true;
    draft.protractor.theta = 77.845;
  }, true);

  const editor = store.getSnapshot().editor;
  const scene = {
    points: editor.points,
    wheelbaseMm: editor.wheelbaseMm,
    calibration: { source: editor.scaleSource, diagonalMm: editor.diagonalMm },
  };
  const result = currentResults(scene);
  const tip = tipResults(scene);
  const cross = crossCheckData({
    ...scene,
    calibration: { source: "diagonal", diagonalMm: 664.9 },
  });
  const lines = ["Demo check failed"];
  if (result) {
    lines[0] =
      "Demo check — eSTA " +
      result.e.toFixed(2) +
      "° vs expected 77.845° " +
      mark(Math.abs(result.e - EXPECTED_ANGLE) < 0.1);
    lines.push(
      "diagonal " +
        result.d.toFixed(1) +
        " vs 664.91 mm " +
        mark(Math.abs(result.d - EXPECTED_DIAGONAL) < 0.5),
    );
    lines.push(
      "diagonal mode @ 664.9 mm — wheelbase reads " +
        (cross ? cross.reads.toFixed(1) : "—") +
        " mm " +
        mark(!!cross && Math.abs(cross.reads - 1000) < 0.1),
    );
    lines.push(
      "tip setback " +
        (tip ? tip.setback.toFixed(1) : "—") +
        " / height " +
        (tip ? tip.dist.toFixed(1) : "—") +
        " mm " +
        mark(
          !!tip &&
            Math.abs(tip.setback - 90) < 0.1 &&
            Math.abs(tip.dist - 646.3) < 0.1,
        ),
    );
  }
  store.update((draft) => {
    draft.selfCheck = lines.join(" · ");
  });
  store.fitView();
  store.redraw();
}
