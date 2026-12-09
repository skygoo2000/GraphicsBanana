import { estimateAlbedo } from "./albedo.js";
import { photoFrame } from "./camera-frame.js";
import { generateMap, hosted, modelInput } from "./model-client.js";
import { splitObjects } from "./segment.js";
import { setupLights } from "./lights.js";
import { drawStack, defaultStackCamera } from "./map-stack.js";
import { Renderer, defaultCamera } from "./renderer.js";
import { readGray16 } from "./depth.js";
const $ = (id) => document.getElementById(id);
const paths = {
  layers: '<path d="m2 9 10-5 10 5-10 5zM2 13l10 5 10-5M2 17l10 5 10-5"/>',
  stack: '<path d="m3 7 9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.8 9a2.4 2.4 0 0 1 4.7.5c0 2-2.5 2-2.5 4m0 3h.01"/>',
  cube: '<path d="m3 7 9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5m-9 5v10"/>',
  reset: '<path d="M3 5v5h5M3.5 10a8 8 0 1 1 1 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  viewport:
    '<rect x="2.5" y="4" width="19" height="15" rx="2"/><path d="M6 8h3M7 15l3-3 3 2 3-4 2 3"/>',
  play: '<path d="m7 4 13 8-13 8z"/>',
  pause: '<path d="M8 5v14m8-14v14"/>',
  focus:
    '<path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4"/><circle cx="12" cy="12" r="2.5"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  tune: '<path d="M3 7h8m5 0h5M3 17h4m5 0h9"/><circle cx="13.5" cy="7" r="2.5"/><circle cx="9.5" cy="17" r="2.5"/>',
  images:
    '<rect x="6" y="3" width="15" height="14" rx="2"/><path d="M3 7v13h14M7 14l4-4 3 3 2-2 4 4"/><circle cx="16.5" cy="7.5" r="1"/>',
  image:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m4 16 5-5 5 5 2-2 4 4"/><circle cx="16" cy="8" r="1"/>',
  left: '<path d="m14 6-6 6 6 6"/>',
  right: '<path d="m10 6 6 6-6 6"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  eye: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/>',
  eyeOff:
    '<path d="M3 3l18 18M9 6.5c5.5-2 10 2.5 13 5.5a20 20 0 0 1-3.5 3.5M5.5 8C4 9 3 10.5 2 12c4 5 9.5 7.5 15 5M10.3 10.3a2.5 2.5 0 0 0 3.4 3.4"/>',
  mouse: '<rect x="6" y="2" width="12" height="19" rx="6"/><path d="M12 5v4"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 17v4h16v-4"/>',
};
const icon = (name) =>
  '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">' +
  paths[name] +
  "</svg>";
document
  .querySelectorAll("[data-icon]")
  .forEach((el) => (el.outerHTML = icon(el.dataset.icon)));
const el = (tag, cls, txt) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (txt !== undefined) e.textContent = txt;
  return e;
};
const thumb = (cls, src) => {
  const box = el("span", cls),
    img = new Image();
  img.alt = "";
  img.src = src;
  box.append(img);
  return box;
};
const mapKinds = {
  map: { id: "depth", label: "Depth", chip: "map-chip" },
  normal: { id: "normal", label: "Normals", chip: "normal-chip" },
  gloss: { id: "gloss", label: "Gloss", chip: "gloss-chip" },
};
let stackCamera = defaultStackCamera();
const currentCamera = () => (mode === "maps" ? stackCamera : renderer.camera);
const encodings = {
  whiteNear: "Grayscale · white is near",
  whiteFar: "Grayscale · black is near",
  metric: "Nano Banana 3 · metric RGB",
};
for (const id of ["encoding", "new-encoding"])
  for (const [key, label] of Object.entries(encodings))
    $(id).add(new Option(label, key));
let renderer,
  assets = [],
  layers = [],
  views = [],
  activeView = null,
  selected = null,
  reference = null,
  mode = "scene",
  isDemo = true,
  sceneAspect = 4 / 3;
let auto = false,
  loop = 0,
  orbitStart = 0,
  orbitBase = null,
  loading = false,
  nextId = 0,
  toastTimer = 0;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const nameOf = (file) => file.name.replace(/\.[^.]+$/, "");
