// Orthographic inspection of the original texture sheets. Geometry and depth samples
// in the scene renderer are independent of this view.
export const defaultStackCamera = () => ({
  yaw: 0.35,
  pitch: 0.54,
  zoom: 1,
  x: 0,
  y: 0,
});
const photo = { key: "photo", name: "Original", accent: "#ffc294" };
const normal = { key: "normal", name: "Normals", accent: "#b6a8ff" };
const depth = { key: "map", name: "Depth", accent: "#a2cacf" };
const gloss = { key: "gloss", name: "Gloss", accent: "#d9c89c" };
const segment = { key: "segment", name: "Segmentation", accent: "#b4cf93" };
const layerSheets = [photo, normal, depth, gloss];
const estimateSheets = [photo, segment, depth, normal, gloss];
function polygon(ctx, corners) {
  ctx.beginPath();
  corners.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}
export function drawStack(canvas, layer, camera, gap) {
  const width = canvas.clientWidth,
    height = canvas.clientHeight;
  if (!width || !height || !layer) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(width * dpr),
    h = Math.round(height * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext("2d");
  const sheets = layer.progressive ? estimateSheets : layerSheets;
  const intervals = sheets.length - 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#171a1c";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#353a3c";
  for (let y = 8; y < height; y += 16)
    for (let x = 8; x < width; x += 16) ctx.fillRect(x, y, 1, 1);
  const aspect = layer.color.width / layer.color.height;
  const cy = Math.cos(camera.yaw),
    sy = Math.sin(camera.yaw);
  const cp = Math.cos(camera.pitch),
    sp = Math.sin(camera.pitch);
  // Scale relative to one sheet so the separation is useful for portrait and panoramic photos.
  const span = Math.min(1, aspect);
  const separation = (0.1 + (0.7 * gap) / 100) * span;
  const projectedWidth = Math.abs(cy) * aspect + Math.abs(sy);
  const sheetHeight = (Math.abs(sy) * aspect + Math.abs(cy)) * sp;
  const labelWidth = width < 550 ? 86 : 116;
  const scale =
    Math.min(
      (width - labelWidth - 34) / Math.max(projectedWidth, 0.01),
      (height - 72) / Math.max(0.01, sheetHeight + intervals * cp * separation),
    ) * camera.zoom;
  const ox = (width - labelWidth) / 2 + camera.x,
    oy = height / 2 + 6 + camera.y;
  const project = (u, v, level) => {
    const x = (u - 0.5) * aspect,
      z = v - 0.5;
    return [
      ox + scale * (cy * x + sy * z),
      oy + scale * ((cy * z - sy * x) * sp + (level - intervals / 2) * separation * cp),
    ];
  };
  const labels = [];
  for (let index = sheets.length - 1; index >= 0; index--) {
    const sheet = sheets[index],
      asset =
        sheet.key === "photo" ? layer.photo || layer.color : layer[sheet.key];
    const generating = layer.progressive && !asset && sheet.key === layer.activeKey;
    const corners = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ].map(([u, v]) => project(u, v, index));
    const [a, b, , d] = corners;
    ctx.save();
    polygon(ctx, corners);
    if (asset) {
      ctx.fillStyle = "#343a3c";
      ctx.fill();
      ctx.save();
      // Affine projection preserves correspondence between the sheets, including differently sized inputs.
      const image = asset.image;
      ctx.transform(
        (b[0] - a[0]) / image.naturalWidth,
        (b[1] - a[1]) / image.naturalWidth,
        (d[0] - a[0]) / image.naturalHeight,
        (d[1] - a[1]) / image.naturalHeight,
        a[0],
        a[1],
      );
      ctx.drawImage(image, 0, 0);
      ctx.restore();
      ctx.strokeStyle = "#889091";
      ctx.lineWidth = 0.8;
    } else {
      ctx.fillStyle = generating ? "#423225" : "#22272b";
      ctx.fill();
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = generating ? "#ffae76" : "#656c6d";
      ctx.lineWidth = generating ? 2 : 1;
    }
    ctx.stroke();
    ctx.restore();
    const right = corners.reduce((best, c) => (c[0] > best[0] ? c : best));
    labels.unshift({ sheet, asset, generating, anchor: right });
  }
  const labelX = Math.min(
    width - labelWidth + 4,
    Math.max(9, ox + (projectedWidth * scale) / 2 + 14),
  );
  const lineHeight = width < 550 ? 24 : 29;
  const first = Math.max(
    24,
    Math.min(height - 22 - lineHeight * intervals, labels[0].anchor[1]),
  );
  let prior = first - lineHeight;
  labels.forEach(({ sheet, asset, generating, anchor }, i) => {
    const y = Math.max(
      prior + lineHeight,
      Math.min(height - 16 - (intervals - i) * lineHeight, anchor[1]),
    );
    prior = y;
    ctx.beginPath();
    ctx.moveTo(anchor[0], anchor[1]);
    ctx.lineTo(labelX - 5, y);
    const accent = generating ? "#ffae76" : asset ? sheet.accent : "#9a9f9f";
    ctx.strokeStyle = accent;
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.fillStyle = generating ? accent : asset ? "#f0f1ef" : "#a4a9a8";
    ctx.font =
      "600 " +
      (width < 550 ? 11 : 13) +
      "px -apple-system, sans-serif";
    ctx.fillText(sheet.name, labelX, y - 1);
    ctx.font = "10px ui-monospace, Menlo, monospace";
    ctx.fillStyle = accent;
    const detail = asset ? asset.width + " × " + asset.height
      : generating ? "Generating…" : layer.progressive ? "Pending" : "Missing";
    ctx.fillText(detail, labelX, y + 11);
  });
}
