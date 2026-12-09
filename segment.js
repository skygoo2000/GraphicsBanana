// Each bit describes one RGB channel of an instance-label cube corner.
const instances = [
  [0, "black"], [1, "red"], [2, "green"], [4, "blue"],
  [3, "yellow"], [5, "magenta"], [6, "cyan"], [7, "white"],
];
const kinds = { color: "Color", map: "Depth", normal: "Normals", gloss: "Gloss" };

function checkAlignment(color, asset) {
  if (!asset?.image || !(asset.width > 0 && asset.height > 0))
    throw Error("A valid image is required for each layer.");
  if (Math.abs(asset.width * color.height / (asset.height * color.width) - 1) > 0.01)
    throw Error("The segmentation, color image and maps must have the same aspect ratio.");
}

function canvasAt(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function labelsFrom(pixels) {
  const length = pixels.length / 4;
  const confident = new Uint32Array(8);
  const minimum = Math.max(length < 32 ? 1 : 2, Math.min(64, Math.ceil(length / 40000)));
  const labels = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    const j = i * 4;
    if (pixels[j + 3] < 16) continue;
    const r = pixels[j], g = pixels[j + 1], b = pixels[j + 2];
    const id = (r >= 128 ? 1 : 0) | (g >= 128 ? 2 : 0) | (b >= 128 ? 4 : 0);
    labels[i] = id;
    if (Math.max(Math.min(r, 255 - r), Math.min(g, 255 - g), Math.min(b, 255 - b)) < 72)
      confident[id]++;
  }
  // Colors occurring only in blends on compressed borders are not extra objects.
  const active = instances.map(([id]) => id).filter(id => !id || confident[id] >= minimum);
  for (let i = 0; i < length; i++) {
    if (!labels[i] || confident[labels[i]] >= minimum) continue;
    const j = i * 4;
    let distance = Infinity;
    for (const id of active) {
      const dr = pixels[j] - (id & 1 ? 255 : 0);
      const dg = pixels[j + 1] - (id & 2 ? 255 : 0);
      const db = pixels[j + 2] - (id & 4 ? 255 : 0);
      const d = dr * dr + dg * dg + db * db;
      if (d < distance) { distance = d; labels[i] = id; }
    }
  }
  return labels;
}

// Replace tiny connected islands with the most common neighboring label. The
// high bit marks visited pixels, so this needs only one temporary index buffer.
function cleanIslands(labels, width) {
  const minimum = Math.max(labels.length < 32 ? 1 : 2, Math.min(24, Math.ceil(labels.length / 100000)));
  if (minimum === 1) return;
  const queue = new Uint32Array(labels.length);
  const neighbors = new Uint32Array(8);
  for (let start = 0; start < labels.length; start++) {
    if (labels[start] & 128) continue;
    const id = labels[start];
    let count = 1;
    labels[start] |= 128;
    queue[0] = start;
    neighbors.fill(0);
    function visit(index) {
      const value = labels[index];
      if (value === id) {
        labels[index] |= 128;
        queue[count++] = index;
      } else if ((value & 7) !== id) neighbors[value & 7]++;
    }
    for (let p = 0; p < count; p++) {
      const index = queue[p], x = index % width;
      if (x > 0) visit(index - 1);
      if (x + 1 < width) visit(index + 1);
      if (index >= width) visit(index - width);
      if (index + width < labels.length) visit(index + width);
    }
    if (count >= minimum) continue;
    let replacement = 0;
    for (let n = 1; n < 8; n++)
      if (neighbors[n] > neighbors[replacement]) replacement = n;
    for (let p = 0; p < count; p++) labels[queue[p]] = replacement | 128;
  }
  for (let i = 0; i < labels.length; i++) labels[i] &= 7;
}

function hasVisiblePixels(ctx, width, height, minAlpha) {
  for (let y = 0; y < height; y += 64) {
    const pixels = ctx.getImageData(0, y, width, Math.min(64, height - y)).data;
    for (let j = 3; j < pixels.length; j += 4) if (pixels[j] >= minAlpha) return true;
  }
  return false;
}

function isBlackBackground(pixels) {
  let visible = false;
  for (let j = 0; j < pixels.length; j += 4) {
    if (!pixels[j + 3]) continue;
    visible = true;
    if (Math.max(pixels[j], pixels[j + 1], pixels[j + 2]) > 40) return false;
  }
  if (!visible) throw Error("The color image and segmentation have no visible pixels in common.");
  return true;
}