function toast(msg) {
  $("toast").textContent = msg;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 3500);
}
function status(msg) {
  $("stage-status").textContent = msg;
  $("stage-status").hidden = !msg;
}
function lock(b) {
  loading = b;
  refreshAlbedo();
  refreshSynthesisButton();
  refreshLayerReset();
  for (const id of ["photo-file", "run-estimate", "session-key"])
    $(id).disabled = b;
  for (const id of [
    "import",
    "open-scene",
    "scene-photo",
    "restore",
    "harbor",
    "depth-file",
    "encoding",
    "apply-import",
    "normal-file",
    "gloss-file",
    "generate",
  ])
    $(id).disabled = b;
}
async function decode(src) {
  const image = new Image();
  image.src = src;
  await image.decode().catch(() => {
    throw Error(
      "Couldn’t read the image. Choose a valid PNG, JPEG, or WebP file.",
    );
  });
  return image;
}
async function upload(file, depth = false) {
  if (!file) throw Error("Choose a color image.");
  const url = URL.createObjectURL(file);
  try {
    const image = await decode(url);
    return {
      name: nameOf(file),
      filename: file.name,
      file: url,
      thumb: url,
      image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      owned: true,
      gray16: depth ? await readGray16(file) : null,
    };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}
function release(a) {
  if (a?.owned) {
    URL.revokeObjectURL(a.file);
    a.owned = false;
  }
}
function makeLayer(color, distance, map = null, encoding = "whiteNear") {
  const strength = encoding === "metric" ? 1 : 0.55;
  return {
    id: ++nextId,
    name: color.name,
    color,
    map,
    encoding,
    visible: true,
    distance,
    strength,
    initialGeometry: { distance, strength, encoding },
  };
}
let sourceFrame = null;
let pendingCapture = null;
let showPending = false;
function visibleLayers() {
  return views.filter(view => view.visible && view.aligned).flatMap(view => view.layers.filter(layer => layer.visible));
}
function addView(color, maps, children, camera, registration, alignmentError = "") {
  const id = views.length + 1;
  const view = { id, name: color.name, color, maps, layers: children, camera, registration,
    aligned: !alignmentError, alignmentError, visible: !alignmentError, expanded: true };
  views.push(view);
  layers.push(...children);
  activeView = view;
  reference = color;
  selected = children[1] || children[0];
  return view;
}
function selectView(view, layer) {
  if (loading || !views.includes(view)) return;
  setAuto(false);
  activeView = view;
  reference = view.color;
  selected = layer || (view.layers.includes(selected) ? selected : view.layers[1] || view.layers[0]);
  previewLayer = null;
  showPending = false;
  liveMessage("");
  if (!layer && view.aligned) renderer.camera = { ...view.camera };
  renderResultCards(view.maps, view.albedo);
  refreshAlbedo();
  setMode(view.aligned ? mode : "maps");
  layerList();
  status(view.alignmentError);
}
function clearScene() {
  for (const view of views) {
    Object.values(view.maps).forEach(release);
    release(view.albedo);
    release(view.color);
  }
  views = [];
  activeView = null;
  $("result-cards").replaceChildren();
  $("estimate-results").hidden = true;
  clearPendingPhoto();
  reference = null;
  for (const l of layers) {
    renderer.dispose(l);
    release(l.color);
    for (const key of Object.keys(mapKinds)) release(l[key]);
  }
  layers = [];
}
function validateMap(color, map) {
  if (!map) return;
  if (
    Math.abs(map.width / map.height / (color.width / color.height) - 1) > 0.01
  )
    throw Error(
      "The images have different aspect ratios. Crop them to the same frame and align their contents.",
    );
}
const presetAngles = {
  front: [0, 0],
  side: [Math.PI / 2, 0],
  top: [0, Math.PI / 2],
};
let orbitAngles = [0.32, 0.16];
const viewLights = el("div", "viewport-lights");
viewLights.setAttribute("aria-label", "Viewport lighting controls");
for (const [caption, id] of [
  ["+ Point", "add-light"],
  ["+ Spot", "add-spotlight"],
]) {
  const button = el("button", "", caption);
  button.title = caption === "+ Point" ? "Add point light" : "Add spotlight";
  button.onclick = () => {
    if (!loading) $(id)?.click();
  };
  viewLights.append(button);
}
const wires = el("button", "", "Wireframes");
wires.setAttribute("aria-pressed", "true");
wires.onclick = () => {
  const hidden = $("stage").classList.toggle("hide-wires");
  wires.setAttribute("aria-pressed", String(!hidden));
};
viewLights.append(wires);
$("stage").append(viewLights);
function refreshPresetButtons() {
  const cam = renderer.camera;
  const name = cam.ortho
    ? Object.keys(presetAngles).find(
        (key) =>
          presetAngles[key][0] === cam.yaw &&
          presetAngles[key][1] === cam.pitch,
      )
    : "orbit";
  if (mode === "scene")
    $("camera-name").textContent = cam.ortho
      ? "Orthographic camera"
      : "Perspective camera";
  for (const b of $("view-presets").querySelectorAll("button"))
    b.setAttribute("aria-pressed", String(b.dataset.view === name));
}
function leavePreset() {
  if (mode === "maps") return;
  renderer.camera.ortho = false;
  refreshPresetButtons();
}
$("view-presets").onclick = (e) => {
  const name = e.target.closest("[data-view]")?.dataset.view;
  if (!name || !renderer) return;
  setAuto(false);
  const cam = renderer.camera;
  if (!cam.ortho && name !== "orbit") orbitAngles = [cam.yaw, cam.pitch];
  [cam.yaw, cam.pitch] = presetAngles[name] || orbitAngles;
  cam.ortho = name !== "orbit";
  refreshPresetButtons();
  schedule();
};
function refreshCamera() {
  const cam = currentCamera();
  if (mode !== "maps") refreshPresetButtons();
  $("zoom-readout").textContent = Math.round(cam.zoom * 100) + "%";
  const yaw = cam.yaw,
    pitch = cam.pitch,
    cx = 28,
    cy = 29;
  const dirs = [
    [Math.cos(yaw), Math.sin(yaw) * Math.sin(pitch)],
    [0, -Math.cos(pitch)],
    [-Math.sin(yaw), Math.cos(yaw) * Math.sin(pitch)],
  ];
  dirs.forEach(([x, y], i) => {
    const a = ["x", "y", "z"][i];
    $("ax-" + a).setAttribute("d", `M${cx} ${cy}l${x * 16} ${y * 16}`);
    $("tx-" + a).setAttribute("x", cx + x * 23 - 3);
    $("tx-" + a).setAttribute("y", cy + y * 23 + 3);
  });
}
function draw() {
  $("empty-cloud").hidden =
    mode !== "depth" || loading || visibleLayers().some(l => l.map);
  if (renderer && mode !== "reference") {
    if (mode === "maps")
      drawStack(
        $("maps-canvas"),
        previewLayer || selected,
        stackCamera,
        Number($("stack-gap").value),
      );
    else renderer.draw(visibleLayers(), mode, sceneAspect);
    refreshCamera();
  }
}
function schedule() {
  if (loop) return;
  loop = requestAnimationFrame(frame);
}
function frame(time) {
  loop = 0;
  if (auto) {
    const t = (time - orbitStart) * 0.0006;
    currentCamera().yaw = orbitBase.yaw + Math.sin(t) * 0.145;
    currentCamera().pitch = orbitBase.pitch + Math.sin(2 * t) * 0.018;
  }
  draw();
  if (auto) schedule();
}
function setAuto(value) {
  auto = value;
  $("play").classList.toggle("on", auto);
  $("play").setAttribute("aria-pressed", auto);
  $("play").innerHTML =
    icon(auto ? "pause" : "play") +
    "<span>" +
    (auto ? "Pause orbit" : "Auto orbit") +
    "</span>";
  if (auto) {
    leavePreset();
    orbitStart = performance.now();
    orbitBase = { ...currentCamera() };
  }
  schedule();
}
function reset(all = false) {
  setAuto(false);
  if (all || mode !== "maps") renderer.camera = defaultCamera();
  if (all || mode === "maps") stackCamera = defaultStackCamera();
  schedule();
}
function setMode(next) {
  if (next === "reference" && !pendingURL && !reference) return;
  if (mode !== next && auto) setAuto(false);
  mode = next;
  refreshSynthesisButton();
  $("stage").dataset.mode = mode;
  $("view-presets").hidden = !["scene", "depth"].includes(mode);
  refreshPresetButtons();
  const ref = mode === "reference";
  if (ref) setAuto(false);
  document.querySelectorAll(".segments [data-mode]").forEach((b) => {
    b.classList.toggle("active", b.dataset.mode === mode);
    b.setAttribute("aria-pressed", b.dataset.mode === mode);
  });
  $("reference-view").hidden = !ref;
  const maps = mode === "maps";
  $("maps-canvas").hidden = !maps;
  $("material-options").hidden = !maps;
  $("geometry-distance").hidden = maps;
  $("gap-control").hidden = !maps;
  $("axis").hidden = ref || maps;
  $("canvas").style.visibility = ref || maps ? "hidden" : "visible";
  if (ref) $("reference-view").src = (showPending && pendingURL) || reference?.file || pendingURL;
  $("camera-name").textContent = ref
    ? "Reference photo"
    : mode === "depth"
      ? "Depth cloud · brighter points are closer"
      : maps
        ? "Map stack"
        : "Perspective camera";
  for (const id of ["play", "home", "zoom-in", "zoom-out"])
    $(id).disabled = ref;
  $("zoom-readout").textContent = ref
    ? "Fit"
    : Math.round(currentCamera().zoom * 100) + "%";
  params();
  schedule();
}
function updateRange(input, value, label) {
  input.value = value;
  input.style.setProperty(
    "--fill",
    (100 * (value - Number(input.min))) /
      (Number(input.max) - Number(input.min)) +
      "%",
  );
  $(label).textContent = value.toFixed(2);
}
function refreshLayerReset() {
  const l = selected, initial = l?.initialGeometry;
  $("reset-layer").disabled = loading || !initial ||
    (l.distance === initial.distance && l.strength === initial.strength && l.encoding === initial.encoding);
}
function resetLayer() {
  if (loading || !selected) return;
  const l = selected, initial = l.initialGeometry;
  if (l.encoding !== initial.encoding) {
    const encoding = l.encoding;
    l.encoding = initial.encoding;
    try {
      if (l.map) renderer.build(l);
    } catch (error) {
      l.encoding = encoding;
      toast(error.message);
      return;
    }
  }
  l.distance = initial.distance;
  l.strength = initial.strength;
  params();
  layerList();
  schedule();
}
function params() {
  const l = selected;
  $("layer-params").hidden = !l;
  refreshLayerReset();
  if (!l) return;
  $("active-layer").textContent = l.name;
  updateRange($("distance"), l.distance, "distance-o");
  updateRange($("strength"), l.strength, "strength-o");
  $("encoding").value = l.encoding;
  $("depth-options").hidden = !l.map || mode === "maps";
  for (const [key, field] of Object.entries(mapKinds)) {
    const asset = l[key],
      chip = $(field.chip);
    chip.replaceChildren();
    chip.classList.toggle("empty", !asset);
    if (!asset) {
      chip.textContent =
        key === "map" && mode !== "maps"
          ? "Fixed distance · no depth map"
          : "No map";
      continue;
    }
    chip.append(
      thumb("chip-img", asset.thumb),
      el("span", "chip-label", asset.name),
    );
    if (mode === "maps") {
      const save = el("a", "square");
      save.href = asset.file;
      save.download = asset.original || asset.filename || asset.name;
      save.innerHTML = icon("download");
      save.title = "Download " + field.label.toLowerCase();
      save.setAttribute("aria-label", save.title);
      chip.append(save);
    }
    const rm = el("button", "square");
    rm.innerHTML = icon("x");
    rm.title = "Remove " + field.label.toLowerCase() + " from this layer";
    rm.setAttribute("aria-label", rm.title);
    rm.onclick = () => {
      if (!loading) assignMap(l, key, null);
    };
    chip.append(rm);
  }
}
function assignMap(layer, key, asset, encoding = layer.encoding) {
  validateMap(layer.color, asset);
  const old = layer[key],
    oldEncoding = layer.encoding;
  layer[key] = asset;
  if (key === "map") {
    layer.encoding = encoding;
    try {
      renderer.build(layer);
    } catch (error) {
      layer[key] = old;
      layer.encoding = oldEncoding;
      throw error;
    }
  }
  release(old);
  if (layer === selected) params();
  schedule();
}

function visibilityButton(item, label, key, unavailable = "") {
  const visible = item.visible !== false;
  const eye = el("button", "square eye");
  eye.type = "button";
  eye.dataset.treeKey = key;
  eye.innerHTML = icon(visible ? "eye" : "eyeOff");
  eye.title = unavailable || (visible ? "Hide " : "Show ") + label;
  eye.disabled = !!unavailable;
  eye.setAttribute("aria-label", eye.title);
  eye.setAttribute("aria-pressed", visible);
  eye.onclick = () => {
    if (loading) return;
    item.visible = !visible;
    layerList();
    schedule();
  };
  return eye;
}
function layerRow(view, layer) {
  const row = el("li", "layer");
  row.dataset.layerId = layer.id;
  row.classList.toggle("selected", selected === layer);
  row.classList.toggle("hidden-layer", !layer.visible);
  const select = el("button", "layer-select");
  select.type = "button";
  select.dataset.treeKey = "layer-select-" + layer.id;
  select.title = "Select " + layer.name;
  select.setAttribute("aria-pressed", selected === layer);
  select.append(thumb("layer-thumb", layer.color.thumb), el("span", "", layer.name));
  select.onclick = () => {
    if (!loading) selectView(view, layer);
  };
  row.append(select, visibilityButton(layer, layer.name, "layer-eye-" + layer.id, view.alignmentError));
  return row;
}
function viewNode(view) {
  const node = el("li", "view-node");
  node.dataset.viewId = view.id;
  node.classList.toggle("active", view === activeView);
  node.classList.toggle("hidden-view", view.visible === false);
  const row = el("div", "view-row");
  const disclosure = el("button", "view-disclosure");
  disclosure.type = "button";
  disclosure.dataset.treeKey = "view-toggle-" + view.id;
  disclosure.innerHTML = icon("right");
  const select = el("button", "view-select");
  select.type = "button";
  select.dataset.treeKey = "view-select-" + view.id;
  const stats = view.registration?.stats;
  select.title = stats
    ? view.name + " · " + stats.method + " · " + Math.round(stats.overlap * 100) + "% capture coverage"
    : "Select view " + view.name;
  select.setAttribute("aria-pressed", view === activeView);
  const image = view.color?.thumb || view.color?.file;
  if (image) select.append(thumb("layer-thumb", image));
  select.append(el("span", "", view.name));
  select.onclick = () => {
    if (loading) return;
    view.expanded = true;
    selectView(view);
  };
  const size = el("span", "view-size", view.layers.length);
  size.title = view.layers.length + (view.layers.length === 1 ? " layer" : " layers");
  row.append(disclosure, select, size);
  if (view.aligned === false) {
    const status = el("span", "view-status", "2D only");
    status.title = view.alignmentError;
    row.append(status);
  }
  row.append(visibilityButton(view, "view " + view.name, "view-eye-" + view.id, view.alignmentError));
  const children = el("ul", "view-children");
  children.id = "view-children-" + view.id;
  children.setAttribute("aria-label", view.name + " layers");
  disclosure.setAttribute("aria-controls", children.id);
  function refreshDisclosure() {
    const expanded = view.expanded !== false;
    children.hidden = !expanded;
    disclosure.setAttribute("aria-expanded", expanded);
    disclosure.title = (expanded ? "Collapse " : "Expand ") + view.name;
    disclosure.setAttribute("aria-label", disclosure.title);
  }
  disclosure.onclick = () => {
    view.expanded = view.expanded === false;
    refreshDisclosure();
  };
  refreshDisclosure();
  const sorted = [...view.layers].sort((a, b) => a.distance - b.distance || b.id - a.id);
  for (const layer of sorted) children.append(layerRow(view, layer));
  node.append(row, children);
  return node;
}
function layerList() {
  refreshSynthesisButton();
  $("layer-params").hidden = !selected;
  $("albedo-panel").hidden = !activeView;
  const box = $("layers");
  const focused = box.contains(document.activeElement) ? document.activeElement.dataset.treeKey : null;
  const tree = el("ul", "view-tree");
  for (const view of views) tree.append(viewNode(view));
  box.replaceChildren(tree);
  if (focused) box.querySelector('[data-tree-key="' + CSS.escape(focused) + '"]')?.focus({ preventScroll:true });
  $("count").textContent = layers.length;
  const source = activeView?.color || layers[0]?.color;
  $("scene-info").textContent =
    views.length + (views.length === 1 ? " view · " : " views · ") +
    layers.length + (layers.length === 1 ? " layer" : " layers") +
    (source ? "  /  " + source.width + " × " + source.height : "");
}
const assetNotes = {
  backdrop: "Generated background with sky, distant hills, and water.",
  city: "Buildings on a transparent background, paired with their depth map.",
  water: "Water and boats on a transparent background.",
  rail: "Railing on a transparent background.",
  leaves: "Foreground leaves on a transparent background.",
  depth: "Relative depth of the harbor buildings in grayscale.",
  normal: "Surface normals showing which way each building surface faces.",
  reference: "Original photo for comparison with the front view.",
};
function library() {
  const box = $("assets");
  box.replaceChildren();
  for (const a of assets) {
    const button = el("button", "card"),
      body = el("span", "card-body");
    body.append(
      el("span", "card-name", a.name),
      el("span", "card-role", a.role),
    );
    button.append(thumb("card-img", a.thumb), body);
    button.onclick = () => {
      $("asset-name").textContent = a.name;
      $("asset-large").src = a.file;
      $("asset-large").alt = a.name;
      $("asset-info").textContent =
        a.width + " × " + a.height + " · " + assetNotes[a.id];
      $("asset-filename").textContent = a.original;
      $("asset-dialog").showModal();
    };
    box.append(button);
  }
  const arrows = () => {
    $("prev").disabled = box.scrollLeft < 2;
    $("next").disabled = box.scrollLeft + box.clientWidth > box.scrollWidth - 2;
  };
  $("prev").onclick = () =>
    box.scrollBy({
      left: -Math.max(180, box.clientWidth * 0.65),
      behavior: "smooth",
    });
  $("next").onclick = () =>
    box.scrollBy({
      left: Math.max(180, box.clientWidth * 0.65),
      behavior: "smooth",
    });
  box.onscroll = arrows;
  new ResizeObserver(arrows).observe(box);
}
async function loadDemo() {
  const names = { black: "Sky and clouds", red: "Boats", green: "Foreground foliage",
    blue: "Distant hills", yellow: "Waterfront buildings", magenta: "Railing", cyan: "Harbor water" };
  await loadExample("Harbor", "assets/reference.jpeg", "assets/harbor-case/", [], names);
  if (!isDemo || $("scene-name").textContent !== "Harbor") return;
  if (!assets.length) {
    try {
      const result = await fetch("assets/samples.json");
      if (!result.ok) throw Error();
      assets = await result.json();
      library();
    } catch {
      toast("Could not load the optional harbor asset library.");
      return;
    }
  }
  if (isDemo && $("scene-name").textContent === "Harbor") $("example-library").hidden = false;
}
function fileHint(inputId, boxId, fallback) {
  $(boxId).querySelector("span").textContent =
    $(inputId).files[0]?.name || fallback;
}
function openImport() {
  $("import-form").reset();
  $("import-error").textContent = "";
  $("destination").value = isDemo ? "new" : "append";
  fileHint("new-color", "color-box", "RGBA PNG, JPEG, or WebP");
  fileHint(
    "new-depth",
    "depth-box",
    "Match the color image’s framing. The resolution can differ.",
  );
  for (const id of ["normal", "gloss"])
    fileHint("new-" + id, id + "-box", "Align with the color image");
  $("import-dialog").showModal();
}
$("new-color").onchange = () =>
  fileHint("new-color", "color-box", "RGBA PNG, JPEG, or WebP");
$("new-depth").onchange = () =>
  fileHint(
    "new-depth",
    "depth-box",
    "Match the color image’s framing. The resolution can differ.",
  );
for (const id of ["normal", "gloss"])
  $("new-" + id).onchange = () =>
    fileHint("new-" + id, id + "-box", "Align with the color image");
$("import-form").onsubmit = async (e) => {
  e.preventDefault();
  if (loading) return;
  lock(true);
  let color, l;
  const attachments = {};
  try {
    color = await upload($("new-color").files[0]);
    for (const [key, field] of Object.entries(mapKinds)) {
      const file = $("new-" + field.id).files[0];
      if (file) {
        const asset = await upload(file, key === "map");
        attachments[key] = asset;
        validateMap(color, asset);
      }
    }
    const fresh = !layers.length || $("destination").value === "new";
    l = makeLayer(
      color,
      fresh
        ? 4
        : Math.max(1, Math.min(...layers.map((v) => v.distance)) - 0.25),
      attachments.map,
      $("new-encoding").value,
    );
    Object.assign(l, attachments);
    if (!fresh) {
      l.registration = activeView?.registration;
      l.albedo = activeView?.useAlbedo ? activeView.albedo : null;
    }
    renderer.build(l);
    if (fresh) {
      clearScene();
      reference = color;
      pendingCapture = null;
      releaseEstimates();
      $("photo-file").value = "";
      $("file-caption").textContent = color.filename;
      $("estimate-info").textContent = "Imported a color layer.";
      sourceFrame = await photoFrame($("new-color").files[0], color.width, color.height);
      renderer.halfHeight = sourceFrame.halfHeight;
      sceneAspect = color.width / color.height;
      $("scene-name").textContent = color.name;
      reset(true);
    }
    if (fresh) addView(color, {}, [l], defaultCamera(), null);
    else {
      layers.push(l);
      activeView.layers.push(l);
    }
    selected = l;
    isDemo = false;
    $("example-library").hidden = true;
    setMode(
      attachments.normal || attachments.gloss || mode === "maps"
        ? "maps"
        : "scene",
    );
    layerList();
    params();
    status("");
    $("import-dialog").close();
  } catch (err) {
    if (l && !layers.includes(l)) renderer.dispose(l);
    release(color);
    Object.values(attachments).forEach(release);
    $("import-error").textContent = err.message;
  } finally {
    lock(false);
  }
};
for (const [key, field] of Object.entries(mapKinds)) {
  const input = $(field.id + "-input");
  $(field.id + "-file").onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files[0],
      layer = selected;
    input.value = "";
    if (!file || !layer || loading) return;
    lock(true);
    let asset;
    try {
      asset = await upload(file, key === "map");
      assignMap(layer, key, asset);
    } catch (error) {
      release(asset);
      toast(error.message);
    } finally {
      lock(false);
    }
  };
}
const generateDialog = $("generate-dialog");
const choices = [...generateDialog.querySelectorAll('input[type="checkbox"]')];
let generating = false;
$("generate").onclick = () => {
  if (!selected || loading) return;
  $("generate-source").textContent =
    "Google will receive the color image for “" +
    selected.name +
    "”. Selected maps will replace any existing maps of the same type.";
  for (const choice of choices) choice.checked = !selected[choice.value];
  $("generate-status").textContent = "";
  generateDialog.showModal();
};
generateDialog.addEventListener("cancel", (e) => {
  if (generating) e.preventDefault();
});
$("generate-form").onsubmit = async (event) => {
  event.preventDefault();
  if (generating || loading || !selected) return;
  const requested = choices.filter((c) => c.checked),
    layer = selected;
  const feedback = $("generate-status");
  if (!requested.length) {
    feedback.textContent = "Choose at least one map to generate.";
    return;
  }
  generating = true;
  generateDialog.close();
  lock(true);
  for (const control of [
    ...choices,
    $("close-generation"),
    $("run-generation"),
  ])
    control.disabled = true;
  const finished = [];
  try {
    const input = await fetch(layer.color.file);
    if (!input.ok) throw Error("Couldn’t read the selected color image.");
    const originalBlob = await input.blob();
    const originalImage = await decode(layer.color.file);
    const blob = await modelInput(originalBlob, originalImage);
    for (const choice of requested) {
      const key = choice.value,
        label = mapKinds[key].label;
      previewLayer = { ...layer, activeKey: key };
      setMode("maps");
      liveMessage("Generating " + label + "…");
      feedback.textContent = [
        ...finished,
        "Generating " + label.toLowerCase() + "…",
      ].join("\n");
      const resultBlob = await generateMap(key, blob, $("session-key").value.trim());
      const result = await upload(
        new File([resultBlob], layer.name + "-" + label + ".png", {
          type: "image/png",
        }),
        key === "map",
      );
      try {
        assignMap(
          layer,
          key,
          result,
          key === "map" ? "whiteNear" : layer.encoding,
        );
      } catch (error) {
        release(result);
        throw error;
      }
      choice.checked = false;
      finished.push("Added " + label.toLowerCase() + " to the layer.");
    }
    generateDialog.close();
    toast(finished.join(" "));
    setMode("scene");
  } catch (error) {
    feedback.textContent = [...finished, error.message].join("\n");
    generateDialog.showModal();
  } finally {
    previewLayer = null;
    liveMessage("");
    schedule();
    generating = false;
    lock(false);
    for (const control of [
      ...choices,
      $("close-generation"),
      $("run-generation"),
    ])
      control.disabled = false;
  }
};
$("encoding").onchange = (e) => {
  const l = selected;
  if (!l || !l.map) return;
  const old = l.encoding;
  l.encoding = e.target.value;
  try {
    renderer.build(l);
    refreshLayerReset();
    schedule();
  } catch (err) {
    l.encoding = old;
    params();
    toast(err.message);
  }
};
$("distance").oninput = (e) => {
  if (!selected) return;
  selected.distance = Number(e.target.value);
  updateRange(e.target, selected.distance, "distance-o");
  refreshLayerReset();
  schedule();
};
$("distance").onchange = layerList;
$("strength").oninput = (e) => {
  if (!selected) return;
  selected.strength = Number(e.target.value);
  updateRange(e.target, selected.strength, "strength-o");
  refreshLayerReset();
  schedule();
};
$("reset-layer").onclick = resetLayer;
$("stack-gap").oninput = schedule;
$("import").onclick = openImport;
$("help").onclick = () => $("help-dialog").showModal();
const sceneChooser = $("scene-chooser");
const photoInput = $("photo-file");
let previousPickerFile = null;
function openSceneChooser() {
  if (loading || sceneChooser.open) return;
  sceneChooser.returnValue = "";
  sceneChooser.showModal();
}
$("open-scene").onclick = openSceneChooser;
$("restore").onclick = () => sceneChooser.close("mouse");
$("harbor").onclick = () => sceneChooser.close("harbor");
$("scene-photo").onclick = () => {
  previousPickerFile = photoInput.files[0] || null;
  photoInput.click();
};
photoInput.addEventListener("cancel", () => { previousPickerFile = null; });
sceneChooser.onclose = () => {
  previousPickerFile = null;
  const choice = sceneChooser.returnValue;
  if (choice === "harbor") loadDemo();
  else if (choice === "mouse" || (!choice && !layers.length && !pendingURL)) loadMouse();
};
$("cancel-import").onclick = () => $("import-dialog").close();
document
  .querySelectorAll(".close")
  .forEach((b) => (b.onclick = () => b.closest("dialog").close()));
