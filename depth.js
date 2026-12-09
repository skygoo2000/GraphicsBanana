// Nano Banana RGB path and meter conversion follow the Google Gemini Cookbook,
// Promptable_visual_perception.ipynb (Copyright 2026 Google LLC, Apache-2.0).
// This JavaScript implementation also supports uncalibrated grayscale depth.
const corners = [
  [0, 0, 0],
  [1, 0, 0],
  [1, 1, 0],
  [0, 1, 0],
  [0, 1, 1],
  [0, 0, 1],
  [1, 0, 1],
  [1, 1, 1],
];
const radius = 10 / 255;
const delta = (a, b) => a.map((v, i) => v - b[i]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const edges = corners.slice(0, -1).map((c, i) => ({
  c,
  dir: delta(corners[i + 1], c),
  lo: i ? radius : 0,
  hi: i === 6 ? 1 : 1 - radius,
}));
const arcs = corners.slice(1, -1).map((c, i) => {
  const a = edges[i].dir,
    b = edges[i + 1].dir;
  return {
    center: c.map((v, k) => v - radius * a[k] + radius * b[k]),
    u: b.map((v) => -v),
    v: a,
  };
});
export function metricDepth(r, g, b) {
  const p = [r / 255, g / 255, b / 255];
  let closest = Infinity,
    w = 0;
  for (let i = 0; i < 7; i++) {
    const { c, dir, lo, hi } = edges[i],
      q = delta(p, c);
    const t = Math.min(hi, Math.max(lo, dot(q, dir)));
    const dist = dot(q, q) - 2 * t * dot(q, dir) + t * t;
    if (dist < closest) {
      closest = dist;
      w = (i + t) / 7;
    }
  }
  for (let i = 0; i < 6; i++) {
    const { center, u, v } = arcs[i],
      q = delta(p, center),
      x = dot(q, u),
      y = dot(q, v);
    const angle = x > 0 && y > 0 ? Math.atan2(y, x) : x >= y ? 0 : Math.PI / 2;
    const co = Math.cos(angle),
      si = Math.sin(angle);
    const dist = dot(q, q) + radius * radius - 2 * radius * (x * co + y * si);
    if (dist < closest) {
      closest = dist;
      w = (i + 1 - radius + radius * (1 + si - co)) / 7;
    }
  }
  return Math.min(
    100,
    10 * (1 / Math.sqrt(1 - Math.min(1 - 2 ** -24, Math.max(0, w))) - 1),
  );
}

// Preserve linear 16-bit grayscale values before the display canvas quantizes them.
export async function readGray16(blob) {
  const header = new Uint8Array(await blob.slice(0, 33).arrayBuffer());
  if (
    header[0] !== 137 ||
    header[1] !== 80 ||
    header[24] !== 16 ||
    ![0, 4].includes(header[25])
  )
    return null;
  if (header[28] !== 0) throw Error("Save the 16-bit grayscale depth map as a non-interlaced PNG.");
  const bytes = new Uint8Array(await blob.arrayBuffer()),
    view = new DataView(bytes.buffer);
  const width = view.getUint32(16),
    height = view.getUint32(20),
    channels = header[25] === 4 ? 2 : 1;
  if (width * height > 70000000)
    throw Error("Resize the depth map to 70 megapixels or less.");
  const chunks = [];
  for (let i = 8; i + 12 <= bytes.length; ) {
    const len = view.getUint32(i);
    if (i + 12 + len > bytes.length) throw Error("The PNG file is incomplete.");
    if (
      bytes[i + 4] === 73 &&
      bytes[i + 5] === 68 &&
      bytes[i + 6] === 65 &&
      bytes[i + 7] === 84
    )
      chunks.push(bytes.subarray(i + 8, i + 8 + len));
    i += len + 12;
  }
  const stream = new Blob(chunks)
    .stream()
    .pipeThrough(new DecompressionStream("deflate"));
  const scan = new Uint8Array(await new Response(stream).arrayBuffer());
  const step = channels * 2,
    stride = width * step;
  if (scan.length !== (stride + 1) * height)
    throw Error("The depth map has an invalid data length.");
  for (let y = 0; y < height; y++) {
    const first = y * (stride + 1) + 1,
      filter = scan[first - 1];
    if (filter > 4) throw Error("The PNG contains an invalid row filter.");
    for (let x = 0; x < stride && filter !== 0; x++) {
      const i = first + x,
        a = x >= step ? scan[i - step] : 0,
        b = y ? scan[i - stride - 1] : 0,
        c = y && x >= step ? scan[i - stride - 1 - step] : 0;
      let f = a;
      if (filter === 2) f = b;
      if (filter === 3) f = (a + b) >> 1;
      if (filter === 4) {
        const p = a + b - c,
          pa = Math.abs(p - a),
          pb = Math.abs(p - b),
          pc = Math.abs(p - c);
        f = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      scan[i] = (scan[i] + f) & 255;
    }
  }
  return {
    sample(u, v) {
      const x = Math.min(width - 1, Math.floor(u * width)),
        y = Math.min(height - 1, Math.floor(v * height)),
        i = y * (stride + 1) + 1 + x * step;
      return channels === 2 && scan[i + 2] === 0 && scan[i + 3] === 0
        ? NaN
        : (scan[i] * 256 + scan[i + 1]) / 65535;
    },
  };
}

// Each vertex represents one depth texel. Decimation selects samples without averaging.
export function depthPoints(map, encoding, raw = false) {
  const sourceWidth = map.image.naturalWidth;
  const sourceHeight = map.image.naturalHeight;
  const scale = Math.min(
    1,
    Math.sqrt(1048576 / (sourceWidth * sourceHeight)),
    4096 / Math.max(sourceWidth, sourceHeight),
  );
  const width = Math.max(1, Math.floor(sourceWidth * scale));
  const height = Math.max(1, Math.floor(sourceHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(map.image, 0, 0, width, height);
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const vertices = new Float32Array(width * height * 3);
  const distances = raw ? null : new Float32Array(width * height);
  const decodedColors = new Map();
  let count = 0;

  for (let y = 0; y < height; y++) {
    const sourceY = Math.floor(((y + 0.5) * sourceHeight) / height);
    const v = (sourceY + 0.5) / sourceHeight;
    for (let x = 0; x < width; x++) {
      const j = (y * width + x) * 4;
      if (pixels[j + 3] < 4) continue;
      const sourceX = Math.floor(((x + 0.5) * sourceWidth) / width);
      const u = (sourceX + 0.5) / sourceWidth;
      let value;
      if (encoding === "metric") {
        const r = pixels[j],
          g = pixels[j + 1],
          b = pixels[j + 2];
        const key = (r << 16) | (g << 8) | b;
        if (!decodedColors.has(key))
          decodedColors.set(key, metricDepth(r, g, b));
        value = decodedColors.get(key);
      } else if (map.gray16) {
        value = map.gray16.sample(u, v);
      } else {
        value =
          (0.2126 * pixels[j] +
            0.7152 * pixels[j + 1] +
            0.0722 * pixels[j + 2]) /
          255;
      }
      if (!Number.isFinite(value)) continue;
      vertices[count * 3] = u;
      vertices[count * 3 + 1] = v;
      vertices[count * 3 + 2] = value;
      if (distances) distances[count] = value;
      count++;
    }
  }
  if (count === 0) throw Error("The depth map has no valid pixels.");
  if (raw) return vertices.subarray(0, count * 3);
  distances.subarray(0, count).sort();
  const median = encoding === "metric" ? distances[Math.floor(count / 2)] : (map.sharedCenter ?? distances[Math.floor(count / 2)]);
  const direction = encoding === "whiteNear" ? -1 : 1;
  for (let i = 2; i < count * 3; i += 3) {
    const depth = vertices[i];
    vertices[i] =
      encoding === "metric"
        ? Math.log(
            Math.max(
              0.06,
              Math.min(16, Math.max(0.02, depth) / Math.max(0.02, median)),
            ),
          )
        : (depth - median) * direction * 1.6;
  }
  return vertices.subarray(0, count * 3);
}