async function maskedAsset(canvas, preview, scale, mask, color, source, kind, label) {
  const { width, height } = source;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(source.image, 0, 0, width, height);
  ctx.globalCompositeOperation = "destination-in";
  if (kind !== "color") ctx.drawImage(color.image, 0, 0, width, height);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(mask, 0, 0, width, height);
  if (kind === "map" && !hasVisiblePixels(ctx, width, height, 4)) return null;
  if (kind === "color" && !hasVisiblePixels(ctx, width, height, 1)) return null;
  const blob = await new Promise((resolve, reject) =>
    canvas.toBlob(value => value ? resolve(value) : reject(Error("Could not export the layer image.")), "image/png"),
  );
  const file = URL.createObjectURL(blob);
  try {
    const image = new Image();
    let thumb = file;
    if (scale < 1) {
      preview.width = Math.max(1, Math.round(scale * width));
      preview.height = Math.max(1, Math.round(scale * height));
      const ctx = preview.getContext("2d");
      ctx.imageSmoothingEnabled = kind === "color";
      ctx.drawImage(canvas, 0, 0, preview.width, preview.height);
      // The small data URL is released with its asset; file is the sole owned blob URL.
      thumb = preview.toDataURL("image/png");
    }
    image.src = thumb;
    await image.decode();
    const name = kind === "color" ? label : label + "-" + kinds[kind];
    return {
      image, width, height, thumb, file, owned: true, name,
      filename: color.name + "-" + name + ".png",
      gray16: kind === "map" ? source.gray16 : undefined,
    };
  } catch (error) {
    URL.revokeObjectURL(file);
    throw error;
  }
}

export async function splitObjects(color, seg, maps = {}) {
  const sources = { color, map: maps.map, normal: maps.normal, gloss: maps.gloss };
  checkAlignment(color, seg);
  for (const source of Object.values(sources)) if (source) checkAlignment(color, source);
  const mask = canvasAt(seg.width, seg.height);
  const output = canvasAt(1, 1);
  const preview = canvasAt(1, 1);
  const result = [];
  try {
    const ctx = mask.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(seg.image, 0, 0, mask.width, mask.height);
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(color.image, 0, 0, mask.width, mask.height);
    const raster = ctx.getImageData(0, 0, mask.width, mask.height);
    const labels = labelsFrom(raster.data);
    cleanIslands(labels, mask.width);
    const used = new Uint8Array(8);
    for (let i = 0; i < labels.length; i++) used[labels[i]] = 1;
    if (!used.subarray(1).some(Boolean) && !isBlackBackground(raster.data))
      throw Error("No objects were detected. Use a different solid color for each object and black for the background.");
    // Keep full-frame PNG downloads while bounding total decoded preview memory.
    const usedCount = used.reduce((a, b) => a + b, 0);
    const perLayer = Object.values(sources).reduce((sum, s) => sum + (s ? s.width * s.height : 0), 0);
    const scale = Math.min(1, Math.sqrt(12000000 / (usedCount * perLayer)));
    let objectIndex = 0;
    for (const [id, maskColor] of instances) {
      if (!used[id]) continue;
      const label = id ? `Object ${objectIndex + 1} (${maskColor} mask)` : "Background";
      for (let i = 0; i < labels.length; i++) raster.data[i * 4 + 3] = labels[i] === id ? 255 : 0;
      ctx.putImageData(raster, 0, 0);
      const layer = { maskColor, color: null, map: null, normal: null, gloss: null };
      result.push(layer);
      for (const [kind, source] of Object.entries(sources)) {
        if (source) layer[kind] = await maskedAsset(output, preview, scale, mask, color, source, kind, label);
        if (kind === "color" && !layer.color) {
          result.pop();
          break;
        }
      }
      if (id && layer.color) objectIndex++;
    }
    if (!result.length) throw Error("The color image has no visible pixels.");
    return result;
  } catch (error) {
    for (const layer of result)
      for (const kind of Object.keys(kinds)) if (layer[kind]) URL.revokeObjectURL(layer[kind].file);
    throw error;
  } finally {
    mask.width = output.width = preview.width = 1;
    mask.height = output.height = preview.height = 1;
  }
}