document.querySelectorAll(".segments [data-mode]").forEach(
  (b) =>
    (b.onclick = () => {
      if (!loading && renderer) setMode(b.dataset.mode);
    }),
);
$("play").onclick = () => {
  if (renderer) setAuto(!auto);
};
$("home").onclick = () => {
  if (renderer) reset();
};
const zoom = (factor) => {
  if (!renderer) return;
  const camera = currentCamera();
  camera.zoom = clamp(camera.zoom * factor, 0.3, 4);
  schedule();
};
$("zoom-in").onclick = () => zoom(1.15);
$("zoom-out").onclick = () => zoom(1 / 1.15);
$("stage").addEventListener("lightdragstart", () => setAuto(false));
const canvas = $("canvas");
let drag = null;
for (const surface of [canvas, $("maps-canvas")]) {
  surface.onpointerdown = (e) => {
    if (!renderer || loading || drag) return;
    setAuto(false);
    surface.setPointerCapture(e.pointerId);
    drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      pan: e.shiftKey || e.button === 2,
    };
  };
  surface.oncontextmenu = (e) => e.preventDefault();
  surface.onpointermove = (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    drag.x = e.clientX;
    drag.y = e.clientY;
    const cam = currentCamera();
    if (drag.pan && mode === "maps") {
      cam.x += dx;
      cam.y += dy;
    } else if (drag.pan) {
      const scale =
        (2 * renderer.halfHeight * cam.focus) /
        (Math.max(1, surface.clientHeight) * cam.zoom * 0.85);
      cam.x -= dx * scale;
      cam.y += dy * scale;
    } else {
      leavePreset();
      cam.yaw =
        mode === "maps"
          ? cam.yaw - dx * 0.006
          : clamp(cam.yaw - dx * 0.003, -1.25, 1.25);
      cam.pitch =
        mode === "maps"
          ? clamp(cam.pitch + dy * 0.005, 0.12, 1.35)
          : clamp(cam.pitch + dy * 0.003, -1, 1);
    }
    schedule();
  };
  surface.onlostpointercapture = () => (drag = null);
  surface.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      zoom(Math.exp(-clamp(e.deltaY, -150, 150) * 0.0018));
    },
    { passive: false },
  );
  surface.onkeydown = (e) => {
    if (!renderer) return;
    const c = currentCamera();
    const step = 0.035;
    if (e.key === "ArrowLeft") c.yaw -= step;
    else if (e.key === "ArrowRight") c.yaw += step;
    else if (e.key === "ArrowUp") c.pitch -= step;
    else if (e.key === "ArrowDown") c.pitch += step;
    else if (e.key === "Home") {
      reset();
    } else return;
    if (e.key !== "Home") leavePreset();
    if (mode === "maps") c.pitch = clamp(c.pitch, 0.12, 1.35);
    e.preventDefault();
    setAuto(false);
    schedule();
  };
}
function refreshAlbedo() {
  const view = activeView;
  const button = $("estimate-albedo");
  button.disabled = loading || !view || !!view.albedo;
  $("toggle-albedo").hidden = !view?.albedo;
  $("toggle-albedo").setAttribute("aria-pressed", String(!!view?.useAlbedo));
  $("toggle-albedo").disabled = loading;
  $("toggle-albedo").textContent = view?.useAlbedo ? "Use photo" : "Use albedo";
  $("albedo-status").textContent = view?.albedoStatus || (view?.useAlbedo
    ? "Lights use the estimated albedo." : "Lights use the photo colors.");
}
$("estimate-albedo").onclick = async () => {
  const view = activeView;
  if (loading || !view || view.albedo) return;
  const key = $("session-key").value.trim();
  if (hosted && !key) { toast("Enter a Gemini API key to estimate albedo."); $("session-key").focus(); return; }
  view.albedoStatus = "Estimating albedo for this view…";
  lock(true);
  try {
    view.albedo = await estimateAlbedo(view, key);
    view.useAlbedo = true;
    for (const layer of view.layers) layer.albedo = view.albedo;
    renderResultCards(view.maps, view.albedo);
    view.albedoStatus = "";
    schedule();
  } catch (e) {
    view.albedoStatus = e.message;
  } finally { lock(false); }
};
$("toggle-albedo").onclick = () => {
  if (loading || !activeView?.albedo) return;
  activeView.useAlbedo = !activeView.useAlbedo;
  for (const layer of activeView.layers) layer.albedo = activeView.useAlbedo ? activeView.albedo : null;
  refreshAlbedo();
  schedule();
};
function refreshSynthesisButton() {
  const button = $("synthesize-view");
  button.hidden = mode !== "scene";
  button.disabled = loading || !reference || !visibleLayers().length;
}

