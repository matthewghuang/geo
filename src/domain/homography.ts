import { focalLengthPxFrom35mm } from "./exif";
import type { HomographyCalibration, Point } from "./types";

const DEG = 180 / Math.PI;
export const MIN_HOMOGRAPHY_SPREAD_DEG = 150;

export interface HomographyOptions {
  imageSize?: { width: number; height: number } | null;
  focalLength35mm?: number | null;
}

export function rimAngularSpreadDeg(points: Point[], center: Point): number {
  if (points.length < 2) return 0;
  const angles = points
    .map((p) => Math.atan2(p.y - center.y, p.x - center.x))
    .sort((a, b) => a - b);
  let maxGap = 0;
  for (let i = 1; i < angles.length; i++) {
    const gap = angles[i] - angles[i - 1];
    if (gap > maxGap) maxGap = gap;
  }
  const wrapGap = 2 * Math.PI - (angles[angles.length - 1] - angles[0]);
  if (wrapGap > maxGap) maxGap = wrapGap;
  return Math.max(0, (2 * Math.PI - maxGap) * DEG);
}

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
  // p = [u0, v0, s, W, alpha, psi, phi, logK]
  const [u0, v0, s, , alpha, psi, phi, logK] = p;
  const kappa = Math.exp(logK);
  const ca = Math.cos(alpha), sa = Math.sin(alpha);
  const cy = Math.cos(psi), sy = Math.sin(psi);
  const cp = Math.cos(phi), sp = Math.sin(phi);
  // R = Rz(alpha) * Rx(phi) * Ry(psi)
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
  options?: HomographyOptions,
): HomographyCalibration | null {
  if (rearPts.length < 5 || frontPts.length < 5 || !(diamMm > 0)) return null;
  if (
    rimAngularSpreadDeg(rearPts, rearCenter) < MIN_HOMOGRAPHY_SPREAD_DEG ||
    rimAngularSpreadDeg(frontPts, frontCenter) < MIN_HOMOGRAPHY_SPREAD_DEG
  ) {
    return null;
  }
  const dxAxle = frontCenter.x - rearCenter.x;
  const dyAxle = frontCenter.y - rearCenter.y;
  const axlePx = Math.hypot(dxAxle, dyAxle);
  if (!(axlePx > 1)) return null;
  // Derive basis strictly from calibrated rim centers so dragging axle markers never perturbs the fit.
  const forward: Point = { x: dxAxle / axlePx, y: dyAxle / axlePx };
  const rawUp: Point = { x: forward.y, y: -forward.x };
  const up: Point = rawUp.y > 0 ? { x: -rawUp.x, y: -rawUp.y } : rawUp;

  const Rmm = diamMm / 2;
  const imgSize = options?.imageSize && options.imageSize.width > 0 && options.imageSize.height > 0
    ? options.imageSize : null;
  // Center (u, v) at the axle midpoint rather than (imageWidth/2, imageHeight/2) so cropped photos
  // or bikes framed in the lower third do not inject unverified v0/f vertical drop into Z-parallax.
  const cx = (rearCenter.x + frontCenter.x) / 2;
  const cy = (rearCenter.y + frontCenter.y) / 2;
  const toUV = (pt: Point): [number, number] => {
    const dx = pt.x - cx, dy = pt.y - cy;
    return [dx * forward.x + dy * forward.y, dx * up.x + dy * up.y];
  };
  const rUV = rearPts.map(toUV);
  const fUV = frontPts.map(toUV);
  const [ru0, rv0] = toUV(rearCenter);

  const sRear = (rearRadiusPx * 2) / diamMm;
  const sFront = (frontRadiusPx * 2) / diamMm;
  const s0 = (sRear + sFront) / 2;
  const W0 = axlePx / s0;
  const avgR = (rearRadiusPx + frontRadiusPx) / 2;
  const refDiag = imgSize
    ? Math.hypot(imgSize.width, imgSize.height)
    : Math.max(axlePx * 2.2, Math.max(rearRadiusPx, frontRadiusPx) * 6);
  const hasExif = !!(imgSize && options?.focalLength35mm && options.focalLength35mm >= 8 && options.focalLength35mm <= 2000);
  const f0 = hasExif ? focalLengthPxFrom35mm(options!.focalLength35mm!, imgSize!) : refDiag * 0.85;
  const logK0 = Math.log(1 / f0);
  const minF = hasExif ? Math.min(refDiag * 0.45, f0 * 0.7) : refDiag * 0.45;
  const logKMin = Math.log(1 / (refDiag * 15));
  const logKMax = Math.log(1 / minF);
  const sinPsi0 = Math.max(-0.55, Math.min(0.55, (1 - sRear / sFront) / (axlePx / f0)));
  const psi0 = Math.asin(sinPsi0);
  // Scale regularization with pixel radius so high-res photos do not let click noise collapse focal length.
  const wK = (hasExif ? 0.05 : 0.015) * avgR;
  const wAng = 0.001 * avgR;
  let params = [ru0, rv0, s0, W0, 0, psi0, 0, logK0];

  const nRim = rUV.length + fUV.length;
  const evalResiduals = (p: number[]): number[] | null => {
    const [, , s, W, , psi, phi, logK] = p;
    if (!(
      s > 1e-6 &&
      W > 10 &&
      logK >= logKMin &&
      logK <= logKMax &&
      Math.abs(psi) < 1.1 &&
      Math.abs(phi) < 1.1
    )) return null;
    const H = buildH(p);
    const invH = invert3x3(H);
    if (!invH) return null;
    const res = new Array<number>(nRim * 2 + 3);
    let idx = 0;
    const addWheel = (pts: [number, number][], cxW: number): boolean => {
      for (let i = 0; i < pts.length; i++) {
        const [u, v] = pts[i];
        const w = invH[6] * u + invH[7] * v + invH[8];
        if (!(w > 1e-6)) return false;
        const X = (invH[0] * u + invH[1] * v + invH[2]) / w;
        const Y = (invH[3] * u + invH[4] * v + invH[5]) / w;
        const dx = X - cxW, r = Math.hypot(dx, Y);
        if (!(r > 1e-6)) return false;
        const Xt = cxW + (Rmm * dx) / r;
        const Yt = (Rmm * Y) / r;
        const wp = H[6] * Xt + H[7] * Yt + H[8];
        if (!(wp > 1e-6)) return false;
        res[idx++] = u - (H[0] * Xt + H[1] * Yt + H[2]) / wp;
        res[idx++] = v - (H[3] * Xt + H[4] * Yt + H[5]) / wp;
      }
      return true;
    };
    if (!addWheel(rUV, 0) || !addWheel(fUV, W)) return null;
    // Regularization for 0-tilt conditioning and focal length prior
    res[idx++] = psi * wAng;
    res[idx++] = phi * wAng;
    res[idx++] = (logK - logK0) * wK;
    return res;
  };

  let r = evalResiduals(params);
  if (!r) return null;
  let cost = r.reduce((acc, v) => acc + v * v, 0);
  let lambda = 1e-2;
  const eps = [1e-3, 1e-3, 1e-5, 1e-2, 1e-5, 1e-5, 1e-5, 1e-5];

  for (let iter = 0; iter < 60; iter++) {
    const m = r.length, n = params.length;
    const cols: number[][] = new Array(n);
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
      cols[j] = col;
    }
    if (!ok) break;
    const JtJ = Array.from({ length: n }, () => new Array<number>(n).fill(0));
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
        if (rel < 1e-10) break;
        continue;
      }
    }
    lambda *= 10;
    if (lambda > 1e8) break;
  }

  const invH = invert3x3(buildH(params));
  if (!invH) return null;
  let rimSq = 0;
  for (let i = 0; i < nRim * 2; i++) rimSq += r[i] * r[i];
  const rmsPx = Math.sqrt(rimSq / nRim);
  if (!Number.isFinite(rmsPx)) return null;
  const [, , s, W, alpha, psi, phi, logK] = params;
  const kappa = Math.exp(logK);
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
    forward,
    up,
    yawDeg: psi * DEG,
    pitchDeg: phi * DEG,
    rmsPx,
  };
}
