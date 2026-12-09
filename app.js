import { photoFrame } from "./camera-frame.js";
import { generateMap, hosted } from "./model-client.js";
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
  refreshSynthesisButton();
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
  return {
    id: ++nextId,
    name: color.name,
    color,
    map,
    encoding,
    visible: true,
    distance,
    strength: encoding === "metric" ? 1 : 0.55,
  };
}
let originalMaps = {};
let sourceFrame = null;
let pendingFrame = null;
function clearScene() {
  Object.values(originalMaps).forEach(release);
  originalMaps = {};
  $("result-cards").replaceChildren();
  $("estimate-results").hidden = true;
  clearPendingPhoto();
  release(reference);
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
    mode !== "depth" || loading || layers.some((l) => l.visible && l.map);
  if (renderer && mode !== "reference") {
    if (mode === "maps")
      drawStack(
        $("maps-canvas"),
        previewLayer || selected,
        stackCamera,
        Number($("stack-gap").value),
      );
    else renderer.draw(layers, mode, sceneAspect);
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
  if (ref) $("reference-view").src = pendingURL || reference.file;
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
function params() {
  const l = selected;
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

function layerList() {
  refreshSynthesisButton();
  document.querySelector(".inspector > .params").hidden = !layers.length;
  const box = $("layers");
  box.replaceChildren();
  for (const l of [...layers].sort(
    (a, b) => a.distance - b.distance || b.id - a.id,
  )) {
    const row = el(
      "div",
      "layer" +
        (selected === l ? " selected" : "") +
        (l.visible ? "" : " hidden-layer"),
    );
    const select = el("button", "layer-select");
    select.title = "Select " + l.name;
    select.setAttribute("aria-pressed", selected === l);
    select.append(thumb("layer-thumb", l.color.thumb), el("span", "", l.name));
    select.onclick = () => {
      selected = l;
      schedule();
      layerList();
      params();
    };
    const eye = el("button", "square eye");
    eye.innerHTML = icon(l.visible ? "eye" : "eyeOff");
    eye.title = (l.visible ? "Hide " : "Show ") + l.name;
    eye.setAttribute("aria-label", eye.title);
    eye.setAttribute("aria-pressed", l.visible);
    eye.onclick = () => {
      l.visible = !l.visible;
      layerList();
      schedule();
    };
    row.append(select, eye);
    box.append(row);
  }
  $("count").textContent = layers.length;
  $("scene-info").textContent =
    layers.length +
    (layers.length === 1 ? " layer  /  " : " layers  /  ") +
    (layers[0] ? layers[0].color.width + " × " + layers[0].color.height : "");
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
    renderer.build(l);
    if (fresh) {
      clearScene();
      reference = color;
      sourceFrame = await photoFrame($("new-color").files[0], color.width, color.height);
      renderer.halfHeight = sourceFrame.halfHeight;
      sceneAspect = color.width / color.height;
      $("scene-name").textContent = color.name;
      reset(true);
    }
    layers.push(l);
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
  schedule();
};
$("distance").onchange = layerList;
$("strength").oninput = (e) => {
  if (!selected) return;
  selected.strength = Number(e.target.value);
  updateRange(e.target, selected.strength, "strength-o");
  schedule();
};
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
function refreshSynthesisButton() {
  const button = $("synthesize-view");
  button.hidden = mode !== "scene";
  button.disabled = loading || !reference || !layers.some(layer => layer.visible);
}

async function captureWarp(frame) {
  const scale = Math.min(1, 2048 / Math.max(frame.width, frame.height));
  const output = document.createElement("canvas");
  output.width = Math.max(1, Math.round(frame.width * scale));
  output.height = Math.max(1, Math.round(frame.height * scale));
  const ctx = output.getContext("2d");
  try {
    renderer.draw(layers, "scene", sceneAspect, output);
    ctx.drawImage(canvas, 0, 0);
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
  return blob;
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
  if (loading || mode !== "scene" || !reference || !sourceFrame) return;
  const key = $("session-key").value.trim();
  if (hosted && !key) {
    $("estimate-info").textContent = "Enter a Gemini API key to synthesize a view.";
    $("session-key").focus();
    return;
  }
  setAuto(false);
  lock(true);
  const frame = { ...sourceFrame };
  try {
    const warped = await captureWarp(frame);
    liveMessage("Synthesizing a photo from the current view…");
    $("estimate-info").textContent = "Generating a new photo, followed by instance masks, depth, normals and gloss.";
    const result = await generateMap("view", warped, key);
    const file = await fitGeneratedPhoto(result, frame, reference.name);
    const transfer = new DataTransfer();
    transfer.items.add(file);
    $("photo-file").files = transfer.files;
    $("photo-file").dispatchEvent(new Event("change"));
    pendingFrame = frame;
    await estimatePhoto(file);
  } catch (error) {
    liveMessage("");
    $("estimate-info").textContent = error.message;
    toast(error.message);
  } finally {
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
    layers.forEach((l) => {
      l.gpu = null;
      renderer.build(l);
    });
    lock(false);
    status("");
    schedule();
  } catch (e) {
    status(e.message);
  }
});
async function modelInput(blob, image) {
  const scale = Math.min(
    1,
    2048 / Math.max(image.naturalWidth, image.naturalHeight),
  );
  if (scale === 1) return blob;
  const surface = document.createElement("canvas");
  surface.width = Math.max(1, Math.round(image.naturalWidth * scale));
  surface.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = surface.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, surface.width, surface.height);
  return new Promise((resolve, reject) =>
    surface.toBlob(
      (result) =>
        result
          ? resolve(result)
          : reject(Error("Could not prepare the 2K input.")),
      "image/png",
    ),
  );
}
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
  pendingFrame = null;
  clearPendingPhoto();
  $("file-caption").textContent = file?.name || "No photo selected";
  if (file) {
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
    color.frame = pendingFrame || await photoFrame(file, color.width, color.height);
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
    installEstimate(color, completed, objects, fresh, false);
    completed = {};
  } catch (err) {
    if (layers !== fresh) {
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
function installEstimate(color, maps, objects, fresh, demo) {
  for (const obj of objects) {
    if (obj.map) obj.map.sharedCenter = 0.5;
    const layer = Object.assign(makeLayer(obj.color, 4, obj.map), obj);
    fresh.push(layer);
    renderer.build(layer);
  }
  if (!fresh.length) throw Error("No objects were found.");
  clearScene();
  layers = fresh;
  reference = color;
  sourceFrame = color.frame;
  renderer.halfHeight = sourceFrame.halfHeight;
  selected = fresh[1] || fresh[0];
  sceneAspect = color.width / color.height;
  if (!demo && (isDemo || pendingFrame)) renderer.replaceLights([]);
  isDemo = demo;
  $("scene-name").textContent = color.name;
  $("example-library").hidden = true;
  reset(true);
  setMode("scene");
  layerList();
  params();
  status("");
  $("estimate-info").textContent = (
    "Created " +
      fresh.length +
      (fresh.length === 1 ? " layer. " : " layers. ") +
      "Select a layer to inspect its maps, or add a light in the viewport."
  );
  originalMaps = maps;
  const box = $("result-cards");
  for (const [key, asset] of Object.entries(originalMaps)) {
    const button = el("button", "card");
    button.append(
      thumb("card-img", asset.thumb),
      el("span", "card-body", stages[key]),
    );
    button.onclick = () => {
      $("asset-name").textContent = stages[key];
      $("asset-large").src = asset.file;
      $("asset-info").textContent = asset.width + " × " + asset.height;
      const link = el("a", "", "Download PNG");
      link.href = asset.file;
      link.download = asset.filename;
      $("asset-filename").replaceChildren(link);
      $("asset-dialog").showModal();
    };
    box.append(button);
  }
  $("estimate-results").hidden = false;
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
    pendingFrame = null;
    $("file-caption").textContent = title + " · example";
    $("estimate-info").textContent = title + " · " + layers.length + " layers. Move a light or choose a photo to estimate a new scene.";
    renderer.replaceLights(lights);
  } catch (err) {
    if (layers !== fresh) {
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