async function captureWarp(frame) {
  const scale = Math.min(1, 2048 / Math.max(frame.width, frame.height));
  const output = document.createElement("canvas");
  output.width = Math.max(1, Math.round(frame.width * scale));
  output.height = Math.max(1, Math.round(frame.height * scale));
  const ctx = output.getContext("2d");
  const captureLayers = visibleLayers();
  let anchors;
  try {
    renderer.draw(captureLayers, "scene", sceneAspect, output);
    ctx.drawImage(canvas, 0, 0);
    anchors = renderer.captureRegistration(captureLayers, sceneAspect, output.width, output.height);
  } finally {
    draw();
  }
  const pixels = ctx.getImageData(0, 0, output.width, output.height).data;
  let visible = false;
  for (let i = 3; i < pixels.length; i += 4) {
    if (pixels[i]) { visible = true; break; }
  }
  if (!visible) throw Error("The captured view is empty. Move the camera or show a layer.");
  const blob = await new Promise(resolve => output.toBlob(resolve, "image/png"));
  if (!blob) throw Error("Could not capture the current view.");
  return { blob, anchors };
}

async function fitGeneratedPhoto(blob, frame, name) {
  const photo = await createImageBitmap(blob);
  try {
    if (Math.abs(photo.width / photo.height / (frame.width / frame.height) - 1) > 0.01)
      throw Error("The generated photo changed the source aspect ratio. Try synthesizing again.");
    // Preserve the generated resolution, correcting only aspect-ratio rounding.
    const scale = Math.min(photo.width / frame.width, photo.height / frame.height);
    const surface = document.createElement("canvas");
    surface.width = Math.max(1, Math.round(frame.width * scale));
    surface.height = Math.max(1, Math.round(frame.height * scale));
    if (photo.width !== surface.width || photo.height !== surface.height) {
      surface.getContext("2d").drawImage(photo, 0, 0, surface.width, surface.height);
      blob = await new Promise(resolve => surface.toBlob(resolve, "image/png"));
      if (!blob) throw Error("Could not prepare the generated photo.");
    }
    return new File([blob], name + "-view.png", {type: "image/png"});
  } finally {
    photo.close();
  }
}

