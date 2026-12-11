import type { HomographyCalibration, Point } from "./types";

const DEG = 180 / Math.PI;

function invert3x3(m: number[]): number[] | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const D = -(b * i - c * h), E = a * i - c * g, F = -(a * h - b * g);
  const G = b * f - c * e, H = -(a * f - c * d), I = a * e - b * d;
  const det = a * A + b * B + c * C;
  if (!(Math.abs(det) > 1e-12)) return null;
  const inv = 1 / det;
  return [A * inv, D * inv, G * inv, B * inv, E * inv, H * inv, C * inv, F * inv, I * inv];
}

function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (!(Math.abs(M[pivot][col]) > 1e-14)) return null;
    if (pivot !== col) [M[col], M[pivot]] = [M[pivot], M[col]];
    const diag = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let j = col; j <= n; j++) M[r][j] -= factor * M[col][j];
    }
  }
  return M.map((row) => row[n]);
}

function buildH(p: number[]): number[] {
  // p = [u0, v0, s, W, alpha, psi, phi, kappa]
  const [u0, v0, s, , alpha, psi, phi, kappa] = p;
  const ca = Math.cos(alpha), sa = Math.sin(alpha);
  const cy = Math.cos(psi), sy = Math.sin(psi);
  const cp = Math.cos(phi), sp = Math.sin(phi);
  // R = Rz(alpha) * Rx(phi) * Ry(psi)
  // Ry(psi): col1 = [cy, 0, -sy], col2 = [0, 1, 0]
  // Rx(phi) * Ry(psi):
  //   col1 = [cy, sp*sy, -cp*sy]
  //   col2 = [0,  cp,     sp   ]
  // Rz(alpha) * (Rx(phi) * Ry(psi)):
  const r11 = ca * cy - sa * sp * sy;
  const r21 = sa * cy + ca * sp * sy;
  const r31 = -cp * sy;
  const r12 = -sa * cp;
  const r22 = ca * cp;
  const r32 = sp;
  const sk = s * kappa;
  return [
    s * r11, s * r12, u0,
    s * r21, s * r22, v0,
    sk * r31, sk * r32, 1,
  ];
}

