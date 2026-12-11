import type { Calibration, HomographyCalibration, Point } from "./types";

export interface RectifyTransform {
  width: number;
  height: number;
  scale: number;
  dir: 1 | -1;
  ox: number;
  oy: number;
  rectToRaw: number[];
  rawToRect: number[];
  key: string;
}

function mul3x3(a: number[], b: number[]): number[] {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
    a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
    a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
    a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
    a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
    a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
    a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
    a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
    a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  ];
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

export function homographyKey(h: HomographyCalibration, imageSize: { width: number; height: number }): string {
  const nums = [
    imageSize.width, imageSize.height, h.cx, h.cy, h.W,
    h.forward.x, h.forward.y, h.up.x, h.up.y,
    ...h.invH,
  ];
  return nums.map((n) => n.toFixed(6)).join(",");
}

export function buildRectifyTransform(
  cal: Calibration | null,
  imageSize: { width: number; height: number } | null,
): RectifyTransform | null {
  if (!cal?.homography || !imageSize) return null;
  const { width: iw, height: ih } = imageSize;
  if (!(iw > 0 && ih > 0 && Number.isFinite(cal.pxPerMm) && cal.pxPerMm > 0)) return null;
  const h = cal.homography;
  const H = invert3x3(h.invH);
  if (!H) return null;

  const scale = cal.pxPerMm;
  const dir: 1 | -1 = h.forward.x < 0 ? -1 : 1;
  const midUx = dir * (h.W / 2) * scale;
  const maxHalf = Math.max(iw, ih) * 1.25;

  let minUx = Infinity, maxUx = -Infinity;
  let minUy = Infinity, maxUy = -Infinity;
  const addSample = (sx: number, sy: number) => {
    const dx = sx - h.cx, dy = sy - h.cy;
    const u = dx * h.forward.x + dy * h.forward.y;
    const v = dx * h.up.x + dy * h.up.y;
    const w = h.invH[6] * u + h.invH[7] * v + h.invH[8];
    if (!(w > 0.2)) return;
    const X = (h.invH[0] * u + h.invH[1] * v + h.invH[2]) / w;
    const Y = (h.invH[3] * u + h.invH[4] * v + h.invH[5]) / w;
    if (!Number.isFinite(X) || !Number.isFinite(Y)) return;
    const ux = Math.max(midUx - maxHalf, Math.min(midUx + maxHalf, dir * X * scale));
    const uy = Math.max(-maxHalf, Math.min(maxHalf, -Y * scale));
    if (ux < minUx) minUx = ux;
    if (ux > maxUx) maxUx = ux;
    if (uy < minUy) minUy = uy;
    if (uy > maxUy) maxUy = uy;
  };

  const steps = 24;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    addSample(t * iw, 0);
    addSample(t * iw, ih);
    addSample(0, t * ih);
    addSample(iw, t * ih);
  }
  if (!(maxUx > minUx + 1 && maxUy > minUy + 1)) {
    minUx = midUx - iw / 2; maxUx = midUx + iw / 2;
    minUy = -ih / 2; maxUy = ih / 2;
  }

  const ox = -minUx;
  const oy = -minUy;
  const width = Math.max(1, Math.round(maxUx - minUx));
  const height = Math.max(1, Math.round(maxUy - minUy));

  const B = [
    h.forward.x, h.up.x, h.cx,
    h.forward.y, h.up.y, h.cy,
    0, 0, 1,
  ];
  const worldToRaw = mul3x3(B, H);
  const rectToWorld = [
    dir / scale, 0, (-dir * ox) / scale,
    0, -1 / scale, oy / scale,
    0, 0, 1,
  ];
  let rectToRaw = mul3x3(worldToRaw, rectToWorld);
  const wOrigin = rectToRaw[6] * ox + rectToRaw[7] * oy + rectToRaw[8];
  if (wOrigin < 0) rectToRaw = rectToRaw.map((v) => -v);

  let rawToRect = invert3x3(rectToRaw);
  if (!rawToRect) return null;
  const rawOriginW = rectToRaw[6] * ox + rectToRaw[7] * oy + rectToRaw[8];
  if (!(rawOriginW > 1e-6)) return null;
  const rawOx = (rectToRaw[0] * ox + rectToRaw[1] * oy + rectToRaw[2]) / rawOriginW;
  const rawOy = (rectToRaw[3] * ox + rectToRaw[4] * oy + rectToRaw[5]) / rawOriginW;
  if (rawToRect[6] * rawOx + rawToRect[7] * rawOy + rawToRect[8] < 0) {
    rawToRect = rawToRect.map((v) => -v);
  }

  return {
    width,
    height,
    scale,
    dir,
    ox,
    oy,
    rectToRaw,
    rawToRect,
    key: homographyKey(h, imageSize),
  };
}