$("synthesize-view").onclick = async () => {
  if (loading || mode !== "scene" || !sourceFrame || !visibleLayers().length) return;
  setAuto(false);
  lock(true);
  const frame = { ...sourceFrame };
  const original = views[0].color;
  let previewURL;
  try {
    const capture = await captureWarp(frame);
    previewURL = URL.createObjectURL(capture.blob);
    $("view-target").src = previewURL;
    $("view-original").src = original.file;
    const dialog = $("view-dialog");
    dialog.returnValue = "";
    const closed = new Promise(resolve => dialog.addEventListener("close", resolve, {once:true}));
    $("confirm-view").onclick = event => { event.preventDefault(); dialog.close("generate"); };
    dialog.showModal();
    await closed;
    if (dialog.returnValue !== "generate") return;
    const key = $("session-key").value.trim();
    if (hosted && !key) {
      lock(false);
      $("estimate-info").textContent = "Enter a Gemini API key, then choose Synthesize view.";
      toast("Enter a Gemini API key to generate a view.");
      $("session-key").focus();
      return;
    }
    liveMessage("Synthesizing a new view…");
    $("estimate-info").textContent = "Using the target camera and original photo to generate a new view, followed by its four maps.";
    const response = await fetch(original.file);
    if (!response.ok) throw Error("Could not read the original scene photo.");
    const originalBlob = await modelInput(await response.blob(), original.image);
    const result = await generateMap("view", capture.blob, key, originalBlob);
    const file = await fitGeneratedPhoto(result, frame, original.name + "-" + (views.length + 1));
    const transfer = new DataTransfer();
    transfer.items.add(file);
    $("photo-file").files = transfer.files;
    $("photo-file").dispatchEvent(new Event("change"));
    pendingCapture = { frame, anchors: capture.anchors };
    await estimatePhoto(file);
  } catch (error) {
    liveMessage("");
    $("estimate-info").textContent = error.message;
    toast(error.message);
  } finally {
    if (previewURL) URL.revokeObjectURL(previewURL);
    $("view-target").removeAttribute("src");
    $("view-original").removeAttribute("src");
    lock(false);
  }
};