export function fitDualWheelHomography(
  rearPts: Point[],
  frontPts: Point[],
  rearCenter: Point,
  frontCenter: Point,
  rearRadiusPx: number,
  frontRadiusPx: number,
  diamMm: number,
  forward: Point,
  up: Point,
): HomographyCalibration | null {
  if (rearPts.length < 5 || frontPts.length < 5 || !(diamMm > 0)) return null;
  const Rmm = diamMm / 2;
  const cx = (rearCenter.x + frontCenter.x) / 2;
  const cy = (rearCenter.y + frontCenter.y) / 2;
  const toUV = (pt: Point): [number, number] => {
    const dx = pt.x - cx, dy = pt.y - cy;
    return [dx * forward.x + dy * forward.y, dx * up.x + dy * up.y];
  };
  const rUV = rearPts.map(toUV);
  const fUV = frontPts.map(toUV);
  const [ru0, rv0] = toUV(rearCenter);
  const [fu0, fv0] = toUV(frontCenter);
  const axlePx = Math.hypot(fu0 - ru0, fv0 - rv0);
  if (!(axlePx > 1)) return null;

  const s0 = (rearRadiusPx + frontRadiusPx) / diamMm;
  const W0 = axlePx / s0;
  const kappa0 = 1 / Math.max(axlePx * 1.5, rearRadiusPx * 4);
  // p = [u0, v0, s, W, alpha, psi, phi, kappa]
  let params = [ru0, rv0, s0, W0, 0, 0, 0, kappa0];

  const nRim = rUV.length + fUV.length;
  const evalResiduals = (p: number[]): number[] | null => {
    const [, , s, W, , psi, phi, kappa] = p;
    if (!(s > 1e-6 && W > 10 && kappa >= 0 && kappa < 0.05 && Math.abs(psi) < 1.1 && Math.abs(phi) < 1.1)) return null;
    const invH = invert3x3(buildH(p));
    if (!invH) return null;
    const res = new Array<number>(nRim + 3);
    let idx = 0;
    for (let i = 0; i < rUV.length; i++) {
      const [u, v] = rUV[i];
      const w = invH[6] * u + invH[7] * v + invH[8];
      if (!(w > 1e-6)) return null;
      const X = (invH[0] * u + invH[1] * v + invH[2]) / w;
      const Y = (invH[3] * u + invH[4] * v + invH[5]) / w;
      res[idx++] = (Math.hypot(X, Y) - Rmm) * s;
    }
    for (let i = 0; i < fUV.length; i++) {
      const [u, v] = fUV[i];
      const w = invH[6] * u + invH[7] * v + invH[8];
      if (!(w > 1e-6)) return null;
      const X = (invH[0] * u + invH[1] * v + invH[2]) / w;
      const Y = (invH[3] * u + invH[4] * v + invH[5]) / w;
      res[idx++] = (Math.hypot(X - W, Y) - Rmm) * s;
    }
    // Gentle regularization so 0-tilt scenes stay well-conditioned
    res[idx++] = psi * 1e-2;
    res[idx++] = phi * 1e-2;
    res[idx++] = (kappa - kappa0) * axlePx * 1e-2;
    return res;
  };

  let r = evalResiduals(params);
  if (!r) return null;
  let cost = r.reduce((acc, v) => acc + v * v, 0);
  let lambda = 1e-2;
  const eps = [1e-3, 1e-3, 1e-5, 1e-2, 1e-5, 1e-5, 1e-5, 1e-7];

  for (let iter = 0; iter < 50; iter++) {
    const m = r.length, n = params.length;
    const JtJ = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    const Jtr = new Array<number>(n).fill(0);
    let ok = true;
    for (let j = 0; j < n; j++) {
      const p2 = params.slice();
      p2[j] += eps[j];
      const r2 = evalResiduals(p2);
      if (!r2) { ok = false; break; }
      const col = new Array<number>(m);
      for (let i = 0; i < m; i++) {
        col[i] = (r2[i] - r[i]) / eps[j];
        Jtr[j] -= col[i] * r[i];
      }
      for (let k = 0; k <= j; k++) {
        // Recompute or store? Store columns for speed
      }
      // Actually store J columns
      (JtJ as unknown as { _cols?: number[][] })._cols ??= [];
      (JtJ as unknown as { _cols: number[][] })._cols[j] = col;
    }
    if (!ok) break;
    const cols = (JtJ as unknown as { _cols: number[][] })._cols;
    for (let j = 0; j < n; j++) {
      for (let k = 0; k <= j; k++) {
        let sum = 0;
        for (let i = 0; i < m; i++) sum += cols[j][i] * cols[k][i];
        JtJ[j][k] = sum;
        JtJ[k][j] = sum;
      }
      JtJ[j][j] += lambda * (JtJ[j][j] + 1e-6);
    }
    const delta = solveLinear(JtJ, Jtr);
    if (!delta) { lambda *= 10; continue; }
    const cand = params.map((v, j) => v + delta[j]);
    const rCand = evalResiduals(cand);
    if (rCand) {
      const costCand = rCand.reduce((acc, v) => acc + v * v, 0);
      if (costCand < cost) {
        const rel = (cost - costCand) / (cost + 1e-12);
        params = cand; r = rCand; cost = costCand;
        lambda = Math.max(1e-6, lambda * 0.3);
        if (rel < 1e-9) break;
        continue;
      }
    }
    lambda *= 10;
    if (lambda > 1e8) break;
  }

  const invH = invert3x3(buildH(params));
  if (!invH) return null;
  let rimSq = 0;
  for (let i = 0; i < nRim; i++) rimSq += r[i] * r[i];
  const rmsPx = Math.sqrt(rimSq / nRim);
  if (!Number.isFinite(rmsPx)) return null;
  const [, , s, W, alpha, psi, phi, kappa] = params;
  const ca = Math.cos(alpha), sa = Math.sin(alpha);
  const cy2 = Math.cos(psi), sy2 = Math.sin(psi);
  const cp2 = Math.cos(phi), sp2 = Math.sin(phi);
  const r13 = ca * sy2 + sa * sp2 * cy2;
  const r23 = sa * sy2 - ca * sp2 * cy2;
  const r33 = cp2 * cy2;
  const h3: [number, number, number] = [s * r13, s * r23, s * kappa * r33];
  return {
    invH,
    h3,
    W,
    cx,
    cy,
    yawDeg: psi * DEG,
    pitchDeg: phi * DEG,
    rmsPx,
  };
}
