const FULL_FRAME_DIAG_MM = Math.hypot(36, 24);
const TAG_EXIF_IFD = 0x8769;
const TAG_FOCAL_LENGTH_35MM = 0xa405;

export function focalLengthPxFrom35mm(
  focal35mm: number,
  imageSize: { width: number; height: number },
): number {
  return (focal35mm / FULL_FRAME_DIAG_MM) * Math.hypot(imageSize.width, imageSize.height);
}

function readTiffFocal35mm(view: DataView, tiffStart: number, tiffLen: number): number | null {
  if (tiffLen < 8 || tiffStart < 0 || tiffStart + tiffLen > view.byteLength) return null;
  const b0 = view.getUint8(tiffStart);
  const b1 = view.getUint8(tiffStart + 1);
  let little: boolean;
  if (b0 === 0x49 && b1 === 0x49) little = true; // "II"
  else if (b0 === 0x4d && b1 === 0x4d) little = false; // "MM"
  else return null;
  if (view.getUint16(tiffStart + 2, little) !== 42) return null;
  const ifd0Offset = view.getUint32(tiffStart + 4, little);
  const readIfd = (relOffset: number): { exifOffset: number | null; focal35: number | null } => {
    const abs = tiffStart + relOffset;
    if (relOffset < 8 || abs + 2 > tiffStart + tiffLen) return { exifOffset: null, focal35: null };
    const count = view.getUint16(abs, little);
    let exifOffset: number | null = null;
    let focal35: number | null = null;
    for (let i = 0; i < count; i++) {
      const entry = abs + 2 + i * 12;
      if (entry + 12 > tiffStart + tiffLen) break;
      const tag = view.getUint16(entry, little);
      const type = view.getUint16(entry + 2, little);
      const num = view.getUint32(entry + 4, little);
      if (tag === TAG_EXIF_IFD && type === 4 && num === 1) {
        exifOffset = view.getUint32(entry + 8, little);
      } else if (tag === TAG_FOCAL_LENGTH_35MM && type === 3 && num === 1) {
        const val = view.getUint16(entry + 8, little);
        if (val >= 8 && val <= 2000) focal35 = val;
      }
    }
    return { exifOffset, focal35 };
  };
  const ifd0 = readIfd(ifd0Offset);
  if (ifd0.focal35 != null) return ifd0.focal35;
  if (ifd0.exifOffset != null) return readIfd(ifd0.exifOffset).focal35;
  return null;
}

export function readExifFocalLength35mm(buffer: ArrayBuffer): number | null {
  if (buffer.byteLength < 12) return null;
  const view = new DataView(buffer);
  // JPEG SOI: 0xFFD8
  if (view.getUint16(0, false) === 0xffd8) {
    let offset = 2;
    while (offset + 4 <= view.byteLength) {
      if (view.getUint8(offset) !== 0xff) break;
      while (offset < view.byteLength && view.getUint8(offset) === 0xff) offset++;
      if (offset >= view.byteLength) break;
      const marker = view.getUint8(offset++);
      if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > view.byteLength) break;
      const segLen = view.getUint16(offset, false);
      if (segLen < 2 || offset + segLen > view.byteLength) break;
      // APP1 Exif\0\0
      if (
        marker === 0xe1 &&
        segLen >= 16 &&
        view.getUint32(offset + 2, false) === 0x45786966 &&
        view.getUint16(offset + 6, false) === 0x0000
      ) {
        const val = readTiffFocal35mm(view, offset + 8, segLen - 8);
        if (val != null) return val;
      }
      offset += segLen;
    }
    return null;
  }
  // WebP: "RIFF" <size> "WEBP"
  if (
    view.getUint32(0, false) === 0x52494646 &&
    view.getUint32(8, false) === 0x57454250
  ) {
    let offset = 12;
    while (offset + 8 <= view.byteLength) {
      const fourcc = view.getUint32(offset, false);
      const size = view.getUint32(offset + 4, true);
      const dataStart = offset + 8;
      if (dataStart + size > view.byteLength) break;
      if (fourcc === 0x45584946 && size >= 8) { // "EXIF"
        const hasPrefix =
          size >= 14 &&
          view.getUint32(dataStart, false) === 0x45786966 &&
          view.getUint16(dataStart + 4, false) === 0x0000;
        const val = readTiffFocal35mm(view, hasPrefix ? dataStart + 6 : dataStart, hasPrefix ? size - 6 : size);
        if (val != null) return val;
      }
      offset = dataStart + size + (size & 1);
    }
  }
  return null;
}