$("export").onclick = () => {
  if (!renderer || (!layers.length && !pendingURL && !previewLayer)) return;
  const out = document.createElement("canvas"),
    ctx = out.getContext("2d");
  if (mode === "reference") {
    const image = $("reference-view");
    if (!image.naturalWidth) return;
    out.width = image.naturalWidth;
    out.height = image.naturalHeight;
    ctx.drawImage(image, 0, 0);
  } else {
    draw();
    const source = mode === "maps" ? $("maps-canvas") : canvas;
    out.width = source.width;
    out.height = source.height;
    ctx.drawImage(source, 0, 0);
  }
  out.toBlob((blob) => {
    if (!blob) {
      toast("Couldn’t save this image. Try again.");
      return;
    }
    const url = URL.createObjectURL(blob),
      a = el("a");
    a.href = url;
    a.download =
      $("scene-name").textContent +
      "-" +
      {
        scene: "composite",
        maps: "Map stack",
        depth: "depth-cloud",
        reference: "reference",
      }[mode] +
      ".png";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }, "image/png");
};
canvas.addEventListener("webglcontextlost", (e) => {
  e.preventDefault();
  setAuto(false);
  lock(true);
  status("Waiting for the browser to restore the 3D view…");
});
canvas.addEventListener("webglcontextrestored", () => {
  try {
    renderer = new Renderer(canvas);
    if (sourceFrame) renderer.halfHeight = sourceFrame.halfHeight;
    setupLights($("lights"), renderer, schedule);
    for (const view of views.filter(view => view.aligned)) {
      for (const l of view.layers) { l.gpu = null; renderer.build(l); }
    }
    lock(false);
    status("");
    schedule();
  } catch (e) {
    status(e.message);
  }
});
const stages = {
  segment: "Instance masks",
  map: "Depth",
  normal: "Normals",
  gloss: "Gloss",
};
let pendingURL = null,
  previewLayer = null;
