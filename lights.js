import { setupGizmos } from "./gizmos.js";

export const MAX_LIGHTS = 8;

const panels = new WeakMap();
const controls = [
  { key: "x", label: "Position X", min: -15, max: 15 },
  { key: "y", label: "Position Y", min: -15, max: 15 },
  { key: "z", label: "Position Z", min: -20, max: 12 },
  { key: "intensity", label: "Intensity", min: 0, max: 8 },
  { key: "aimX", label: "Aim X", min: -15, max: 15, spot: true },
  { key: "aimY", label: "Aim Y", min: -15, max: 15, spot: true },
  { key: "aimZ", label: "Aim Z", min: -20, max: 12, spot: true },
  { key: "cone", label: "Beam angle", min: 8, max: 140, spot: true },
];

function element(tag, cls, caption) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (caption) el.textContent = caption;
  return el;
}

export function setupLights(host, renderer, schedule) {
  let panel = panels.get(host);
  if (panel) {
    renderer.lights = panel.lights;
    panel.renderer = renderer;
    panel.schedule = schedule;
    renderer.replaceLights = panel.replaceLights;
    renderer.drawGizmos = panel.drawGizmos;
    return;
  }
  panel = { lights: renderer.lights, renderer, schedule, nextId: 1 };
  panels.set(host, panel);
  const lights = panel.lights;
  let selected = null;
  let placing = false;
  // Expanding the controls must not resize a captured frame or move the clicked image point.
  const viewer = renderer.canvas.closest(".viewer");
  if (viewer) viewer.style.alignSelf = "start";

  host.classList.add("params");
  const heading = element("div", "param-head");
  const add = element("button", "link-btn", "+ Point");
  const addSpot = element("button", "link-btn", "+ Spot");
  addSpot.type = "button";
  addSpot.id = "add-spotlight";
  add.type = "button";
  add.id = "add-light";
  const actions = element("div");
  actions.append(add,addSpot);
  heading.append(element("h2", "", "Scene lights"), actions);
  const empty = element("span", "folder-name", "No lights · Original colors");
  const place = element("button", "btn");
  place.type = "button";
  place.id = "place-light";
  const editor = element("div");
  const row = element("div", "depth-label");
  const select = element("select");
  select.id = "light-select";
  select.setAttribute("aria-label", "Select light");
  const remove = element("button", "link-btn", "Remove");
  remove.id = "remove-light";
  remove.type = "button";
  remove.style.whiteSpace = "nowrap";
  remove.setAttribute("aria-label", "Remove selected light");
  row.append(select, remove);

  const colorRow = element("div", "field-title");
  const colorLabel = element("label", "", "Color");
  colorLabel.htmlFor = "light-color";
  const color = element("input");
  color.type = "color";
  color.id = colorLabel.htmlFor;
  color.oninput = () => {
    selected.color = color.value;
    panel.schedule();
  };
  colorRow.append(colorLabel, color);
  const typeRow = element("div", "field-title");
  const typeLabel = element("label", "", "Type");
  typeLabel.htmlFor = "light-type";
  const type = element("select");type.id=typeLabel.htmlFor;
  type.append(new Option("Point","point"),new Option("Spot","spot"));
  type.style.width="auto";
  type.onchange=()=>{selected.type=type.value;render();panel.schedule();};
  typeRow.append(typeLabel,type);
  editor.append(row,typeRow,colorRow);
  const ranges = [];
  for (const { key, label, min, max, spot } of controls) {
    const input = element("input");
    input.id = "light-" + key;
    input.type = "range";
    input.min = min;
    input.max = max;
    input.step = key === "cone" ? 1 : 0.1;
    const title = element("div", "field-title");
    const caption = element("label", "", label);
    caption.htmlFor = input.id;
    const readout = element("output");
    readout.setAttribute("for", input.id);
    title.append(caption, readout);
    const field=element("div");
    field.append(title,input);editor.append(field);
    const refresh = () => {
      field.hidden=!!spot && selected.type!=="spot";
      if(field.hidden) return;
      input.min = Math.min(min, Math.floor(selected[key]));
      input.max = Math.max(max, Math.ceil(selected[key]));
      input.value = selected[key];
      readout.textContent = key==="cone" ? Math.round(selected[key])+"°" : selected[key].toFixed(1);
      input.style.setProperty("--fill", (100 * (selected[key] - input.min) / (input.max - input.min)) + "%");
    };
    input.oninput = () => {
      selected[key] = input.valueAsNumber;
      refresh();
      panel.schedule();
    };
    ranges.push(refresh);
  }
  function render() {
    select.replaceChildren(...lights.map(light => new Option((light.type==="spot" ? "Spot " : "Point ") + light.id, light.id)));
    addSpot.disabled = add.disabled = lights.length >= MAX_LIGHTS;
    add.title = add.disabled ? "Maximum of "+MAX_LIGHTS+" lights" : "Add a point light";
    addSpot.title = add.disabled ? add.title : "Add a spotlight";
    empty.hidden = !!selected;
    editor.hidden = !selected;
    place.textContent = placing ? "Cancel placement" : selected ? "Place selected light" : "Place a light";
    place.title=placing ? "Click the viewport, or press Escape to cancel" : "Choose a position in the viewport";
    place.setAttribute("aria-pressed", String(placing));
    if (panel.overlay) panel.overlay.dataset.placing=String(placing);
    panel.renderer.canvas.style.cursor = placing ? "crosshair" : "";
    if (!selected) return;
    select.value = selected.id;
    type.value=selected.type;
    color.value = selected.color;
    ranges.forEach(refresh => refresh());
  }
  panel.replaceLights = renderer.replaceLights = presets => {
    lights.splice(0, lights.length, ...presets.map(light => ({ ...light })));
    panel.nextId = Math.max(0, ...lights.map(light => light.id)) + 1;
    selected = lights[lights.length - 1] || null;
    placing = false;
    render();
    panel.schedule();
  };
  function create(type="point") {
    const current=panel.renderer, rect=current.canvas.getBoundingClientRect(), cam=current.camera;
    const p=current.lightPositionAt(rect.left+rect.width*(lights.length%2===0 ? .38 : .62),rect.top+rect.height*.38) || [0,.45,-3];
    selected = {
      id: panel.nextId++,type,
      x:p[0], y:p[1], z:p[2], intensity:2, color:"#ffffff",
      aimX:cam.x, aimY:cam.y, aimZ:-cam.focus, cone:48,
    };
    lights.push(selected);
  }
  function addLight(type) {
    if (lights.length >= MAX_LIGHTS) return;
    placing = false;
    create(type);
    render();
    panel.schedule();
  }
  add.onclick=()=>addLight("point");
  addSpot.onclick=()=>addLight("spot");
  remove.onclick = () => {
    placing = false;
    const index = lights.indexOf(selected);
    if (index < 0) return;
    lights.splice(index, 1);
    selected = lights[Math.min(index, lights.length - 1)] || null;
    render();
    panel.schedule();
  };
  select.onchange = () => {
    placing = false;
    selected = lights.find(light => String(light.id) === select.value);
    render();
    panel.schedule();
  };
  place.onclick = () => {
    placing = !placing;
    render();
    if (placing) requestAnimationFrame(() => canvas.scrollIntoView({ block: "nearest", inline: "nearest" }));
  };
  const canvas = renderer.canvas;
  panel.drawGizmos=setupGizmos(panel,()=>selected,light=>{selected=light;placing=false;},render);
  renderer.drawGizmos=panel.drawGizmos;
  canvas.addEventListener("pointerdown", event => {
    if (!placing || event.button !== 0 || !event.isPrimary) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    const position = panel.renderer.lightPositionAt(event.clientX, event.clientY);
    if (!position) return;
    if (!selected) create();
    [selected.x, selected.y, selected.z] = position;
    placing = false;
    render();
    panel.schedule();
  }, true);
  function cancelPlacement() {
    if (!placing) return;
    placing = false;
    render();
  }
  canvas.addEventListener("webglcontextlost", cancelPlacement);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") cancelPlacement();
  });
  document.addEventListener("pointerdown", event => {
    if (event.target !== canvas && !host.contains(event.target)) cancelPlacement();
  }, true);
  const actionRow = element("div", "field-title");
  actionRow.append(place);
  host.replaceChildren(heading, empty, actionRow, editor);
  render();
}
