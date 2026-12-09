const FULL_FRAME_DIAGONAL = Math.hypot(36, 24);
const DEFAULT_HALF_HEIGHT = 0.45;

// EXIF offsets are relative to the TIFF header after the six-byte "Exif\0\0" prefix.
function focalLength35mm(segment) {
  if (segment.byteLength < 14) return null;
  const prefix = new DataView(segment);
  if (prefix.getUint32(0) !== 0x45786966 || prefix.getUint16(4) !== 0) return null;
  const tiff = new DataView(segment, 6);
  const byteOrder = tiff.getUint16(0);
  const little = byteOrder === 0x4949;
  if ((!little && byteOrder !== 0x4d4d) || tiff.getUint16(2, little) !== 42) return null;

  function findTag(directory, tag, type) {
    if (directory < 8 || directory + 2 > tiff.byteLength) return null;
    const count = tiff.getUint16(directory, little);
    if (directory + 2 + count * 12 > tiff.byteLength) return null;
    for (let i = 0; i < count; i++) {
      const entry = directory + 2 + i * 12;
      if (tiff.getUint16(entry, little) !== tag || tiff.getUint16(entry + 2, little) !== type ||
          tiff.getUint32(entry + 4, little) !== 1) continue;
      return type === 3 ? tiff.getUint16(entry + 8, little) : tiff.getUint32(entry + 8, little);
    }
    return null;
  }

  const firstDirectory = tiff.getUint32(4, little);
  const exifDirectory = findTag(firstDirectory, 0x8769, 4);
  return exifDirectory === null ? null : findTag(exifDirectory, 0xa405, 3);
}

async function jpegFocalLength(blob) {
  if (!blob || blob.size < 6) return null;
  let header = new DataView(await blob.slice(0, 4096).arrayBuffer());
  if (header.getUint16(0) !== 0xffd8) return null;
  let base = 0;
  let offset = 2;
  while (offset + 4 <= blob.size) {
    if (offset + 4 > base + header.byteLength) {
      base = offset;
      header = new DataView(await blob.slice(base, base + 4096).arrayBuffer());
    }
    const local = offset - base;
    if (header.getUint8(local) !== 0xff) return null;
    const marker = header.getUint8(local + 1);
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0xff) {
      offset++;
      continue;
    }
    const length = header.getUint16(local + 2);
    const end = offset + 2 + length;
    if (length < 2 || end > blob.size) return null;
    if (marker === 0xe1) {
      const focal = focalLength35mm(await blob.slice(offset + 4, end).arrayBuffer());
      if (focal > 0) return focal;
    }
    offset = end;
  }
  return null;
}

// width and height are the displayed image dimensions after EXIF orientation is applied.
export async function photoFrame(blob, width, height) {
  let halfHeight = DEFAULT_HALF_HEIGHT;
  if (Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0) {
    const focal = await jpegFocalLength(blob).catch(() => null);
    if (focal) halfHeight = (FULL_FRAME_DIAGONAL / (2 * focal)) * (height / Math.hypot(width, height));
  }
  return { width, height, halfHeight };
}