const liveEstimate = el("div");
liveEstimate.id = "live-estimate";
liveEstimate.hidden = true;
liveEstimate.setAttribute("role", "status");
$("stage").append(liveEstimate);
function liveMessage(text) {
  liveEstimate.textContent = text;
  liveEstimate.hidden = !text;
}
function showEstimation(color, key) {
  previewLayer = { color, ...completed, progressive: true, activeKey: key };
  setMode(Object.keys(completed).length ? "maps" : "reference");
  liveMessage(
    key ? "Generating " + stages[key] + "…" : "Preparing scene layers…",
  );
}

function clearPendingPhoto() {
  showPending = false;
  previewLayer = null;
  liveMessage("");
  if (pendingURL) URL.revokeObjectURL(pendingURL);
  pendingURL = null;
  $("pending-photo").removeAttribute("src");
  $("pending-photo").hidden = true;
}
let completed = {};
function releaseEstimates() {
  Object.values(completed).forEach(release);
  completed = {};
}
$("photo-file").onchange = () => {
  const file = photoInput.files[0];
  if (sceneChooser.open) {
    if (!file) {
      // Some pickers report cancellation as an empty change event.
      if (previousPickerFile) {
        const files = new DataTransfer();
        files.items.add(previousPickerFile);
        photoInput.files = files.files;
      }
      previousPickerFile = null;
      return;
    }
    sceneChooser.close("photo");
  }
  releaseEstimates();
  pendingCapture = null;
  clearPendingPhoto();
  $("file-caption").textContent = file?.name || "No photo selected";
  if (file) {
    showPending = true;
    pendingURL = URL.createObjectURL(file);
    $("pending-photo").src = pendingURL;
    setMode("reference");
    status("");
  } else {
    setMode("scene");
    status(layers.length ? "" : "Choose a photo to estimate its maps.");
  }
  $("estimate-info").textContent = $("photo-file").files[0]
    ? "Ready. Starting the estimate sends this photo to Google."
    : "Choose a photo.";
};
$("estimate").onsubmit = async (event) => {
  event.preventDefault();
  if (!loading) await estimatePhoto($("photo-file").files[0]);
};
async function estimatePhoto(file) {
  if (!file || !renderer) return;
  lock(true);
  let color,
    objects = [],
    fresh = [];
  const progress = (t) => {
    $("estimate-info").textContent = t;
  };
  try {
    color = await upload(file);
    showPending = true;
    color.frame = pendingCapture?.frame || await photoFrame(file, color.width, color.height);
    const modelPhoto = await modelInput(file, color.image);
    if (!pendingURL) pendingURL = URL.createObjectURL(file);
    status("");
    for (const [key, label] of Object.entries(stages)) {
      if (completed[key]) continue;
      showEstimation(color, key);
      progress(
        "Estimating " +
          label.toLowerCase() +
          " (" +
          (Object.keys(completed).length + 1) +
          "/4)…",
      );
      const resultBlob = await generateMap(key, modelPhoto, $("session-key").value.trim());
      const asset = await upload(
        new File([resultBlob], label + ".png", { type: "image/png" }),
        key === "map",
      );
      try {
        validateMap(color, asset);
      } catch (err) {
        release(asset);
        throw err;
      }
      completed[key] = asset;
      showEstimation(color, null);
    }
    progress(
      "Applying the instance masks to the color, depth, normal, and gloss maps…",
    );
    try {
      objects = await splitObjects(color, completed.segment, completed);
    } catch (error) {
      release(completed.segment);
      delete completed.segment;
      throw error;
    }
    installEstimate(color, completed, objects, fresh, false, pendingCapture);
    completed = {};
    if (pendingCapture) {
      $("photo-file").value = "";
      $("file-caption").textContent = color.filename;
      pendingCapture = null;
    }
  } catch (err) {
    if (!views.some(view => view.layers === fresh)) {
      fresh.forEach((l) => renderer.dispose(l));
      objects.forEach((o) =>
        [o.color, o.map, o.normal, o.gloss].forEach(release),
      );
      if (previewLayer && color) {
        previewLayer.color = {
          ...color,
          file: pendingURL,
          image: $("reference-view"),
        };
        previewLayer.activeKey = null;
        previewLayer.segment = completed.segment;
      }
      release(color);
    }
    liveMessage("Estimate paused. See the status above to retry.");
    schedule();
    progress(
      err.message +
        " Saved " +
        Object.keys(completed).length +
        " of 4 maps. Start the estimate again to continue.",
    );
  } finally {
    lock(false);
  }
}
function installEstimate(color, maps, objects, fresh, demo, capture = null) {
  let registration = null, alignmentError = "";
  if (capture) {
    try { registration = renderer.registerView(capture.anchors, maps.map); }
    catch (error) {
      alignmentError = "Saved for 2D inspection only. " + error.message;
    }
  }
  for (const obj of objects) {
    if (obj.map) obj.map.sharedCenter = 0.5;
    const layer = Object.assign(makeLayer(obj.color, 4, obj.map), obj);
    layer.registration = registration;
    layer.requireDepth = !!capture;
    fresh.push(layer);
    if (!alignmentError) renderer.build(layer);
  }
  if (!fresh.length) throw Error("No objects were found.");
  if (capture) {
    clearPendingPhoto();
    addView(color, maps, fresh, { ...capture.anchors.pose.camera }, registration, alignmentError);
    renderer.camera = { ...activeView.camera };
  } else {
    clearScene();
    sourceFrame = color.frame;
    sceneAspect = sourceFrame.width / sourceFrame.height;
    renderer.halfHeight = sourceFrame.halfHeight;
    renderer.replaceLights([]);
    isDemo = demo;
    $("scene-name").textContent = color.name;
    $("example-library").hidden = true;
    addView(color, maps, fresh, defaultCamera(), null);
    reset(true);
  }
  setMode(alignmentError ? "maps" : "scene");
  layerList();
  params();
  status("");
  $("estimate-info").textContent = (
    "Created " +
      fresh.length +
      (fresh.length === 1 ? " layer. " : " layers. ") +
      "Select a layer to inspect its maps, or add a light in the viewport."
  );
  if (alignmentError) $("estimate-info").textContent = alignmentError;
  renderResultCards(maps);
}
function renderResultCards(maps, albedo = null) {
  const box = $("result-cards");
  box.replaceChildren();
  const cards = albedo ? { ...maps, albedo } : maps;
  for (const [key, asset] of Object.entries(cards)) {
    const label = key === "albedo" ? "Albedo" : stages[key];
    const button = el("button", "card");
    button.append(
      thumb("card-img", asset.thumb),
      el("span", "card-body", label),
    );
    button.onclick = () => {
      $("asset-name").textContent = label;
      $("asset-large").src = asset.file;
      $("asset-info").textContent = asset.width + " × " + asset.height;
      const link = el("a", "", "Download PNG");
      link.href = asset.file;
      link.download = asset.filename || (label + ".png");
      $("asset-filename").replaceChildren(link);
      $("asset-dialog").showModal();
    };
    box.append(button);
  }
  $("estimate-results").hidden = !Object.keys(cards).length;
}

