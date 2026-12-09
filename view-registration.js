// Camera axes in world space, in WebGL column-major order. A captured image
// looks along local -Z. Depth throughout this module is positive camera Z.
export function capturePose(camera, halfHeight, aspect) {
  const cy = Math.cos(camera.yaw), sy = Math.sin(camera.yaw);
  const cp = Math.cos(camera.pitch), sp = Math.sin(camera.pitch);
  const basis = [cy, 0, -sy, -sy * sp, cp, -cy * sp, sy * cp, sp, cy * cp];
  const eye = [camera.x + camera.focus * sy * cp, camera.y + camera.focus * sp,
    camera.focus * (cy * cp - 1)];
  return {camera: {...camera}, basis, eye, halfHeight, aspect};
}

function quantile(values, fraction) {
  values.sort((a, b) => a - b);
  return values[Math.floor((values.length - 1) * fraction)];
}

function fitLine(samples) {
  // Balance the common shades of a dominant background against smaller surfaces.
  const bins = new Uint32Array(32);
  for (const sample of samples) bins[Math.min(31, Math.floor(sample.x * 32))]++;
  for (const s of samples) s.weight = 1 / Math.sqrt(bins[Math.min(31, Math.floor(s.x * 32))]);
  let slope = 0, intercept = 0, cutoff = Infinity;
  for (let iteration = 0; iteration < 5; iteration++) {
    let total = 0, x = 0, y = 0, xx = 0, xy = 0;
    for (const s of samples) {
      const residual = Math.abs(s.y - (slope * s.x + intercept));
      const weight = s.weight * Math.min(1, cutoff / Math.max(1e-12, residual));
      total += weight;
      x += weight * s.x; y += weight * s.y;
      xx += weight * s.x * s.x; xy += weight * s.x * s.y;
    }
    const variance = xx - x * x / total;
    if (variance <= 1e-7 * total) return null;
    slope = (xy - x * y / total) / variance;
    intercept = (y - slope * x) / total;
    cutoff = Math.max(1e-5, 2.2 * quantile(samples.map(s => Math.abs(s.y - (slope * s.x + intercept))), .5));
  }
  return {slope, intercept};
}

export function registerInverseDepth(anchors, map) {
  if (!map?.image) throw Error("Registration needs the generated full-image depth map.");
  const {width, height, depth, pose} = anchors;
  if (Math.abs(map.width / map.height / pose.aspect - 1) > .01)
    throw Error("The generated depth map does not match the captured framing.");
  const scale = Math.min(1, 224 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d", {willReadFrequently:true});
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(map.image, 0, 0, w, h);
  const pixels = ctx.getImageData(0, 0, w, h).data;
  canvas.width = canvas.height = 1;
  const samples = [], occupied = new Set();
  let covered = 0;
  for (const d of depth) if (d > 0) covered++;
  // Search within each sample cell only. The actual sampled pixel positions
  // supplied by the rasterizer are preserved separately for anchored vertices.
  for (let y = 0; y < h; y++) {
    const v = (y + .5) / h;
    const cy = Math.min(height - 1, Math.floor(v * height));
    for (let x = 0; x < w; x++) {
      const u = (x + .5) / w, p = 4 * (y * w + x);
      if (pixels[p + 3] < 32) continue;
      const cx = Math.min(width - 1, Math.floor(u * width));
      let z = depth[cy * width + cx];
      if (!z) {
        const rx = Math.floor(width / w / 2), ry = Math.floor(height / h / 2);
        for (let yy = Math.max(0, cy - ry); yy <= Math.min(height - 1, cy + ry) && !z; yy++)
          for (let xx = Math.max(0, cx - rx); xx <= Math.min(width - 1, cx + rx) && !z; xx++)
            z = depth[yy * width + xx];
      }
      if (!z) continue;
      const shade = map.gray16?.sample(u, v) ??
        (.2126 * pixels[p] + .7152 * pixels[p + 1] + .0722 * pixels[p + 2]) / 255;
      if (!Number.isFinite(shade)) continue;
      samples.push({x:shade, y:1 / z});
      occupied.add(Math.floor(v * 8) * 8 + Math.floor(u * 8));
    }
  }
  const overlap = covered / depth.length;
  if (samples.length < Math.min(24, Math.max(4, w * h / 4)) || occupied.size < 3 || overlap < .001)
    throw Error("Too little shared geometry to align this view. Its images can still be inspected separately. For a new capture, move closer to a previous viewpoint.");
  const depths = samples.map(s => 1 / s.y);
  const median = quantile(depths, .5);
  const lo = depths[Math.floor(.02 * (depths.length - 1))];
  const hi = depths[Math.floor(.98 * (depths.length - 1))];
  const center = quantile(samples.map(s => s.x), .5);
  let fit = fitLine(samples);
  let method = "inverse-depth fit";
  if (hi - lo < .025 * median) {
    method = "flat overlap";
    fit = null;
  } else {
    const typicalError = quantile(samples.map(s => Math.abs(1 / median - s.y)), .5);
    const fittedError = fit && quantile(samples.map(s => Math.abs(fit.slope * s.x + fit.intercept - s.y)), .5);
    if (!fit || fit.slope <= .001 / median || fittedError > Math.max(.007 / median, .95 * typicalError)) {
      method = "median scale";
      fit = null;
    }
  }
  return {width, height, depth, pose, median, center, fit,
    near:Math.max(.026, lo * .4), far:Math.min(199, hi * 3),
    stats:{method, samples:samples.length, overlap}};
}

// The input triples contain (u, v, raw depth sample) on this object's mask.
// Prefer measured target-camera Z wherever the warp actually had geometry.
// Only disoccluded pixels use the fitted scale and shift.
export function registerPoints(vertices, registration, encoding) {
  const {width, height, depth, median, center, fit, near, far, stats} = registration;
  // A manually attached metric map can use meters while the root uses arbitrary
  // units. Recover their ratio from the same anchors before filling missing Z.
  let metricScale = 1;
  if (encoding === "metric") {
    const ratios = [], values = [];
    const step = 3 * Math.max(1, Math.floor(vertices.length / (3 * 8192)));
    for (let i = 0; i < vertices.length; i += step) {
      const value = vertices[i + 2];
      if (value < .001) continue;
      const z = depth[Math.min(height - 1, Math.floor(vertices[i + 1] * height)) * width +
        Math.min(width - 1, Math.floor(vertices[i] * width))];
      if (z) ratios.push(z / value);
      values.push(value);
    }
    if (ratios.length) metricScale = quantile(ratios, .5);
    else if (values.length) metricScale = median / quantile(values, .5);
  }
  for (let i = 0; i < vertices.length; i += 3) {
    const x = Math.min(width - 1, Math.floor(vertices[i] * width));
    const y = Math.min(height - 1, Math.floor(vertices[i + 1] * height));
    let d = depth[y * width + x];
    if (!d) {
      let shade = vertices[i + 2];
      if (encoding === "whiteFar") shade = 1 - shade;
      if (encoding === "metric") d = shade > .001 ? shade * metricScale : median;
      else if (fit) d = 1 / Math.max(1 / far, fit.slope * shade + fit.intercept);
      else if (stats.method === "flat overlap") d = median;
      else d = median * Math.exp(.88 * (center - shade));
      d = Math.max(near, Math.min(far, d));
    }
    // Keep the existing distance and strength controls neutral at their defaults.
    vertices[i + 2] = Math.log(d / median) / .55;
  }
  return vertices;
}