export function worldToRectified(X: number, Y: number, rect: RectifyTransform): Point {
  return {
    x: rect.ox + rect.dir * X * rect.scale,
    y: rect.oy - Y * rect.scale,
  };
}

export function rectifiedToWorld(p: Point, rect: RectifyTransform): { x: number; y: number } {
  return {
    x: (rect.dir * (p.x - rect.ox)) / rect.scale,
    y: (rect.oy - p.y) / rect.scale,
  };
}

export function rawToRectified(p: Point, rect: RectifyTransform): Point | null {
  const m = rect.rawToRect;
  const w = m[6] * p.x + m[7] * p.y + m[8];
  if (!(w > 1e-6)) return null;
  return {
    x: (m[0] * p.x + m[1] * p.y + m[2]) / w,
    y: (m[3] * p.x + m[4] * p.y + m[5]) / w,
  };
}

export function rectifiedToRaw(p: Point, rect: RectifyTransform): Point | null {
  const m = rect.rectToRaw;
  const w = m[6] * p.x + m[7] * p.y + m[8];
  if (!(w > 1e-6)) return null;
  return {
    x: (m[0] * p.x + m[1] * p.y + m[2]) / w,
    y: (m[3] * p.x + m[4] * p.y + m[5]) / w,
  };
}

export function warpRGBA(
  src: Uint8ClampedArray,
  sw: number,
  sh: number,
  dst: Uint8ClampedArray,
  dw: number,
  dh: number,
  rect: RectifyTransform,
  srcSize: { width: number; height: number },
): void {
  const sxD = rect.width / dw, syD = rect.height / dh;
  const d2r = [
    sxD, 0, 0.5 * sxD - 0.5,
    0, syD, 0.5 * syD - 0.5,
    0, 0, 1,
  ];
  const sxS = sw / srcSize.width, syS = sh / srcSize.height;
  const r2s = [
    sxS, 0, 0.5 * sxS - 0.5,
    0, syS, 0.5 * syS - 0.5,
    0, 0, 1,
  ];
  const M = mul3x3(r2s, mul3x3(rect.rectToRaw, d2r));
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = M;
  const maxX = sw - 1, maxY = sh - 1;
  const maxXBound = sw - 0.5, maxYBound = sh - 0.5;

  for (let y = 0; y < dh; y++) {
    let nx = m1 * y + m2;
    let ny = m4 * y + m5;
    let nw = m7 * y + m8;
    let outIdx = y * dw * 4;
    for (let x = 0; x < dw; x++, outIdx += 4) {
      if (nw > 1e-6) {
        const invW = 1 / nw;
        let sx = nx * invW;
        let sy = ny * invW;
        if (sx >= -0.5 && sy >= -0.5 && sx <= maxXBound && sy <= maxYBound) {
          if (sx < 0) sx = 0;
          else if (sx > maxX) sx = maxX;
          if (sy < 0) sy = 0;
          else if (sy > maxY) sy = maxY;
          const x0 = sx | 0;
          const y0 = sy | 0;
          const x1 = x0 < maxX ? x0 + 1 : x0;
          const y1 = y0 < maxY ? y0 + 1 : y0;
          const fx = sx - x0;
          const fy = sy - y0;
          const w00 = (1 - fx) * (1 - fy);
          const w10 = fx * (1 - fy);
          const w01 = (1 - fx) * fy;
          const w11 = fx * fy;
          const i00 = (y0 * sw + x0) * 4;
          const i10 = (y0 * sw + x1) * 4;
          const i01 = (y1 * sw + x0) * 4;
          const i11 = (y1 * sw + x1) * 4;
          dst[outIdx] = src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11;
          dst[outIdx + 1] = src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11;
          dst[outIdx + 2] = src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11;
          dst[outIdx + 3] = src[i00 + 3] * w00 + src[i10 + 3] * w10 + src[i01 + 3] * w01 + src[i11 + 3] * w11;
        }
      }
      nx += m0;
      ny += m3;
      nw += m6;
    }
  }
}