function loadMouse() {
  return loadExample("Lantern mouse", "assets/mouse/photo.jpg", "assets/mouse/", mouseLights);
}
async function loadExample(title, photo, folder, lights, regionNames = {}) {
  if (loading || !renderer) return;
  lock(true);
  status("Loading " + title + " and its material maps…");
  const fresh = [];
  let objects = [];
  try {
    const load = async (file, title) => {
      const name = file.split("/").pop();
      const image = await decode(file);
      return { name: title, filename: name, file, thumb: file, image,
        width: image.naturalWidth, height: image.naturalHeight };
    };
    const [color, ...assets] = await Promise.all([
      load(photo, title),
      ...Object.entries(stages).map(([key, title]) => load(folder + key + ".png", title)),
    ]);
    color.frame = await photoFrame(await (await fetch(photo)).blob(), color.width, color.height);
    const maps = Object.fromEntries(Object.keys(stages).map((key, i) => [key, assets[i]]));
    objects = await splitObjects(color, maps.segment, maps);
    for (const obj of objects) {
      if (regionNames[obj.maskColor]) obj.name = regionNames[obj.maskColor];
    }
    installEstimate(color, maps, objects, fresh, true);
    const buildings = fresh.find(layer => layer.name === "Waterfront buildings");
    if (buildings) {
      selected = buildings;
      layerList();
      params();
    }
    releaseEstimates();
    $("photo-file").value = "";
    pendingCapture = null;
    $("file-caption").textContent = title + " · example";
    $("estimate-info").textContent = title + " · " + layers.length + " layers. Move a light or choose a photo to estimate a new scene.";
    renderer.replaceLights(lights);
  } catch (err) {
    if (!views.some(view => view.layers === fresh)) {
      fresh.forEach(layer => renderer.dispose(layer));
      objects.forEach(obj => [obj.color, obj.map, obj.normal, obj.gloss].forEach(release));
    }
    status("Couldn’t load " + title + ". " + err.message);
  } finally {
    lock(false);
  }
}

const mouseLights = [
  { id: 5, x: 0.7, y: 1.2, z: -3.1 },
  { id: 6, x: -0.7, y: 0.5, z: -3.1 },
].map(light => ({ type: "point", intensity: 2, color: "#ffffff",
  aimX: 0, aimY: 0, aimZ: -4, cone: 48, ...light }));

async function start() {
  try {
    renderer = new Renderer(canvas);
    if (sourceFrame) renderer.halfHeight = sourceFrame.halfHeight;
    setupLights($("lights"), renderer, schedule);
    setMode("scene");
    $("lights").addEventListener("click", () => {
      if (layers.length && mode !== "scene") setMode("scene");
    });
    new ResizeObserver(schedule).observe(canvas);
    layerList();
    if (hosted) $("session-key").placeholder = "Enter your Gemini API key";
    openSceneChooser();
  } catch (e) {
    lock(true);
    status(e.message);
  }
}
start();
